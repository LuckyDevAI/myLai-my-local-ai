// Python: found on the system, or a private copy myLai adds without administrator rights.
const fs = require("node:fs");
const path = require("node:path");
const { downloadVerified, run, extract } = require("./net.cjs");

/** python-build-standalone (astral-sh), CPython 3.12.16, "install_only" builds. */
const STANDALONE = {
  version: "3.12.16",
  base: "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/",
  assets: {
    "win32-x64": { name: "cpython-3.12.16+20261215-x86_64-pc-windows-msvc-install_only.tar.gz", sha256: "b5bd28026facbca690b9bd546d98e638a1fa9351298de0896f0d31073c4e7a81" },
    "linux-x64": { name: "cpython-3.12.16+20261215-x86_64-unknown-linux-gnu-install_only.tar.gz", sha256: "bcf13b51a5db1de95ae4e72498c0d46f14dd79a7fee55b58cb7f4166687b9093" },
    "linux-arm64": { name: "cpython-3.12.16+20261215-aarch64-unknown-linux-gnu-install_only.tar.gz", sha256: "71bdb4f0109369e12e46517eaf12b0b665164afa7742845e7bca9344ae66e7ae" },
    "darwin-arm64": { name: "cpython-3.12.16+20261215-aarch64-apple-darwin-install_only.tar.gz", sha256: "8f49cf65aeaf5f9e412ba809c8fd298bdd062e51995dcbe68fc566d70495ead4" },
    "darwin-x64": { name: "cpython-3.12.16+20261215-x86_64-apple-darwin-install_only.tar.gz", sha256: "b97d29d167d50b9e266b853edfcf8a2ff7923fb063cdf72c7e8f62e4ea9fc2f6" },
  },
};
const MIN = [3, 9];

const privateExe = (dir) => (process.platform === "win32" ? path.join(dir, "python", "python.exe") : path.join(dir, "python", "bin", "python3"));

async function versionOf(cmd, pre = []) {
  const result = await run(cmd, [...pre, "-c", "import sys;print('.'.join(map(str,sys.version_info[:3])))"], { timeoutMs: 8000 });
  const match = /^(\d+)\.(\d+)\.(\d+)\s*$/.exec(result.stdout.trim());
  if (result.code !== 0 || !match) return null;
  const ok = Number(match[1]) > MIN[0] || (Number(match[1]) === MIN[0] && Number(match[2]) >= MIN[1]);
  return ok ? match.slice(1, 4).join(".") : null;
}

/** The Python myLai will use: its private copy first, then the system's. Null when none works. */
async function detect(privateDir) {
  const own = privateExe(privateDir);
  if (fs.existsSync(own)) {
    const version = await versionOf(own);
    if (version) return { cmd: own, pre: [], version, source: "mylai" };
  }
  const candidates = process.platform === "win32" ? [["py", ["-3"]], ["python", []], ["python3", []]] : [["python3", []], ["python", []]];
  for (const [cmd, pre] of candidates) {
    const version = await versionOf(cmd, pre);
    if (version) return { cmd, pre, version, source: "system" };
  }
  return null;
}

/** Add a private Python under `privateDir` (about 25 to 60 MB download, no administrator rights). */
async function installPrivate({ privateDir, key = `${process.platform}-${process.arch}`, onProgress, signal }) {
  const asset = STANDALONE.assets[key];
  if (!asset) throw new Error("No private Python build for this system (" + key + ")");
  fs.mkdirSync(privateDir, { recursive: true });
  const archive = path.join(privateDir, asset.name);
  await downloadVerified({ url: STANDALONE.base + encodeURIComponent(asset.name), dest: archive, sha256: asset.sha256, signal, onProgress: (p) => onProgress && onProgress({ phase: "download", ...p }) });
  if (onProgress) onProgress({ phase: "unpack" });
  fs.rmSync(path.join(privateDir, "python"), { recursive: true, force: true });
  await extract(archive, privateDir);
  fs.rmSync(archive, { force: true });
  const found = await detect(privateDir);
  if (!found || found.source !== "mylai") throw new Error("The private Python did not start after installation");
  return found;
}

module.exports = { STANDALONE, detect, installPrivate, privateExe };
