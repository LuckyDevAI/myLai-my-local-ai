// Saved conversations (with the text of their attachments), encrypted on disk.
//  - One random 256-bit key encrypts every conversation (AES-256-GCM, one file each). The key
//    itself is stored wrapped by the operating system's keychain (Electron safeStorage,
//    asynchronous API) and stays in this process: the interface never sees it.
//  - Where the keychain cannot protect the key (none available, or on Linux only the
//    "basic_text" fallback, which uses a fixed password), nothing is written at all.
//  - A key file that cannot be opened, or a conversation that cannot be decrypted, is never
//    overwritten or deleted on its own: only an explicit request of the user removes it.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MAGIC = Buffer.from("MLC1");
const HEADER = MAGIC.length + 8 + 12 + 16; // magic, key id, nonce, authentication tag
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const EXT = ".mlc";
const MAX_BYTES = 256 * 1024 * 1024;
const fail = (code) => new Error(code);

const isConversation = (c) => Boolean(c) && typeof c === "object" && typeof c.id === "string" && typeof c.title === "string" && Array.isArray(c.messages);

function syncDirectory(file, platform) {
  let fd = null;
  try {
    fd = fs.openSync(path.dirname(file), "r");
    fs.fsyncSync(fd);
  } catch (error) {
    // Windows cannot open or sync a directory this way. Only this directory sync is optional there.
    if (platform !== "win32") throw error;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

function writePrivate(file, data, flag = "w", platform = process.platform) {
  const tmp = file + ".tmp";
  let fd = null;
  try {
    fd = fs.openSync(tmp, "w", 0o600);
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  if (flag === "wx" && fs.existsSync(file)) {
    fs.rmSync(tmp, { force: true });
    throw fail("chat-key-exists");
  }
  fs.renameSync(tmp, file);
  // The rename itself must survive a power loss before a caller may delete its clear-text source.
  syncDirectory(file, platform);
}

class ChatVault {
  constructor({ dir, safeStorage, platform = process.platform }) {
    this.root = dir;
    this.keyFile = path.join(dir, "chat-key.bin");
    this.dir = path.join(dir, "chats");
    this.safeStorage = safeStorage;
    this.platform = platform;
    this.key = null;
    this.kid = null;
    /** Files this session read or wrote with the current key: the only ones it may replace or delete. */
    this.known = new Set();
    this.queue = Promise.resolve();
  }
  /** Every operation waits for the previous one. */
  run(work) {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => {});
    return next;
  }
  /** Can the system keychain really protect a key? */
  async protection() {
    let available = false;
    try {
      available = Boolean(this.safeStorage && (await this.safeStorage.isAsyncEncryptionAvailable()));
    } catch {
      available = false;
    }
    if (!available) return { ok: false, reason: "no-keychain" };
    if (this.platform === "linux") {
      let backend = "";
      try {
        backend = typeof this.safeStorage.getSelectedStorageBackend === "function" ? String(this.safeStorage.getSelectedStorageBackend()) : "";
      } catch {
        backend = "unknown";
      }
      // basic_text: a password written in the program. unknown: no way to tell, so not trusted either.
      if (backend === "basic_text" || backend === "unknown") return { ok: false, reason: "basic-text" };
    }
    return { ok: true, reason: null };
  }
  files() {
    try {
      return fs.readdirSync(this.dir).filter((name) => name.endsWith(EXT) && ID.test(name.slice(0, -EXT.length)));
    } catch {
      return [];
    }
  }
  /** Opens (or, the first time, creates) the key. Never replaces a key file it cannot open. */
  async unlock() {
    if (this.key) return { mode: "encrypted", reason: null };
    const protection = await this.protection();
    if (!protection.ok) return { mode: "unavailable", reason: protection.reason };
    let wrapped = null;
    try {
      wrapped = fs.readFileSync(this.keyFile);
    } catch (error) {
      if (!error || error.code !== "ENOENT") return { mode: "locked", reason: "key-unreadable" };
    }
    if (wrapped) {
      try {
        const { result, shouldReEncrypt } = await this.safeStorage.decryptStringAsync(wrapped);
        const data = JSON.parse(result);
        const key = Buffer.from(String(data.key), "base64");
        const kid = Buffer.from(String(data.kid), "hex");
        if (data.v !== 1 || key.length !== 32 || kid.length !== 8) throw fail("chat-key-format");
        this.key = key;
        this.kid = kid;
        // The operating system rotated its own key: wrap ours again under the new one.
        if (shouldReEncrypt) await this.safeStorage.encryptStringAsync(result).then((again) => writePrivate(this.keyFile, again, "w", this.platform));
      } catch {
        return { mode: "locked", reason: "key-unreadable" };
      }
      return { mode: "encrypted", reason: null };
    }
    const key = crypto.randomBytes(32);
    const kid = crypto.randomBytes(8);
    const sealed = await this.safeStorage.encryptStringAsync(JSON.stringify({ v: 1, kid: kid.toString("hex"), key: key.toString("base64") }));
    // What was written must open again before anything is encrypted with it.
    const back = await this.safeStorage.decryptStringAsync(sealed);
    if (!back || JSON.parse(back.result).key !== key.toString("base64")) return { mode: "unavailable", reason: "no-keychain" };
    fs.mkdirSync(this.root, { recursive: true });
    writePrivate(this.keyFile, sealed, "wx", this.platform);
    this.key = key;
    this.kid = kid;
    return { mode: "encrypted", reason: null };
  }
  seal(id, conversation) {
    const text = Buffer.from(JSON.stringify(conversation), "utf8");
    if (text.length > MAX_BYTES) throw fail("chat-too-large");
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, nonce);
    // The file name is part of what is authenticated: a file copied over another one does not open.
    cipher.setAAD(Buffer.concat([MAGIC, this.kid, Buffer.from(id, "utf8")]));
    const body = Buffer.concat([cipher.update(text), cipher.final()]);
    return Buffer.concat([MAGIC, this.kid, nonce, cipher.getAuthTag(), body]);
  }
  /** The conversation in a file, or null when it cannot be read with the current key. */
  open(id, data) {
    try {
      if (data.length < HEADER || !data.subarray(0, 4).equals(MAGIC) || !data.subarray(4, 12).equals(this.kid)) return null;
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, data.subarray(12, 24));
      decipher.setAAD(Buffer.concat([MAGIC, this.kid, Buffer.from(id, "utf8")]));
      decipher.setAuthTag(data.subarray(24, 40));
      const conversation = JSON.parse(Buffer.concat([decipher.update(data.subarray(40)), decipher.final()]).toString("utf8"));
      return isConversation(conversation) && conversation.id === id ? conversation : null;
    } catch {
      return null;
    }
  }
  readable(id) {
    if (this.known.has(id)) return true;
    try {
      if (!this.open(id, fs.readFileSync(path.join(this.dir, id + EXT)))) return false;
    } catch {
      return false;
    }
    this.known.add(id);
    return true;
  }
  status() {
    return this.run(async () => ({ ...(await this.unlock()), files: this.files().length }));
  }
  /** Every conversation that opens, and how many files do not. */
  list() {
    return this.run(async () => {
      const state = await this.unlock();
      const names = this.files();
      if (state.mode !== "encrypted") return { ...state, files: names.length, conversations: [], unreadable: names.length };
      const conversations = [];
      let unreadable = 0;
      for (const name of names) {
        const id = name.slice(0, -EXT.length);
        let conversation = null;
        try {
          conversation = this.open(id, fs.readFileSync(path.join(this.dir, name)));
        } catch {
          conversation = null;
        }
        if (conversation) {
          this.known.add(id);
          conversations.push(conversation);
        } else unreadable++;
      }
      return { ...state, files: names.length, conversations, unreadable };
    });
  }
  put(conversation) {
    return this.run(async () => {
      if (!isConversation(conversation) || !ID.test(conversation.id)) throw fail("chat-invalid");
      const state = await this.unlock();
      if (state.mode !== "encrypted") throw fail(state.mode === "locked" ? "chat-locked" : "chat-not-encrypted");
      const file = path.join(this.dir, conversation.id + EXT);
      // A file that is there and does not open belongs to a lost key or is damaged: it is left as it is.
      if (fs.existsSync(file) && !this.readable(conversation.id)) throw fail("chat-unreadable-exists");
      const data = this.seal(conversation.id, conversation);
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      if (this.platform !== "win32") fs.chmodSync(this.dir, 0o700);
      writePrivate(file, data, "w", this.platform);
      this.known.add(conversation.id);
      return true;
    });
  }
  /** Deletes conversations that open with the current key. Others are not touched. */
  remove(ids) {
    return this.run(async () => {
      const state = await this.unlock();
      if (state.mode !== "encrypted") throw fail(state.mode === "locked" ? "chat-locked" : "chat-not-encrypted");
      let removed = 0;
      for (const id of Array.isArray(ids) ? ids : []) {
        if (typeof id !== "string" || !ID.test(id)) continue;
        const file = path.join(this.dir, id + EXT);
        if (!fs.existsSync(file) || !this.readable(id)) continue;
        fs.rmSync(file, { force: true });
        this.known.delete(id);
        removed++;
      }
      return removed;
    });
  }
  /** Explicit request of the user: delete the files that do not open with the current key. */
  removeUnreadable() {
    return this.run(async () => {
      const state = await this.unlock();
      if (state.mode !== "encrypted") throw fail("chat-locked");
      let removed = 0;
      for (const name of this.files()) {
        const id = name.slice(0, -EXT.length);
        if (this.readable(id)) continue;
        fs.rmSync(path.join(this.dir, name), { force: true });
        removed++;
      }
      return removed;
    });
  }
  /** Explicit request of the user: start with a new key. The old key file is kept beside it, renamed. */
  resetKey() {
    return this.run(async () => {
      const state = await this.unlock();
      if (state.mode !== "locked") return { ...state, files: this.files().length };
      fs.renameSync(this.keyFile, path.join(this.root, `chat-key.unreadable-${Date.now()}.bin`));
      return { ...(await this.unlock()), files: this.files().length };
    });
  }
}

module.exports = { ChatVault };
