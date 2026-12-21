// Everything myLai asks the engine to do: measure the hardware, download a model, serve it.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { run } = require("./net.cjs");

function engineEnv(setupHome) {
  return { ...process.env, COLI_SETUP_HOME: setupHome, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" };
}

/** Run mylai_probe.py: colibri's setup_hw.py + model_fit.py + setup_catalog.py, as one JSON document. */
async function probeHardware({ python, engineDir, probeScript, modelsDir, quick = false, setupHome }) {
  fs.mkdirSync(modelsDir, { recursive: true });
  const args = [...python.pre, probeScript, engineDir, modelsDir].concat(quick ? ["--quick"] : []);
  const result = await run(python.cmd, args, { cwd: engineDir, env: engineEnv(setupHome), timeoutMs: 120000 });
  const line = result.stdout.trim().split(/\r?\n/).pop() || "";
  let data;
  try {
    data = JSON.parse(line);
  } catch {
    throw new Error("Hardware detection failed: " + (result.stderr || result.stdout).slice(-400));
  }
  if (data.error) throw new Error(data.error);
  return { ...data, measuredAt: new Date().toISOString() };
}

/** Model folders in `modelsDir` (a colibri model folder holds a config.json). */
function installedModels(modelsDir) {
  let entries = [];
  try {
    entries = fs.readdirSync(modelsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && fs.existsSync(path.join(modelsDir, e.name, "config.json")))
    .map((e) => ({ id: e.name, dir: path.join(modelsDir, e.name) }));
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

class EngineRuntime {
  constructor({ engineDir, modelsDir, setupHome, port, origin, onEvent }) {
    Object.assign(this, { engineDir, modelsDir, setupHome, port, origin, onEvent });
    this.server = null;
    this.serverModel = null;
    this.download = null;
    this.logs = [];
  }

  log(line) {
    for (const part of String(line).split(/\r?\n/)) {
      if (!part.trim()) continue;
      this.logs.push(part.slice(0, 500));
      if (this.logs.length > 400) this.logs.shift();
      this.onEvent({ scope: "engine-log", line: part.slice(0, 500) });
    }
  }

  spawnColi(python, args) {
    return spawn(python.cmd, [...python.pre, path.join(this.engineDir, "coli"), ...args], {
      cwd: this.engineDir,
      env: engineEnv(this.setupHome),
      windowsHide: true,
      detached: process.platform !== "win32",
    });
  }

  /** Download one catalog model with colibri's own `coli setup` (resumes a partial download). */
  installModel(python, modelId) {
    if (this.download) return Promise.reject(new Error("A download is already running"));
    if (!/^[A-Za-z0-9._-]+$/.test(modelId)) return Promise.reject(new Error("Invalid model id"));
    fs.mkdirSync(this.modelsDir, { recursive: true });
    fs.mkdirSync(this.setupHome, { recursive: true });
    const child = this.spawnColi(python, ["setup", "--model", modelId, "--dir", this.modelsDir, "--no-start", "--no-browser", "--json"]);
    this.download = { child, modelId };
    let tail = "";
    child.stdout.on("data", (d) => (tail = (tail + d).slice(-4000)));
    child.stderr.on("data", (d) => (tail = (tail + d).slice(-4000)));
    const statePath = path.join(this.setupHome, "install-state.json");
    const timer = setInterval(() => {
      try {
        const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
        this.onEvent({ scope: "model", modelId, phase: state.phase, done: state.done || 0, total: state.total || 0, file: state.file || null });
      } catch {
        /* the state file is rewritten while we read it */
      }
    }, 1000);
    return new Promise((resolve, reject) => {
      child.on("error", (error) => {
        clearInterval(timer);
        this.download = null;
        reject(error);
      });
      child.on("close", (code) => {
        clearInterval(timer);
        const cancelled = this.download && this.download.cancelled;
        this.download = null;
        if (cancelled) return reject(new Error("cancelled"));
        if (code !== 0) return reject(new Error("The download did not finish: " + tail.trim().split(/\r?\n/).slice(-3).join(" ")));
        resolve({ modelId, models: installedModels(this.modelsDir) });
      });
    });
  }

  cancelInstall() {
    if (!this.download) return false;
    this.download.cancelled = true;
    killTree(this.download.child);
    return true;
  }

  status() {
    return { running: Boolean(this.server), model: this.serverModel, port: this.port, baseUrl: `http://127.0.0.1:${this.port}/v1` };
  }

  /** Start `coli serve` for a model folder and wait until its OpenAI-compatible API answers. */
  async start(python, modelDir, { ctx } = {}) {
    if (this.server) await this.stop();
    if (!fs.existsSync(path.join(modelDir, "config.json"))) throw new Error("Model folder not found");
    const args = ["serve", "--model", modelDir, "--host", "127.0.0.1", "--port", String(this.port), "--cors-origin", "+" + this.origin];
    if (ctx) args.push("--ctx", String(ctx));
    const child = this.spawnColi(python, args);
    this.server = child;
    this.serverModel = path.basename(modelDir);
    child.stdout.on("data", (d) => this.log(d));
    child.stderr.on("data", (d) => this.log(d));
    child.on("close", (code) => {
      if (this.server === child) {
        this.server = null;
        this.serverModel = null;
        this.onEvent({ scope: "engine", running: false, code });
      }
    });
    const deadline = Date.now() + 10 * 60000;
    while (Date.now() < deadline) {
      if (this.server !== child) throw new Error("The engine stopped while starting: " + this.logs.slice(-3).join(" "));
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/v1/models`, { signal: AbortSignal.timeout(2000) });
        if (res.ok) {
          const body = await res.json().catch(() => ({}));
          const modelId = (body.data && body.data[0] && body.data[0].id) || this.serverModel;
          this.onEvent({ scope: "engine", running: true, modelId });
          return { ...this.status(), modelId };
        }
      } catch {
        /* still loading */
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    await this.stop();
    throw new Error("The engine did not answer in time");
  }

  async stop() {
    const child = this.server;
    if (!child) return false;
    this.server = null;
    this.serverModel = null;
    killTree(child);
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    this.onEvent({ scope: "engine", running: false, code: 0 });
    return true;
  }

  dispose() {
    this.cancelInstall();
    if (this.server) killTree(this.server);
  }
}

module.exports = { probeHardware, installedModels, EngineRuntime };
