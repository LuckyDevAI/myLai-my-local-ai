#!/usr/bin/env python3
"""Test stand-in for train_worker.py: no model, it only writes progress like a slow real run,
so the service's start, status and stop can be tested on a machine without a GPU."""
import json
import os
import sys
import time

job = sys.argv[1]
cfg = json.load(open(os.path.join(job, "config.json"), encoding="utf-8"))
steps = int(cfg.get("steps") or 20)
with open(os.path.join(job, "token-seen.txt"), "w") as handle:      # says only whether a token arrived
    handle.write("yes" if os.environ.get("HF_TOKEN") else "no")
for step in range(1, steps + 1):
    time.sleep(float(os.environ.get("FAKE_STEP_SECONDS", "0.3")))
    tmp = os.path.join(job, "progress.json.tmp")
    with open(tmp, "w") as handle:
        json.dump({"state": "running", "step": step, "steps": steps, "loss": round(2.0 / step + 0.3, 4), "val_loss": None}, handle)
    os.replace(tmp, os.path.join(job, "progress.json"))
os.makedirs(os.path.join(job, "adapter"), exist_ok=True)           # an empty stand-in for the saved adapter
with open(os.path.join(job, "progress.json"), "w") as handle:
    json.dump({"state": "done", "step": steps, "steps": steps, "loss": 0.4}, handle)
