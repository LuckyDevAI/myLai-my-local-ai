#!/usr/bin/env python3
"""Test stand-in for compare_worker.py: no model. It answers each question with two marked
texts, slowly, so the service's start, status, stop and refusals can be tested without a GPU.
It is NOT a comparison: the answers only prove which request reached which process."""
import json
import os
import sys
import time

job, folder = sys.argv[1], sys.argv[2]
request = json.load(open(os.path.join(folder, "request.json"), encoding="utf-8"))
assert os.path.isdir(os.path.join(job, "adapter")), "started without an adapter"
with open(os.path.join(folder, "token-seen.txt"), "w") as handle:
    handle.write("yes" if os.environ.get("HF_TOKEN") else "no")
results = []
for question in request["questions"]:
    time.sleep(float(os.environ.get("FAKE_STEP_SECONDS", "0.3")))
    results.append({"question": question, "base": "STAND-IN base: " + question, "tuned": "STAND-IN tuned (%d): %s" % (request["max_tokens"], question)})
    tmp = os.path.join(folder, "progress.json.tmp")
    with open(tmp, "w") as handle:
        json.dump({"state": "running", "device": "stand-in", "results": results}, handle)
    os.replace(tmp, os.path.join(folder, "progress.json"))
with open(os.path.join(folder, "progress.json"), "w") as handle:
    json.dump({"state": "done", "device": "stand-in", "results": results}, handle)
