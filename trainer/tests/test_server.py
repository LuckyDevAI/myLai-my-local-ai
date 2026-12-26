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
        check_compare(jobs, key, finished=quick, stopped=job, secret=secret)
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


def check_compare(jobs, key, finished, stopped, secret):
    """/compare: same key, Host and Origin rules; only for a job that left an adapter; one at a time; really stops."""
    ask = {"job": finished, "questions": ["first question", "second question", "third question"], "max_tokens": 32}
    before = sorted(os.listdir(os.path.join(jobs, finished)))

    # --- refused callers: no key 401, foreign origin 403, foreign Host 403; nothing starts
    for bad in ({}, {"Authorization": "Bearer " + "x" * len(key)}, {"Authorization": "Basic " + key}):
        assert call("POST", "/compare", ask, bad)[0] == 401, bad
    assert call("GET", "/compare/anything")[0] == 401
    assert call("POST", "/compare/anything/stop")[0] == 401
    status, _, headers = call("POST", "/compare", ask, {"Origin": "https://evil.example"}, key=key)
    assert status == 403 and "access-control-allow-origin" not in headers
    status, _, headers = call("OPTIONS", "/compare", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert status == 403 and "access-control-allow-origin" not in headers
    assert call("POST", "/compare", ask, {"Host": "evil.example"}, key=key)[0] == 403
    assert call("GET", "/compare/anything", headers={"Host": "127.0.0.1.evil.example"}, key=key)[0] == 403

    # --- refused requests: unknown job, a job path, a stopped job (no adapter), bad questions, bad max_tokens
    assert call("POST", "/compare", dict(ask, job="doesnotexist"), key=key)[0] == 404
    for path in ("../" + finished, finished + "/../" + finished, "..", ""):
        assert call("POST", "/compare", dict(ask, job=path), key=key)[0] == 404, path
    status, data, _ = call("POST", "/compare", dict(ask, job=stopped), key=key)
    assert status == 409 and "adapter" in data["error"], (status, data)
    for questions in ([], ["ok", ""], ["ok", 7], "one", ["q"] * 21, ["x" * 4001]):
        assert call("POST", "/compare", dict(ask, questions=questions), key=key)[0] == 400, questions
    for tokens in (0, 5000, "many", True, 1.5):
        assert call("POST", "/compare", dict(ask, max_tokens=tokens), key=key)[0] == 400, tokens
    assert sorted(os.listdir(os.path.join(jobs, finished))) == before, "a refused request left files or started a process"
    assert call("GET", "/compare/none", key=key)[0] == 404

    # --- with the key: it runs, answers every question twice, and passes the HF token without storing it
    status, data, _ = call("POST", "/compare", ask, {"X-HF-Token": secret}, key=key)
    assert status == 200, data
    first = data["id"]
    busy_compare = call("POST", "/compare", ask, key=key)
    assert busy_compare[0] == 409, "a second comparison started while the first was running"
    busy_train = call("POST", "/train", {"config": {"steps": 2}, "samples": [{"text": "a"}]}, key=key)
    assert busy_train[0] == 200, "training is not blocked by a comparison"
    call("POST", "/train/%s/stop" % busy_train[1]["id"], key=key)
    for _ in range(40):
        result = call("GET", "/compare/" + first, key=key)[1]
        if result["state"] != "running":
            break
        time.sleep(0.2)
    assert result["state"] == "done" and result["done"] == result["total"] == 3, result
    assert [r["question"] for r in result["results"]] == ask["questions"], result
    assert all(r["base"].startswith("STAND-IN base") and r["tuned"].startswith("STAND-IN tuned (32)") for r in result["results"]), result
    assert set(result["results"][0]) == {"question", "base", "tuned"}, result
    compare_dir = os.path.join(jobs, finished, "compare-" + first)
    assert open(os.path.join(compare_dir, "token-seen.txt")).read() == "yes"

    # --- stop really stops it: no further answers arrive
    long = call("POST", "/compare", dict(ask, questions=["q%d" % i for i in range(20)]), key=key)[1]["id"]
    time.sleep(1.0)
    stopped_now = call("POST", "/compare/%s/stop" % long, key=key)[1]
    assert stopped_now["state"] == "stopped" and 1 <= stopped_now["done"] < 20, stopped_now
    time.sleep(1.0)
    after = call("GET", "/compare/" + long, key=key)[1]
    assert after["state"] == "stopped" and after["done"] == stopped_now["done"], ("comparison kept running after stop", after)

    # --- a comparison is refused while a job trains
    training = call("POST", "/train", {"config": {"steps": 200}, "samples": [{"text": "a"}]}, key=key)[1]["id"]
    status, data, _ = call("POST", "/compare", ask, key=key)
    assert status == 409, (status, data)
    assert call("POST", "/compare", dict(ask, job=training), key=key)[0] == 409, "compared a job that is still training"
    call("POST", "/train/%s/stop" % training, key=key)


def test_compare_after_restart(work, env):
    """A finished job can be compared after the service restarts: its adapter is on disk."""
    key = "restart-key-0123456789-abcdef"
    jobs = os.path.join(work, "jobs-restart")
    args = ["--port", str(PORT + 3), "--jobs", jobs, "--key-file", os.path.join(work, "unused.key")]
    env = dict(env, MYLAI_TRAINER_KEY=key)
    server = start(args, env, subprocess.DEVNULL, subprocess.DEVNULL)
    try:
        wait_ready(PORT + 3)
        job = call("POST", "/train", {"config": {"steps": 2}, "samples": [{"text": "a"}]}, key=key, port=PORT + 3)[1]["id"]
        for _ in range(40):
            if call("GET", "/train/" + job, key=key, port=PORT + 3)[1]["state"] == "done":
                break
            time.sleep(0.2)
    finally:
        stop(server)
    server = start(args, env, subprocess.DEVNULL, subprocess.DEVNULL)
    try:
        wait_ready(PORT + 3)
        assert call("GET", "/train/" + job, key=key, port=PORT + 3)[0] == 404, "jobs in memory do not survive a restart"
        status, data, _ = call("POST", "/compare", {"job": job, "questions": ["after restart"]}, key=key, port=PORT + 3)
        assert status == 200, data
        for _ in range(40):
            result = call("GET", "/compare/" + data["id"], key=key, port=PORT + 3)[1]
            if result["state"] != "running":
                break
            time.sleep(0.2)
        assert result["state"] == "done" and result["results"][0]["question"] == "after restart", result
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
    env = dict(os.environ, MYLAI_TRAINER_WORKER=os.path.join(HERE, "fake_worker.py"),
               MYLAI_TRAINER_COMPARE_WORKER=os.path.join(HERE, "fake_compare_worker.py"), FAKE_STEP_SECONDS="0.3")
    env.pop("MYLAI_TRAINER_KEY", None)
    test_generated_key(work, env)
    test_env_key_and_options(work, env)
    test_compare_after_restart(work, env)
    print("ok: /compare needs the key (401), refuses foreign origin and Host (403), unknown or unfinished jobs, "
          "runs one at a time, really stops, and works after a restart")
    print("ok: key required (401), foreign origin and Host refused (403), /health reveals nothing, "
          "stop really stops the job, token and key are never stored or logged")


if __name__ == "__main__":
    main()
