#!/usr/bin/env python3
"""myLai training service.

The small HTTP service the myLai desktop app talks to for REAL training (LoRA / QLoRA with
Unsloth or, where Unsloth is not available, transformers + peft). Run it on this computer or
on your own server.

    POST /train             {"config": {...}, "samples": [...]}  ->  {"id": "..."}
    GET  /train/{id}        -> {"step", "steps", "loss", "val_loss", "sps", "eta", "tokens",
                                "vram", "elapsed", "state": "queued|running|done|stopped|error"}
    POST /train/{id}/stop   stops the job (its process is terminated) -> the job's status
    POST /compare           {"job": "<finished job id>", "questions": [...], "max_tokens": 256}  ->  {"id": "..."}
    GET  /compare/{id}      -> {"state", "done", "total", "device", "results": [{"question", "base", "tuned"}]}
    POST /compare/{id}/stop stops the comparison -> its status
    DELETE /train/{id}      erases everything the job left on the service: examples, logs, checkpoints,
                            its comparisons and the adapter -> {"id", "deleted": true, "adapter_kept": false}
    DELETE /train/{id}/data the same, but keeps the adapter (with config.json and progress.json, which
                            hold no text of the examples) -> {"id", "deleted": true, "adapter_kept": true}
    DELETE /compare/{id}    erases one comparison (its questions and answers)
    GET  /health            -> {"ok": true}   (no key needed, reveals nothing else)

A comparison loads the base model once, with the adapter the job trained, and answers every
question twice: adapter off (the base model) and adapter on (the trained one). It runs in its own
process (compare_worker.py) and obeys the same key, Host and Origin rules as every other route.

Who may call it:
  * every route except OPTIONS and /health needs the service key: `Authorization: Bearer <key>`.
    The key comes from MYLAI_TRAINER_KEY or from the key file (--key-file); when neither exists
    one is generated, saved in a file only this user can read and shown once at start.
  * the Host header must name this computer (or a name added with --allow-host): a web page
    that points its own domain at 127.0.0.1 (DNS rebinding) is refused with 403.
  * a request that carries an Origin header (a web page) is refused with 403 unless that exact
    origin was allowed with --allow-origin. No CORS header is sent otherwise.

What stays on disk: the examples a job was given are kept in clear text in the job's folder
(samples.jsonl), with the logs, the checkpoints, the adapter and the questions and answers of its
comparisons, until they are deleted with the DELETE routes. A job or a comparison that is still
running is not deleted (409): stop it first. The jobs folder and everything in it are created for
this user only (0700 folders, 0600 files; on Windows the folder's own permissions apply), and the
service refuses to start on a jobs folder that belongs to someone else.

The Hugging Face token arrives in the `X-HF-Token` header, is handed to the training process
through its environment and is never written to disk or to the logs. Neither is the service key.

This file uses only the Python standard library; the training itself runs in a separate
process (train_worker.py), so stopping a job really stops the work and frees the GPU.

Usage:  python server.py [--host 127.0.0.1] [--port 8090] [--jobs DIR] [--key-file FILE]
                         [--allow-host NAME ...] [--allow-origin ORIGIN ...]
"""
import argparse
import hmac
import json
import os
import re
import secrets
import shutil
import signal
import stat
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_BODY = 512 * 1024 * 1024
JOBS = {}
COMPARES = {}
MAX_QUESTIONS = 20
MAX_QUESTION_CHARS = 4000
MAX_NEW_TOKENS = 1024
ID = r"[A-Za-z0-9_-]{1,64}"
LOCK = threading.Lock()
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
MIN_KEY_LENGTH = 16
SETTINGS = {"jobs_dir": None, "key": None, "hosts": set(LOOPBACK_HOSTS), "origins": set()}


def default_key_file():
    return os.path.join(os.path.expanduser("~"), ".mylai", "trainer.key")


def load_key(key_file, environ=None):
    """(key, source): from MYLAI_TRAINER_KEY, else from the key file, else newly generated and saved.

    The file is created for this user only (0600, folder 0700). The key is never logged."""
    environ = os.environ if environ is None else environ
    key = (environ.get("MYLAI_TRAINER_KEY") or "").strip()
    if key:
        source = "env"
    else:
        try:
            with open(key_file, encoding="utf-8") as handle:
                key = handle.read().strip()
        except FileNotFoundError:
            key = ""
        if key:
            source = "file"
            if os.name != "nt" and stat.S_IMODE(os.stat(key_file).st_mode) & 0o077:
                os.chmod(key_file, 0o600)      # was readable by others: close it
        else:
            key = secrets.token_urlsafe(32)
            folder = os.path.dirname(os.path.abspath(key_file))
            os.makedirs(folder, mode=0o700, exist_ok=True)
            fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(key + "\n")
            if os.name != "nt":
                os.chmod(key_file, 0o600)
            source = "generated"
    if len(key) < MIN_KEY_LENGTH or not key.isascii() or any(c.isspace() for c in key):
        raise ValueError("the service key must be at least %d characters, ASCII, without spaces" % MIN_KEY_LENGTH)
    return key, source


def host_name(header):
    """The host part of a Host header, lowercased, without port or IPv6 brackets ('' when malformed)."""
    value = (header or "").strip().lower()
    match = re.fullmatch(r"\[([0-9a-f:.]+)\](?::\d+)?|([a-z0-9.-]+)(?::\d+)?", value)
    if not match:
        return ""
    return (match.group(1) or match.group(2)).rstrip(".")


def normalize_origin(value):
    """scheme://host[:port], lowercased; raises ValueError for '*', 'null' or anything that is not one origin."""
    origin = (value or "").strip().lower().rstrip("/")
    if not re.fullmatch(r"https?://(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d+)?", origin):
        raise ValueError("an origin looks like https://app.example.com (no path, never '*'): %r" % value)
    return origin


class Server(ThreadingHTTPServer):
    """The HTTP server, without the reverse name lookup the standard class does while it binds.

    HTTPServer.server_bind calls socket.getfqdn() only to fill server_name, which this service never
    uses. On some systems (macOS above all) that lookup waits on the network for many seconds, so the
    service looked dead at start. The name is the address it was asked to listen on.
    """

    def server_bind(self):
        socketserver.TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port


def private_dir(path, create=True):
    """A folder only this user can enter. Refuses one that belongs to someone else (a shared temp folder)."""
    if create:
        os.makedirs(path, mode=0o700, exist_ok=True)
    if os.name != "nt":
        info = os.lstat(path)
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
            raise ValueError("the jobs folder must be a real folder, not a link: %s" % path)
        if info.st_uid != os.getuid():
            raise ValueError("the jobs folder belongs to another user: %s" % path)
        if stat.S_IMODE(info.st_mode) != 0o700:
            os.chmod(path, 0o700)          # was open to others: close it
    return path


def private_file(path):
    """Open a new file for writing that only this user can read."""
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8")


def worker_command(job_dir):
    """The process that trains. MYLAI_TRAINER_WORKER replaces it (used by the tests)."""
    worker = os.environ.get("MYLAI_TRAINER_WORKER") or os.path.join(HERE, "train_worker.py")
    return [sys.executable, worker, job_dir]


def compare_command(job_dir, compare_dir):
    """The process that answers the comparison questions. MYLAI_TRAINER_COMPARE_WORKER replaces it (tests)."""
    worker = os.environ.get("MYLAI_TRAINER_COMPARE_WORKER") or os.path.join(HERE, "compare_worker.py")
    return [sys.executable, worker, job_dir, compare_dir]


class Refused(Exception):
    """A request that is well formed but cannot be served now: (http status, message)."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def read_progress(job_dir):
    try:
        with open(os.path.join(job_dir, "progress.json"), encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return {}


def job_status(job):
    progress = read_progress(job["dir"])
    code = job["process"].poll()
    state = job["state"]
    if state == "running" and code is not None:
        if progress.get("state") == "done" and code == 0:
            state = "done"
        else:
            state = "error"
            progress.setdefault("error", "the training process ended with code %s" % code)
        job["state"] = state
    steps = int(progress.get("steps") or job["steps"] or 0)
    step = int(progress.get("step") or 0)
    elapsed = (job.get("ended") or time.time()) - job["started"]
    if job["state"] != "running" and not job.get("ended"):
        job["ended"] = time.time()
    rate = step / elapsed if elapsed > 0 and step else 0
    return {
        "id": job["id"], "state": state, "step": step, "steps": steps,
        "loss": progress.get("loss"), "val_loss": progress.get("val_loss"),
        "sps": progress.get("sps") or 0, "tokens": progress.get("tokens") or 0,
        "vram": progress.get("vram") or 0, "elapsed": round(elapsed, 1),
        "eta": round((steps - step) / rate, 1) if rate and state == "running" else 0,
        "error": progress.get("error") if state == "error" else None,
        "output": progress.get("output"),
    }


def start_job(config, samples, token):
    if not isinstance(config, dict) or not isinstance(samples, list) or not samples:
        raise ValueError("config and a non-empty samples list are required")
    job_id = uuid.uuid4().hex[:16]
    job_dir = os.path.join(SETTINGS["jobs_dir"], job_id)
    os.makedirs(job_dir, mode=0o700)
    with private_file(os.path.join(job_dir, "config.json")) as handle:
        json.dump(config, handle)
    with private_file(os.path.join(job_dir, "samples.jsonl")) as handle:
        for sample in samples:
            handle.write(json.dumps(sample, ensure_ascii=False) + "\n")
    env = dict(os.environ)
    if token:
        env["HF_TOKEN"] = token          # environment only: never on disk, never logged
    log = private_file(os.path.join(job_dir, "worker.log"))
    kwargs = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen(worker_command(job_dir), env=env, stdout=log, stderr=subprocess.STDOUT, cwd=job_dir, **kwargs)
    job = {"id": job_id, "dir": job_dir, "process": process, "state": "running", "started": time.time(),
           "steps": int(config.get("steps") or 0), "log": log}
    with LOCK:
        JOBS[job_id] = job
    return job


def stop_job(job):
    """Terminate the job's process (and its children) and wait until it is gone."""
    process = job["process"]
    if process.poll() is None:
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/pid", str(process.pid), "/T", "/F"], capture_output=True, check=False)
            else:
                os.killpg(process.pid, signal.SIGTERM)
        except (OSError, ProcessLookupError):
            pass
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            if os.name != "nt":
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except (OSError, ProcessLookupError):
                    pass
            process.wait(timeout=10)
        job["state"] = "stopped"
        job["ended"] = time.time()
    return compare_status(job) if job.get("kind") == "compare" else job_status(job)


def finished_job_dir(job_id):
    """The folder of a job whose training ended and left an adapter. Works after a restart too."""
    if not isinstance(job_id, str) or not re.fullmatch(ID, job_id):
        raise Refused(404, "job not found")
    job_dir = os.path.join(SETTINGS["jobs_dir"], job_id)
    if not os.path.isfile(os.path.join(job_dir, "config.json")):
        raise Refused(404, "job not found")
    with LOCK:
        job = JOBS.get(job_id)
    if job and job["process"].poll() is None:
        raise Refused(409, "the job is still training")
    if read_progress(job_dir).get("state") != "done" or not os.path.isdir(os.path.join(job_dir, "adapter")):
        raise Refused(409, "the job has no trained adapter (it did not finish)")
    return job_dir


def busy():
    """True while any training or comparison process is alive: the GPU holds one model at a time."""
    with LOCK:
        running = list(JOBS.values()) + list(COMPARES.values())
    return any(item["process"].poll() is None for item in running)


def start_compare(body, token):
    if not isinstance(body, dict):
        raise ValueError("a JSON object is required")
    questions = body.get("questions")
    if not isinstance(questions, list) or not questions or len(questions) > MAX_QUESTIONS:
        raise ValueError("questions: a list of 1 to %d texts is required" % MAX_QUESTIONS)
    if not all(isinstance(q, str) and q.strip() and len(q) <= MAX_QUESTION_CHARS for q in questions):
        raise ValueError("every question is a non-empty text of at most %d characters" % MAX_QUESTION_CHARS)
    max_tokens = body.get("max_tokens", 256)
    if isinstance(max_tokens, bool) or not isinstance(max_tokens, int) or not 1 <= max_tokens <= MAX_NEW_TOKENS:
        raise ValueError("max_tokens: an integer from 1 to %d" % MAX_NEW_TOKENS)
    job_dir = finished_job_dir(body.get("job"))
    if busy():
        raise Refused(409, "a training or a comparison is running: wait for it to end")
    compare_id = uuid.uuid4().hex[:16]
    compare_dir = os.path.join(job_dir, "compare-" + compare_id)
    os.makedirs(compare_dir, mode=0o700)
    with private_file(os.path.join(compare_dir, "request.json")) as handle:
        json.dump({"questions": [q.strip() for q in questions], "max_tokens": max_tokens}, handle, ensure_ascii=False)
    env = dict(os.environ)
    if token:
        env["HF_TOKEN"] = token          # environment only: never on disk, never logged
    log = private_file(os.path.join(compare_dir, "worker.log"))
    kwargs = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen(compare_command(job_dir, compare_dir), env=env, stdout=log, stderr=subprocess.STDOUT, cwd=compare_dir, **kwargs)
    compare = {"id": compare_id, "kind": "compare", "dir": compare_dir, "process": process, "state": "running",
               "started": time.time(), "total": len(questions), "log": log}
    with LOCK:
        COMPARES[compare_id] = compare
    return compare


def compare_status(compare):
    progress = read_progress(compare["dir"])
    code = compare["process"].poll()
    state = compare["state"]
    if state == "running" and code is not None:
        if progress.get("state") == "done" and code == 0:
            state = "done"
        else:
            state = "error"
            progress.setdefault("error", "the comparison process ended with code %s" % code)
        compare["state"] = state
    results = [
        {"question": str(r.get("question", "")), "base": str(r.get("base", "")), "tuned": str(r.get("tuned", ""))}
        for r in progress.get("results") or [] if isinstance(r, dict)
    ]
    return {
        "id": compare["id"], "state": state, "done": len(results), "total": compare["total"],
        "device": progress.get("device"), "results": results,
        "elapsed": round(time.time() - compare["started"], 1),
        "error": progress.get("error") if state == "error" else None,
    }


# What "delete the data, keep the adapter" leaves: the weights, and two small files without any text of the examples.
KEPT_WITH_ADAPTER = ("adapter", "config.json", "progress.json")


def alive(item):
    return item["process"].poll() is None


def forget(item):
    try:
        item["log"].close()
    except OSError:
        pass


def remove_path(path):
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    else:
        os.remove(path)


def delete_job(job_id, keep_adapter):
    """Erase what a job left on disk. Works after a restart too: the folder is what counts."""
    if not re.fullmatch(ID, job_id):
        raise Refused(404, "job not found")
    job_dir = os.path.join(SETTINGS["jobs_dir"], job_id)
    if os.path.islink(job_dir) or not os.path.isdir(job_dir):
        raise Refused(404, "job not found")
    with LOCK:
        job = JOBS.get(job_id)
        compares = [c for c in COMPARES.values() if os.path.dirname(c["dir"]) == job_dir]
    if job and alive(job):
        raise Refused(409, "the job is still training: stop it first")
    if any(alive(c) for c in compares):
        raise Refused(409, "a comparison of this job is running: stop it first")
    for item in ([job] if job else []) + compares:
        forget(item)
    kept = bool(keep_adapter) and os.path.isdir(os.path.join(job_dir, "adapter"))
    try:
        if kept:
            for name in os.listdir(job_dir):
                if name not in KEPT_WITH_ADAPTER:
                    remove_path(os.path.join(job_dir, name))
        else:
            shutil.rmtree(job_dir)
    except OSError as error:
        raise Refused(500, "could not delete every file: %s" % error.strerror)
    with LOCK:
        JOBS.pop(job_id, None)
        for compare in compares:
            COMPARES.pop(compare["id"], None)
    return {"id": job_id, "deleted": True, "adapter_kept": kept}


def delete_compare(compare_id):
    """Erase one comparison: its questions, its answers and its log."""
    if not re.fullmatch(ID, compare_id):
        raise Refused(404, "comparison not found")
    with LOCK:
        compare = COMPARES.get(compare_id)
    if compare and alive(compare):
        raise Refused(409, "the comparison is still running: stop it first")
    found = [compare["dir"]] if compare else []
    if not found:            # after a restart: look for its folder inside the jobs
        for job_id in os.listdir(SETTINGS["jobs_dir"]):
            path = os.path.join(SETTINGS["jobs_dir"], job_id, "compare-" + compare_id)
            if re.fullmatch(ID, job_id) and os.path.isdir(path) and not os.path.islink(path):
                found.append(path)
    if not found or not os.path.isdir(found[0]):
        raise Refused(404, "comparison not found")
    if compare:
        forget(compare)
    try:
        shutil.rmtree(found[0])
    except OSError as error:
        raise Refused(500, "could not delete every file: %s" % error.strerror)
    with LOCK:
        COMPARES.pop(compare_id, None)
    return {"id": compare_id, "deleted": True}


class Handler(BaseHTTPRequestHandler):
    server_version = "myLaiTrainer/1"

    def log_message(self, fmt, *args):   # request lines only: headers (token, service key) are never logged
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def _send(self, code, body=None, cors=True, extra=None):
        data = json.dumps(body if body is not None else {}).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        origin = self.headers.get("Origin")
        if cors and origin and origin.strip().lower().rstrip("/") in SETTINGS["origins"]:
            # Only for an origin the owner allowed explicitly, and only that one: never "*".
            self.send_header("Access-Control-Allow-Origin", origin.strip())
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "authorization, content-type, x-hf-token")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _allowed(self, needs_key):
        """Host, then Origin, then the key. Sends the refusal itself and returns False."""
        self.close_connection = True       # one request per connection: a refused body is never read
        if host_name(self.headers.get("Host")) not in SETTINGS["hosts"]:
            self._send(403, {"error": "host not allowed"}, cors=False)
            return False
        origin = self.headers.get("Origin")
        if origin is not None and origin.strip().lower().rstrip("/") not in SETTINGS["origins"]:
            self._send(403, {"error": "origin not allowed"}, cors=False)
            return False
        if needs_key:
            scheme, _, given = (self.headers.get("Authorization") or "").strip().partition(" ")
            given = given.strip().encode("utf-8", "replace")
            expected = SETTINGS["key"].encode("utf-8")
            # Constant-time comparison, done even when the scheme is wrong.
            if not (hmac.compare_digest(given, expected) and scheme.lower() == "bearer"):
                self._send(401, {"error": "service key missing or wrong"}, extra={"WWW-Authenticate": "Bearer"})
                return False
        return True

    def _job(self, job_id):
        with LOCK:
            return JOBS.get(job_id)

    def _compare(self, compare_id):
        with LOCK:
            return COMPARES.get(compare_id)

    def do_OPTIONS(self):
        if self._allowed(needs_key=False):
            self._send(200)

    def do_GET(self):
        if self.path == "/health":
            if self._allowed(needs_key=False):
                self._send(200, {"ok": True})
            return
        if not self._allowed(needs_key=True):
            return
        match = re.fullmatch(r"/compare/([A-Za-z0-9_-]+)", self.path)
        if match:
            compare = self._compare(match.group(1))
            if not compare:
                return self._send(404, {"error": "not found"})
            return self._send(200, compare_status(compare))
        match = re.fullmatch(r"/train/([A-Za-z0-9_-]+)", self.path)
        job = self._job(match.group(1)) if match else None
        if not job:
            return self._send(404, {"error": "not found"})
        self._send(200, job_status(job))

    def do_DELETE(self):
        if not self._allowed(needs_key=True):
            return
        try:
            match = re.fullmatch(r"/train/([A-Za-z0-9_-]+)(/data)?", self.path)
            if match:
                return self._send(200, delete_job(match.group(1), keep_adapter=bool(match.group(2))))
            match = re.fullmatch(r"/compare/([A-Za-z0-9_-]+)", self.path)
            if match:
                return self._send(200, delete_compare(match.group(1)))
        except Refused as error:
            return self._send(error.status, {"error": str(error)})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if not self._allowed(needs_key=True):
            return
        match = re.fullmatch(r"/train/([A-Za-z0-9_-]+)/stop", self.path)
        if match:
            job = self._job(match.group(1))
            if not job:
                return self._send(404, {"error": "not found"})
            return self._send(200, stop_job(job))
        match = re.fullmatch(r"/compare/([A-Za-z0-9_-]+)/stop", self.path)
        if match:
            compare = self._compare(match.group(1))
            if not compare:
                return self._send(404, {"error": "not found"})
            return self._send(200, stop_job(compare))
        if self.path not in ("/train", "/compare"):
            return self._send(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            return self._send(413, {"error": "body missing or too large"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if self.path == "/compare":
                started = start_compare(body, self.headers.get("X-HF-Token"))
            else:
                started = start_job(body.get("config"), body.get("samples"), self.headers.get("X-HF-Token"))
        except Refused as error:
            return self._send(error.status, {"error": str(error)})
        except (ValueError, AttributeError) as error:
            return self._send(400, {"error": str(error)})
        self._send(200, {"id": started["id"]})


def main(argv=None):
    parser = argparse.ArgumentParser(description="myLai training service")
    parser.add_argument("--host", default="127.0.0.1", help="address to listen on (default: this computer only)")
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--jobs", default=os.path.join(tempfile.gettempdir(), "mylai-trainer-jobs"), help="folder for job files and adapters")
    parser.add_argument("--key-file", default=default_key_file(), help="file holding the service key (created when missing; MYLAI_TRAINER_KEY wins over it)")
    parser.add_argument("--allow-host", action="append", default=[], metavar="NAME", help="extra host name or address clients use to reach the service (repeatable). Default: this computer only")
    parser.add_argument("--allow-origin", action="append", default=[], metavar="ORIGIN", help="exact browser origin allowed to call the service, e.g. https://app.example.com (repeatable). Default: none")
    args = parser.parse_args(argv)
    try:
        origins = {normalize_origin(o) for o in args.allow_origin}
        hosts = set(LOOPBACK_HOSTS)
        for name in args.allow_host:
            parsed = host_name(name)
            if not parsed:
                raise ValueError("not a host name or address: %r" % name)
            hosts.add(parsed)
        key, source = load_key(args.key_file)
        # Everything the service and its workers write from here on is for this user only.
        if os.name != "nt":
            os.umask(0o077)
        jobs_dir = private_dir(os.path.abspath(args.jobs))
    except (ValueError, OSError) as error:
        parser.error(str(error))
    SETTINGS.update(jobs_dir=jobs_dir, key=key, hosts=hosts, origins=origins)
    httpd = Server((args.host, args.port), Handler)
    print("myLai training service on http://%s:%d  (jobs in %s)" % (args.host, args.port, SETTINGS["jobs_dir"]), flush=True)
    if source == "env":
        print("Service key: taken from MYLAI_TRAINER_KEY.", flush=True)
    else:
        print("Service key (%s %s):\n\n    %s\n\nPaste it in myLai > Train > Service key." % ("saved in" if source == "generated" else "read from", args.key_file, key), flush=True)
    print("Examples, logs, adapters and comparisons stay in the jobs folder, in clear text and readable only by this user, until they are deleted (myLai > Train, or DELETE /train/{id}).", flush=True)
    print("Accepted Host names: %s" % ", ".join(sorted(hosts)), flush=True)
    print("Allowed browser origins: %s" % (", ".join(sorted(origins)) or "none"), flush=True)
    if args.host not in LOOPBACK_HOSTS:
        print("Listening beyond this computer: put it behind HTTPS, and add the name clients use with --allow-host.", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        with LOCK:
            running = list(JOBS.values()) + list(COMPARES.values())
        for job in running:
            stop_job(job)
    return 0


if __name__ == "__main__":
    sys.exit(main())
