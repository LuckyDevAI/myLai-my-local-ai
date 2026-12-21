// End-to-end check of the desktop engine layer without Electron:
//   node electron/test/engine-e2e.cjs [modelsDir]
// Downloads and verifies the colibri release, finds Python, measures the hardware and, when a model
// folder exists in modelsDir, starts `coli serve`, asks one question and stops it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const engine = require("../lib/engine.cjs");
const python = require("../lib/python.cjs");
const { probeHardware, installedModels, EngineRuntime } = require("../lib/runtime.cjs");

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mylai-e2e-"));
  const engineDir = path.join(root, "engine");
  const modelsDir = process.argv[2] || path.join(root, "models");
  const setupHome = path.join(root, "colibri-setup");
  const st = await engine.install({ dir: engineDir, noticesDir: path.join(__dirname, "..", "third_party", "colibri") });
  console.log("engine", st.version, st.installed, fs.existsSync(path.join(engineDir, "NOTICE")), fs.existsSync(path.join(engineDir, "LICENSE")));
  const py = await python.detect(path.join(root, "py"));
  console.log("python", py);
  if (process.env.MYLAI_TEST_PRIVATE_PYTHON) {
    const own = await python.installPrivate({ privateDir: path.join(root, "py") });
    console.log("private python", own);
  }
  const hw = await probeHardware({ python: py, engineDir, probeScript: path.join(__dirname, "..", "py", "mylai_probe.py"), modelsDir, setupHome });
  console.log("probe", hw.backend, hw.machine.cpu, hw.models.length, hw.models.filter((m) => m.fits).length, "fit");
  const models = installedModels(modelsDir);
  console.log("installed", models);
  if (models[0]) {
    const events = [];
    const rt = new EngineRuntime({ engineDir, modelsDir, setupHome, port: 8000, origin: "http://127.0.0.1:23456", onEvent: (e) => e.scope === "engine" && events.push(e) });
    const started = await rt.start(py, models[0].dir);
    console.log("serve", started);
    const res = await fetch(started.baseUrl + "/chat/completions", { method: "POST", headers: { "content-type": "application/json", origin: "http://127.0.0.1:23456" }, body: JSON.stringify({ model: started.modelId, messages: [{ role: "user", content: "Say hello in one short sentence." }], max_tokens: 40, stream: false }) });
    console.log("cors", res.headers.get("access-control-allow-origin"));
    const body = await res.json();
    console.log("answer", JSON.stringify(body.choices && body.choices[0] && body.choices[0].message).slice(0, 300));
    await rt.stop();
    let down = false;
    try { await fetch(started.baseUrl + "/models", { signal: AbortSignal.timeout(1500) }); } catch { down = true; }
    console.log("stopped", down, events.map((e) => e.running));
  }
  fs.rmSync(root, { recursive: true, force: true });
})().catch((error) => { console.error("FAILED", error); process.exit(1); });
