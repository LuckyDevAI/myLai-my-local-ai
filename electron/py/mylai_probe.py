#!/usr/bin/env python3
"""myLai hardware probe.

Part of myLai (Apache-2.0, Apprentice Technology). This file is NOT part of colibri:
it only imports colibri's own, unmodified setup_hw.py, model_fit.py and setup_catalog.py
(Apache-2.0, Copyright 2026 Vincenzo Fornaro) from the engine folder given as first
argument, and prints one JSON document on stdout:

  {"hardware": setup_hw.detect(), "machine": model_fit.machine_from_hw(),
   "backend": "cuda"|"vulkan"|"cpu", "models": [setup_catalog.as_dict(row), ...]}

Usage: python mylai_probe.py ENGINE_DIR [MODELS_DIR] [--quick]
  --quick  skip the RAM and CPU bandwidth measurements (about 3 seconds)
"""
import json
import os
import platform
import sys


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    if not args:
        print(json.dumps({"error": "engine folder missing"}))
        return 2
    engine_dir = os.path.abspath(args[0])
    models_dir = os.path.abspath(os.path.expanduser(args[1])) if len(args) > 1 else os.path.expanduser("~")
    quick = "--quick" in argv
    sys.path.insert(0, engine_dir)
    import setup_hw
    import model_fit
    import setup_catalog
    try:
        import version
        engine_version = getattr(version, "__version__", None)
    except Exception:
        engine_version = None

    hw = setup_hw.detect(models_dir)
    memory = hw.get("memory") or {}
    cuda = None
    if hw.get("nvidia"):
        try:
            cuda = (setup_hw._probe_cuda_child() or {}).get("devices")
        except Exception:
            cuda = None
    ram_gbs = cpu_gbs = None
    if not quick:
        try:
            ram_gbs = model_fit.measure_ram_bandwidth(avail_bytes=memory.get("available"))
            cpu_gbs = model_fit.measure_cpu_gbs()
        except Exception:
            ram_gbs = cpu_gbs = None
    try:
        disk = model_fit.disk_kind(models_dir)
    except Exception:
        disk = None
    machine = model_fit.machine_from_hw(hw, ram_gbs, disk, cuda, cpu_gbs)

    cards = machine.get("cards") or []
    if any(c.get("vendor") == "NVIDIA" for c in cards):
        backend = "cuda"
    elif cards or machine.get("integrated"):
        backend = "vulkan"
    else:
        backend = "cpu"
    families = {entry.family for entry in setup_catalog.catalog()}
    os_name = {"Windows": "win32", "Darwin": "darwin"}.get(platform.system(), "linux")
    disk_free = (hw.get("disk") or {}).get("free_bytes")
    rows = setup_catalog.recommend(
        memory.get("total"), disk_free, os_name=os_name, machine=platform.machine(),
        fit=machine, backends={family: backend for family in families})
    out = {
        "probe": 1,
        "engine_version": engine_version,
        "measured": not quick,
        "backend": backend,
        "hardware": hw,
        "machine": machine,
        "models": [setup_catalog.as_dict(row) for row in rows],
    }
    print(json.dumps(out, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
