// Settings and the encrypted Hugging Face token, both in the user's data folder.
const fs = require("node:fs");
const path = require("node:path");

const DEFAULTS = { updateMode: "manual", modelsDir: null, tokenInMemoryOnly: false };

class Settings {
  constructor(dir) {
    this.file = path.join(dir, "settings.json");
    try {
      this.data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, "utf8")) };
    } catch {
      this.data = { ...DEFAULTS };
    }
  }
  get() {
    return { ...this.data };
  }
  set(patch) {
    const next = { ...this.data };
    if (patch.updateMode === "auto" || patch.updateMode === "manual") next.updateMode = patch.updateMode;
    if (typeof patch.modelsDir === "string" || patch.modelsDir === null) next.modelsDir = patch.modelsDir;
    this.data = next;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(next, null, 2));
    return this.get();
  }
}

/** The token is encrypted with the operating system's keychain (Electron safeStorage).
 *  Where no keychain is available it is kept in memory for this session only: never in clear text on disk. */
class TokenVault {
  constructor(dir, safeStorage) {
    this.file = path.join(dir, "hf-token.bin");
    this.safeStorage = safeStorage;
    this.memory = null;
  }
  canEncrypt() {
    try {
      return Boolean(this.safeStorage && this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }
  status() {
    return { set: Boolean(this.memory) || fs.existsSync(this.file), persisted: fs.existsSync(this.file), encryption: this.canEncrypt() };
  }
  set(token) {
    const value = String(token || "").trim();
    if (!value) return this.clear();
    if (this.canEncrypt()) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, this.safeStorage.encryptString(value), { mode: 0o600 });
      this.memory = null;
    } else {
      this.memory = value;
    }
    return this.status();
  }
  clear() {
    this.memory = null;
    fs.rmSync(this.file, { force: true });
    return this.status();
  }
  /** Main process only: never sent to the interface. */
  read() {
    if (this.memory) return this.memory;
    try {
      return this.safeStorage.decryptString(fs.readFileSync(this.file));
    } catch {
      return null;
    }
  }
}

module.exports = { Settings, TokenVault };
