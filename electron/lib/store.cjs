// Settings and the encrypted secrets (Hugging Face token, training service key), in the user's data folder.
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

/** One secret per vault (the Hugging Face token, the training service key), each in its own file.
 *  The value is encrypted with the operating system's keychain (Electron safeStorage, asynchronous
 *  API: the synchronous one is deprecated since Electron 45). Where no keychain is available it is
 *  kept in memory for this session only: never in clear text on disk. */
class TokenVault {
  constructor(dir, safeStorage, name = "hf-token.bin") {
    this.file = path.join(dir, name);
    this.safeStorage = safeStorage;
    this.memory = null;
  }
  async canEncrypt() {
    try {
      return Boolean(this.safeStorage && (await this.safeStorage.isAsyncEncryptionAvailable()));
    } catch {
      return false;
    }
  }
  async status() {
    const persisted = fs.existsSync(this.file);
    return { set: Boolean(this.memory) || persisted, persisted, encryption: await this.canEncrypt() };
  }
  async write(value) {
    const encrypted = await this.safeStorage.encryptStringAsync(value);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  async set(token) {
    const value = String(token || "").trim();
    if (!value) return this.clear();
    if (await this.canEncrypt()) {
      await this.write(value);
      this.memory = null;
    } else {
      fs.rmSync(this.file, { force: true });
      this.memory = value;
    }
    return this.status();
  }
  async clear() {
    this.memory = null;
    fs.rmSync(this.file, { force: true });
    return this.status();
  }
  /** Main process only: never sent to the interface. */
  async read() {
    if (this.memory) return this.memory;
    try {
      const { result, shouldReEncrypt } = await this.safeStorage.decryptStringAsync(fs.readFileSync(this.file));
      if (!result) return null;
      // The operating system rotated its key: store the secret again under the new one.
      if (shouldReEncrypt) await this.write(result).catch(() => {});
      return result;
    } catch {
      return null;
    }
  }
}

module.exports = { Settings, TokenVault };
