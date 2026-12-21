#!/usr/bin/env python3
"""python trainer/tests/test_server.py: the service really stops a job, and never stores the token."""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 8097
BASE = "http://127.0.0.1:%d" % PORT


def call(method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read())


def main():
    jobs = tempfile.mkdtemp(prefix="mylai-trainer-test-")
    env = dict(os.environ, MYLAI_TRAINER_WORKER=os.path.join(HERE, "fake_worker.py"), FAKE_STEP_SECONDS="0.3")
    server = subprocess.Popen([sys.executable, os.path.join(HERE, "..", "server.py"), "--port", str(PORT), "--jobs", jobs], env=env)
    try:
        for _ in range(50):
            try:
                call("GET", "/health")
                break
            except OSError:
                time.sleep(0.1)
        secret = "hf_test_SECRET_value_123"
        job = call("POST", "/train", {"config": {"steps": 200}, "samples": [{"text": "a"}]}, {"X-HF-Token": secret})["id"]
        time.sleep(1.5)
        running = call("GET", "/train/" + job)
        assert running["state"] == "running" and running["step"] >= 1, running
        stopped = call("POST", "/train/%s/stop" % job)
        assert stopped["state"] == "stopped", stopped
        step_at_stop = call("GET", "/train/" + job)["step"]
        time.sleep(1.2)
        after = call("GET", "/train/" + job)
        assert after["state"] == "stopped" and after["step"] == step_at_stop, ("job kept running after stop", step_at_stop, after)
        assert open(os.path.join(jobs, job, "token-seen.txt")).read() == "yes"
        for root, _dirs, files in os.walk(jobs):
            for name in files:
                assert secret not in open(os.path.join(root, name), errors="ignore").read(), "token written to " + name
        quick = call("POST", "/train", {"config": {"steps": 3}, "samples": [{"text": "a"}]})["id"]
        time.sleep(2)
        done = call("GET", "/train/" + quick)
        assert done["state"] == "done" and done["step"] == 3, done
        assert open(os.path.join(jobs, quick, "token-seen.txt")).read() == "no"
        print("ok: stop really stops the job; the token is passed on but never stored")
    finally:
        server.terminate()
        server.wait(timeout=10)


if __name__ == "__main__":
    main()
