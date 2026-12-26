// Find a program on PATH without a shell. Returns its absolute path, or null.
const fs = require("node:fs");
const path = require("node:path");

const isFile = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};
const isRunnable = (file, platform) => {
  if (!isFile(file)) return false;
  if (platform === "win32") return true;
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

function resolveCommand(command, { env = process.env, platform = process.platform, cwd } = {}) {
  if (typeof command !== "string" || !command || /[\0\r\n]/.test(command)) return null;
  // Paths are handled by the system myLai runs on; `platform` only decides the PATH rules.
  const p = path;
  const exts = platform === "win32" ? ["", ...String(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  const candidates = (base) => exts.map((ext) => base + ext);
  if (p.isAbsolute(command) || /[\\/]/.test(command)) {
    const base = p.isAbsolute(command) ? command : p.resolve(cwd || process.cwd(), command);
    return candidates(base).find((file) => isRunnable(file, platform)) || null;
  }
  const dirs = String(env.PATH || env.Path || "").split(platform === "win32" ? ";" : ":").filter(Boolean);
  for (const dir of dirs) {
    const found = candidates(p.join(dir, command)).find((file) => isRunnable(file, platform));
    if (found) return found;
  }
  return null;
}

module.exports = { resolveCommand };
