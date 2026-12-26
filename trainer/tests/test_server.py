#!/usr/bin/env python3
"""python trainer/tests/test_server.py

The service refuses callers without the key, foreign origins and foreign Host names; it really
stops a job; and it never stores the Hugging Face token or logs the service key."""
import http.client
import json
import os
import stat
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "..", "server.py")
PORT = 8097
ALLOWED_ORIGIN = "https://app.example.com"


def call(method, path, body=None, headers=None, key=None, port=PORT):
    """(status, json, response headers). No key, Origin or Host is added unless given."""
    data = json.dumps(body).encode() if body is not None else None
    send = {"Content-Type": "application/json"} if data is not None else {}
    if key:
        send["Authorization"] = "Bearer " + key
    send.update(headers or {})
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    try:
        conn.request(method, path, body=data, headers=send)
        res = conn.getresponse()
        text = res.read().decode("utf-8")
        return res.status, (json.loads(text) if text else None), {k.lower(): v for k, v in res.getheaders()}
    finally:
        conn.close()


def wait_ready(port):
    for _ in range(100):
        try:
            if call("GET", "/health", port=port)[0] == 200:
                return
        except OSError:
            time.sleep(0.1)
    raise AssertionError("the service did not start")


def start(args, env, stdout, stderr):
    return subprocess.Popen([sys.executable, SERVER, *args], env=env, stdout=stdout, stderr=stderr)


def stop(server):
    server.terminate()
    server.wait(timeout=10)


def test_generated_key(work, env):
    """Without a key the service creates one in a private file and shows it once; requests need it."""
    key_file = os.path.join(work, "private", "trainer.key")
    out, err = open(os.path.join(work, "out.txt"), "w+"), open(os.path.join(work, "err.txt"), "w+")
    jobs = os.path.join(work, "jobs")
    args = ["--port", str(PORT), "--jobs", jobs, "--key-file", key_file, "--allow-origin", ALLOWED_ORIGIN]
    server = start(args, env, out, err)
    try:
        wait_ready(PORT)
        key = open(key_file).read().strip()
        assert len(key) >= 32, "generated key too short"
        if os.name != "nt":
            assert stat.S_IMODE(os.stat(key_file).st_mode) == 0o600, "key file readable by others"
            assert stat.S_IMODE(os.stat(os.path.dirname(key_file)).st_mode) == 0o700, "key folder open to others"
        body = {"config": {"steps": 200}, "samples": [{"text": "a"}]}

        # --- /health: open, but says nothing about jobs and carries no CORS header
        status, data, headers = call("GET", "/health")
        assert status == 200 and data == {"ok": True}, data
        assert not any(name.startswith("access-control-") for name in headers), headers

        # --- no key, wrong key, wrong scheme: 401, and nothing starts
        for bad in ({}, {"Authorization": "Bearer " + "x" * len(key)}, {"Authorization": "Basic " + key}, {"Authorization": key}):
            status, data, headers = call("POST", "/train", body, bad)
            assert status == 401 and headers.get("www-authenticate") == "Bearer", (bad, status)
        assert call("GET", "/train/anything")[0] == 401
        assert call("POST", "/train/anything/stop")[0] == 401
        assert not os.listdir(jobs), "a job was created without the key"

        # --- a web page from another origin: 403 even with the right key, no CORS header, preflight refused
        for origin in ("https://evil.example", "null", "http://127.0.0.1:%d" % PORT):
            status, data, headers = call("POST", "/train", body, {"Origin": origin}, key=key)
            assert status == 403 and "access-control-allow-origin" not in headers, (origin, status, headers)
        status, _, headers = call("OPTIONS", "/train", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
        assert status == 403 and "access-control-allow-origin" not in headers
        assert call("GET", "/health", headers={"Origin": "https://evil.example"})[0] == 403

        # --- a foreign Host name (DNS rebinding): 403 even with the right key
        for host in ("evil.example", "evil.example:%d" % PORT, "127.0.0.1.evil.example", ""):
            status, data, _ = call("POST", "/train", body, {"Host": host}, key=key)
            assert status == 403, (host, status)
        assert call("GET", "/health", headers={"Host": "evil.example"})[0] == 403
        assert not os.listdir(jobs), "a job was created by a refused request"

        # --- the origin allowed explicitly: preflight passes without the key, the call needs it
        status, _, headers = call("OPTIONS", "/train", headers={"Origin": ALLOWED_ORIGIN, "Access-Control-Request-Method": "POST"})
        assert status == 200 and headers.get("access-control-allow-origin") == ALLOWED_ORIGIN, headers
        assert "authorization" in headers.get("access-control-allow-headers", "")
        assert call("POST", "/train", body, {"Origin": ALLOWED_ORIGIN})[0] == 401

        # --- with the key: the job runs, stops for real, and the HF token is passed on but never stored
        secret = "hf_test_SECRET_value_123"
        status, data, _ = call("POST", "/train", body, {"X-HF-Token": secret, "Host": "localhost:%d" % PORT}, key=key)
        assert status == 200, data
        job = data["id"]
        time.sleep(1.5)
        running = call("GET", "/train/" + job, key=key)[1]
        assert running["state"] == "running" and running["step"] >= 1, running
        stopped = call("POST", "/train/%s/stop" % job, key=key)[1]
        assert stopped["state"] == "stopped", stopped
        step_at_stop = call("GET", "/train/" + job, key=key)[1]["step"]
        time.sleep(1.2)
        after = call("GET", "/train/" + job, key=key)[1]
        assert after["state"] == "stopped" and after["step"] == step_at_stop, ("job kept running after stop", step_at_stop, after)
        assert open(os.path.join(jobs, job, "token-seen.txt")).read() == "yes"
        status, data, headers = call("POST", "/train", {"config": {"steps": 3}, "samples": [{"text": "a"}]}, {"Origin": ALLOWED_ORIGIN}, key=key)
        assert status == 200 and headers.get("access-control-allow-origin") == ALLOWED_ORIGIN, (status, headers)
        quick = data["id"]
        time.sleep(2)
        done = call("GET", "/train/" + quick, key=key)[1]
        assert done["state"] == "done" and done["step"] == 3, done
        assert open(os.path.join(jobs, quick, "token-seen.txt")).read() == "no"
        assert call("GET", "/health")[1] == {"ok": True}, "/health must not count jobs"
    finally:
        stop(server)

    # --- neither secret is in the job files or in the request log; the key is shown once at start
    for root, _dirs, files in os.walk(jobs):
        for name in files:
            text = open(os.path.join(root, name), errors="ignore").read()
            assert secret not in text, "token written to " + name
            assert key not in text, "service key written to " + name
    out.seek(0), err.seek(0)
    shown, log = out.read(), err.read()
    assert shown.count(key) == 1, "the generated key must be shown once at start"
    assert "POST /train" in log, "expected the request log on stderr"
    assert key not in log and secret not in log, "a secret reached the request log"

    # --- the next start reuses the saved key
    server = start(args, env, subprocess.DEVNULL, subprocess.DEVNULL)
    try:
        wait_ready(PORT)
        assert open(key_file).read().strip() == key
        assert call("GET", "/train/none", key=key)[0] == 404
    finally:
        stop(server)


def test_env_key_and_options(work, env):
    """MYLAI_TRAINER_KEY wins and is never printed; --allow-host adds a name; '*' is not an origin."""
    key = "env-key-0123456789-abcdef"
    key_file = os.path.join(work, "unused.key")
    out = open(os.path.join(work, "out-env.txt"), "w+")
    args = ["--port", str(PORT + 1), "--jobs", os.path.join(work, "jobs-env"), "--key-file", key_file, "--allow-host", "trainer.example.com"]
    server = start(args, dict(env, MYLAI_TRAINER_KEY=key), out, subprocess.STDOUT)
    try:
        wait_ready(PORT + 1)
        assert not os.path.exists(key_file), "no key file is needed when the key comes from the environment"
        assert call("GET", "/train/none", key=key, port=PORT + 1)[0] == 404
        assert call("GET", "/train/none", headers={"Host": "trainer.example.com"}, key=key, port=PORT + 1)[0] == 404
        assert call("GET", "/train/none", headers={"Host": "other.example.com"}, key=key, port=PORT + 1)[0] == 403
        assert call("GET", "/train/none", port=PORT + 1)[0] == 401
    finally:
        stop(server)
    out.seek(0)
    assert key not in out.read(), "a key from the environment must not be printed"
    for bad in (["--allow-origin", "*"], ["--allow-origin", "null"], ["--allow-origin", "https://a.example/path"]):
        result = subprocess.run([sys.executable, SERVER, "--port", str(PORT + 2), "--key-file", key_file, *bad], env=env, capture_output=True, timeout=20)
        assert result.returncode != 0, "accepted " + " ".join(bad)
    short = subprocess.run([sys.executable, SERVER, "--port", str(PORT + 2), "--key-file", key_file], env=dict(env, MYLAI_TRAINER_KEY="short"), capture_output=True, timeout=20)
    assert short.returncode != 0, "accepted a key that is too short"


def main():
    work = tempfile.mkdtemp(prefix="mylai-trainer-test-")
    env = dict(os.environ, MYLAI_TRAINER_WORKER=os.path.join(HERE, "fake_worker.py"), FAKE_STEP_SECONDS="0.3")
    env.pop("MYLAI_TRAINER_KEY", None)
    test_generated_key(work, env)
    test_env_key_and_options(work, env)
    print("ok: key required (401), foreign origin and Host refused (403), /health reveals nothing, "
          "stop really stops the job, token and key are never stored or logged")


if __name__ == "__main__":
    main()
