#!/usr/bin/env python3
"""myLai training service.

The small HTTP service the myLai desktop app talks to for REAL training (LoRA / QLoRA with
Unsloth or, where Unsloth is not available, transformers + peft). Run it on this computer or
on your own server.

    POST /train             {"config": {...}, "samples": [...]}  ->  {"id": "..."}
    GET  /train/{id}        -> {"step", "steps", "loss", "val_loss", "sps", "eta", "tokens",
                                "vram", "elapsed", "state": "queued|running|done|stopped|error"}
    POST /train/{id}/stop   stops the job (its process is terminated) -> the job's status
    GET  /health            -> {"ok": true}

The Hugging Face token arrives in the `X-HF-Token` header, is handed to the training process
through its environment and is never written to disk or to the logs.

This file uses only the Python standard library; the training itself runs in a separate
process (train_worker.py), so stopping a job really stops the work and frees the GPU.

Usage:  python server.py [--host 127.0.0.1] [--port 8090] [--jobs DIR] [--allow-origin ORIGIN]
"""
import argparse
import json
import os
import re
import signal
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
LOCK = threading.Lock()
SETTINGS = {"jobs_dir": None, "allow_origin": "*"}


def worker_command(job_dir):
    """The process that trains. MYLAI_TRAINER_WORKER replaces it (used by the tests)."""
    worker = os.environ.get("MYLAI_TRAINER_WORKER") or os.path.join(HERE, "train_worker.py")
    return [sys.executable, worker, job_dir]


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
    os.makedirs(job_dir)
    with open(os.path.join(job_dir, "config.json"), "w", encoding="utf-8") as handle:
        json.dump(config, handle)
    with open(os.path.join(job_dir, "samples.jsonl"), "w", encoding="utf-8") as handle:
        for sample in samples:
            handle.write(json.dumps(sample, ensure_ascii=False) + "\n")
    env = dict(os.environ)
    if token:
        env["HF_TOKEN"] = token          # environment only: never on disk, never logged
    log = open(os.path.join(job_dir, "worker.log"), "w", encoding="utf-8")
    kwargs = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen(worker_command(job_dir), env=env, stdout=log, stderr=subprocess.STDOUT, cwd=job_dir, **kwargs)
    job = {"id": job_id, "dir": job_dir, "process": process, "state": "running", "started": time.time(),
           "steps": int(config.get("steps") or 0), "log": log}
    with LOCK:
        JOBS[job_id] = job
    return job


def stop_job(job):
    """Terminate the training process (and its children) and wait until it is gone."""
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
    return job_status(job)


class Handler(BaseHTTPRequestHandler):
    server_version = "myLaiTrainer/1"

    def log_message(self, fmt, *args):   # request lines only: headers (the token) are never logged
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def _send(self, code, body=None):
        data = json.dumps(body if body is not None else {}).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", SETTINGS["allow_origin"])
        self.send_header("Access-Control-Allow-Headers", "content-type, x-hf-token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(data)

    def _job(self, job_id):
        with LOCK:
            return JOBS.get(job_id)

    def do_OPTIONS(self):
        self._send(204)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"ok": True, "jobs": len(JOBS)})
        match = re.fullmatch(r"/train/([A-Za-z0-9_-]+)", self.path)
        job = self._job(match.group(1)) if match else None
        if not job:
            return self._send(404, {"error": "not found"})
        self._send(200, job_status(job))

    def do_POST(self):
        match = re.fullmatch(r"/train/([A-Za-z0-9_-]+)/stop", self.path)
        if match:
            job = self._job(match.group(1))
            if not job:
                return self._send(404, {"error": "not found"})
            return self._send(200, stop_job(job))
        if self.path != "/train":
            return self._send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self._send(413, {"error": "body missing or too large"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            job = start_job(body.get("config"), body.get("samples"), self.headers.get("X-HF-Token"))
        except (ValueError, AttributeError) as error:
            return self._send(400, {"error": str(error)})
        self._send(200, {"id": job["id"]})


def main(argv=None):
    parser = argparse.ArgumentParser(description="myLai training service")
    parser.add_argument("--host", default="127.0.0.1", help="address to listen on (default: this computer only)")
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--jobs", default=os.path.join(tempfile.gettempdir(), "mylai-trainer-jobs"), help="folder for job files and adapters")
    parser.add_argument("--allow-origin", default="*", help="browser origin allowed to call the service")
    args = parser.parse_args(argv)
    SETTINGS["jobs_dir"] = os.path.abspath(args.jobs)
    SETTINGS["allow_origin"] = args.allow_origin
    os.makedirs(SETTINGS["jobs_dir"], exist_ok=True)
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    print("myLai training service on http://%s:%d  (jobs in %s)" % (args.host, args.port, SETTINGS["jobs_dir"]), flush=True)
    if args.host not in ("127.0.0.1", "localhost", "::1"):
        print("Listening beyond this computer: put it behind HTTPS and a private network or an authenticating proxy.", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        with LOCK:
            for job in JOBS.values():
                stop_job(job)
    return 0


if __name__ == "__main__":
    sys.exit(main())
