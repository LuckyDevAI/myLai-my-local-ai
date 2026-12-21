// Downloads with a SHA-256 check, and small JSON requests. Plain Node: no Electron import.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const UA = { "user-agent": "myLai-desktop" };

/** Download `url` to `dest`, report progress, and refuse a file whose SHA-256 is not `sha256`. */
async function downloadVerified({ url, dest, sha256, onProgress, signal }) {
  if (!/^[0-9a-f]{64}$/.test(sha256 || "")) throw new Error("Missing SHA-256 for " + url);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const partial = dest + ".part";
  const res = await fetch(url, { headers: UA, redirect: "follow", signal });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get("content-length")) || 0;
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(partial);
  let done = 0;
  let last = 0;
  try {
    for await (const chunk of res.body) {
      hash.update(chunk);
      done += chunk.length;
      if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
      const now = Date.now();
      if (onProgress && now - last > 200) {
        last = now;
        onProgress({ done, total });
      }
    }
  } finally {
    await new Promise((resolve) => out.end(resolve));
  }
  const digest = hash.digest("hex");
  if (digest !== sha256) {
    fs.rmSync(partial, { force: true });
    throw new Error("Checksum mismatch: the downloaded file was discarded");
  }
  fs.renameSync(partial, dest);
  if (onProgress) onProgress({ done, total: total || done });
  return dest;
}

async function getJson(url, { timeoutMs = 15000 } = {}) {
  const res = await fetch(url, {
    headers: { ...UA, accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Run a command and collect its output. Never uses a shell. */
function run(cmd, args, { cwd, env, timeoutMs = 60000, onLine } = {}) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child;
    try {
      child = spawn(cmd, args, { cwd, env, windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout, stderr: String(error) });
      return;
    }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => {
      stdout += d;
      if (onLine) onLine(String(d));
    });
    child.stderr.on("data", (d) => {
      stderr += d;
      if (onLine) onLine(String(d));
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(error) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** Unpack a .zip or .tar.gz with the system `tar` (bsdtar on Windows 10+ reads both). */
async function extract(archive, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  const result = await run(tar, ["-xf", archive, "-C", dir], { timeoutMs: 10 * 60000 });
  if (result.code !== 0) throw new Error("Could not unpack the archive: " + result.stderr.slice(-300));
}

/** Compare dotted versions: 1 when a > b, -1 when a < b, 0 when equal. */
function compareVersions(a, b) {
  const parse = (v) => String(v || "").replace(/^v/, "").split(".").map((p) => parseInt(p, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

module.exports = { downloadVerified, getJson, run, extract, compareVersions };
