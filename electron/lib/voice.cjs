// Isolated Python environment, fixed model, WAV input only. No audio network requests.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MAX_SECONDS = 120;
const SAMPLE_RATE = 16000;
function validateAudio(input) {
  if (!(input instanceof ArrayBuffer) && !ArrayBuffer.isView(input)) throw new Error("voice-invalid-audio");
  const wav = input instanceof ArrayBuffer ? Buffer.from(input) : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (wav.length < 46 || wav.length > 44 + MAX_SECONDS * SAMPLE_RATE * 2 ||
      wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE" ||
      wav.toString("ascii", 12, 16) !== "fmt " || wav.readUInt32LE(16) !== 16 ||
      wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== SAMPLE_RATE ||
      wav.readUInt32LE(28) !== SAMPLE_RATE * 2 || wav.readUInt16LE(32) !== 2 || wav.readUInt16LE(34) !== 16 ||
      wav.toString("ascii", 36, 40) !== "data" || wav.readUInt32LE(40) !== wav.length - 44 ||
      wav.readUInt32LE(4) !== wav.length - 8 || (wav.length - 44) % 2 !== 0) throw new Error("voice-invalid-audio");
  return wav;
}

class LocalVoice {
  constructor({ dir, script, getPython, onEvent = () => {} }) {
    Object.assign(this, { dir, script, getPython, onEvent });
    this.child = null;
    this.busy = false;
    this.cancelled = false;
    this.controller = null;
    // A previous crash may have interrupted cleanup; never retain its recording.
    fs.rmSync(path.join(this.dir, "recording.wav"), { force: true });
  }
  executable() {
    return process.platform === "win32" ? path.join(this.dir, "venv", "Scripts", "python.exe") : path.join(this.dir, "venv", "bin", "python");
  }
  status() {
    return { ready: fs.existsSync(path.join(this.dir, "ready.json")) && fs.existsSync(this.executable()) &&
      fs.existsSync(path.join(this.dir, "model", "model.bin")), busy: this.busy, model: "Whisper base" };
  }
  run(cmd, args, offline = false) {
    if (this.cancelled) return Promise.reject(new Error("voice-cancelled"));
    return new Promise((resolve, reject) => {
      const env = { ...process.env, HF_HUB_DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1" };
      if (offline) Object.assign(env, { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" });
      const child = spawn(cmd, args, { env, windowsHide: true, detached: process.platform !== "win32" });
      this.child = child;
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => this.cancel(), offline ? 5 * 60000 : 20 * 60000);
      child.stdout.on("data", (d) => { stdout = (stdout + d).slice(-65536); });
      child.stderr.on("data", (d) => { stderr = (stderr + d).slice(-2000); });
      child.once("error", () => { clearTimeout(timer); this.child = null; reject(new Error("voice-process-failed")); });
      child.once("close", (code) => {
        clearTimeout(timer);
        this.child = null;
        if (this.cancelled) reject(new Error("voice-cancelled"));
        else if (code !== 0) {
          // Diagnostic output stays on the machine, never includes the audio or transcript.
          console.error("myLai voice process failed:", stderr);
          reject(new Error(offline ? "voice-transcribe-failed" : "voice-install-failed"));
        } else resolve(stdout);
      });
    });
  }
  async install() {
    if (this.busy) throw new Error("voice-busy");
    this.busy = true;
    this.cancelled = false;
    this.controller = new AbortController();
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.rmSync(path.join(this.dir, "ready.json"), { force: true });
      this.onEvent({ scope: "voice", phase: "python" });
      const py = await this.getPython(this.controller.signal);
      await this.run(py.cmd, [...(py.pre || []), "-m", "venv", path.join(this.dir, "venv")]);
      this.onEvent({ scope: "voice", phase: "dependencies" });
      await this.run(this.executable(), ["-m", "pip", "install", "--disable-pip-version-check", "faster-whisper==1.2.1"]);
      this.onEvent({ scope: "voice", phase: "model" });
      await this.run(this.executable(), [this.script, "install", "--model", path.join(this.dir, "model")]);
      fs.writeFileSync(path.join(this.dir, "ready.json"), JSON.stringify({ version: 1 }));
      return { ...this.status(), busy: false };
    } finally { this.busy = false; this.controller = null; }
  }
  async transcribe(input) {
    const wav = validateAudio(input);
    if (this.busy) throw new Error("voice-busy");
    if (!this.status().ready) throw new Error("voice-model-missing");
    this.busy = true;
    this.cancelled = false;
    const audio = path.join(this.dir, "recording.wav");
    try {
      fs.writeFileSync(audio, wav, { mode: 0o600 });
      const output = await this.run(this.executable(), [this.script, "transcribe", "--model", path.join(this.dir, "model"), "--audio", audio], true);
      const result = JSON.parse(output.trim());
      if (typeof result.text !== "string") throw new Error("voice-transcribe-failed");
      return { text: result.text, language: result.language };
    } finally { fs.rmSync(audio, { force: true }); this.busy = false; }
  }
  cancel() {
    this.cancelled = true;
    this.controller?.abort();
    const child = this.child;
    if (!child) return;
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      killer.on("error", () => child.kill());
    } else {
      try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    }
  }
}
module.exports = { LocalVoice, validateAudio };