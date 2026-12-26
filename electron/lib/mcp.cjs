// MCP servers the user adds (none is shipped). Everything that can run a program lives here, in
// the main process, behind a confirmation the interface cannot answer:
//  - a server starts only after `confirm` showed the exact program and arguments and the user agreed;
//  - programs are started directly (shell: false): no command line is ever interpreted by a shell;
//  - every tool call is confirmed again, with its arguments in full; nothing a model, a tool result
//    or an attached document says can stand in for that click;
//  - values of environment variables are secrets: encrypted by the vault, never sent to the interface;
//  - every process is stopped when the app quits.
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { resolveCommand } = require("./which.cjs");

const LIMITS = {
  servers: 20, name: 60, command: 1024, args: 64, arg: 4096, env: 32, envValue: 8192,
  tools: 100, toolName: 128, description: 2000, schemaBytes: 20000,
  line: 4 * 1024 * 1024,
  // A confirmation shows everything or the action is refused: nothing is cut to fit the window.
  shownChars: 2000, shownLines: 40, resultChars: 100000, initMs: 30000, callMs: 120000,
};
const PROTOCOL = "2025-06-18";
// What a started server inherits: enough to find programs and a home folder, nothing else of myLai's own environment.
const INHERIT = ["PATH", "Path", "PATHEXT", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "TEMP", "TMP", "USERPROFILE", "USERNAME", "APPDATA", "LOCALAPPDATA", "HOMEDRIVE", "HOMEPATH", "SYSTEMROOT", "SystemRoot", "SYSTEMDRIVE", "PROGRAMFILES", "ProgramFiles", "ComSpec", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME"];
const fail = (code) => new Error(code);
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Variables that change which program, library, start-up script or package really runs. The confirmation shows
// names only, never values, so these are refused outright: at saving and again at starting (a file edited by hand).
// Compared without regard to case: Windows treats `Path` and `PATH` as one variable.
const ENV_REFUSED = new Set([
  // where programs are found, and whose configuration they read
  "PATH", "PATHEXT", "COMSPEC", "SYSTEMROOT", "WINDIR", "PSMODULEPATH", "__COMPAT_LAYER", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_CONFIG_DIRS",
  // shells
  "BASH_ENV", "ENV", "ZDOTDIR", "SHELL", "SHELLOPTS", "BASHOPTS", "PS4", "PROMPT_COMMAND", "IFS", "CDPATH", "GLOBIGNORE",
  // the C library and OpenSSL
  "GCONV_PATH", "LOCPATH", "NLSPATH", "GLIBC_TUNABLES", "OPENSSL_CONF", "OPENSSL_MODULES", "OPENSSL_ENGINES",
  // Node.js and its package managers
  "NODE_OPTIONS", "NODE_PATH", "NODE_REPL_EXTERNAL_MODULE", "ELECTRON_RUN_AS_NODE", "NPM_EXECPATH", "NPM_NODE_EXECPATH", "PNPM_HOME",
  // Python
  "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONUSERBASE", "PYTHONEXECUTABLE", "PYTHONBREAKPOINT", "PYTHONWARNINGS", "PYTHONINSPECT", "PYTHONPLATLIBDIR", "VIRTUAL_ENV",
  // Perl, Ruby, Lua, PHP
  "PERL5LIB", "PERLLIB", "PERL5OPT", "PERL5DB", "RUBYLIB", "RUBYOPT", "GEM_PATH", "GEM_HOME", "BUNDLE_GEMFILE", "LUA_PATH", "LUA_CPATH", "LUA_INIT", "PHPRC", "PHP_INI_SCAN_DIR",
  // Java and .NET
  "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS", "JAVA_OPTIONS", "JAVA_HOME", "CLASSPATH", "DOTNET_STARTUP_HOOKS", "DOTNET_ROOT", "DOTNET_ADDITIONAL_DEPS",
  "CORECLR_ENABLE_PROFILING", "CORECLR_PROFILER", "CORECLR_PROFILER_PATH", "COR_ENABLE_PROFILING", "COR_PROFILER", "COR_PROFILER_PATH",
  // programs that other programs start on request
  "GIT_SSH", "GIT_SSH_COMMAND", "GIT_EXEC_PATH", "GIT_ASKPASS", "SSH_ASKPASS", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_TEMPLATE_DIR", "GIT_EXTERNAL_DIFF", "GIT_PAGER", "PAGER", "EDITOR", "VISUAL", "BROWSER",
]);
const ENV_REFUSED_PREFIX = ["LD_", "DYLD_", "NPM_CONFIG_", "YARN_", "COREPACK_", "BUN_", "DENO_", "PIP_", "PIPX_", "UV_", "GIT_CONFIG_"];
const refusedEnv = (name) => {
  const upper = String(name).toUpperCase();
  return ENV_REFUSED.has(upper) || ENV_REFUSED_PREFIX.some((prefix) => upper.startsWith(prefix));
};
/** Throws `mcp-env-not-allowed: NAME, NAME` when a definition names a variable that changes what is executed. */
function assertEnvAllowed(names) {
  const refused = (Array.isArray(names) ? names : []).filter(refusedEnv);
  if (refused.length) throw fail("mcp-env-not-allowed: " + refused.join(", "));
}

const clean = (value, max) => (typeof value === "string" && value.length <= max && !/[\0\r\n]/.test(value) ? value : null);

/** Checks what the interface sent. Returns the definition and, apart, the secret values. */
function validateDefinition(input) {
  const src = input && typeof input === "object" ? input : {};
  const name = clean(src.name, LIMITS.name);
  if (!name || !name.trim()) throw fail("mcp-invalid-name");
  const command = clean(src.command, LIMITS.command);
  if (!command || !command.trim()) throw fail("mcp-invalid-command");
  const rawArgs = src.args === undefined ? [] : src.args;
  if (!Array.isArray(rawArgs) || rawArgs.length > LIMITS.args) throw fail("mcp-invalid-args");
  const args = rawArgs.map((arg) => {
    if (typeof arg !== "string" || arg.length > LIMITS.arg || arg.includes("\0")) throw fail("mcp-invalid-args");
    return arg;
  });
  const cwd = src.cwd === undefined || src.cwd === null || src.cwd === "" ? null : clean(src.cwd, 2048);
  if (src.cwd && !cwd) throw fail("mcp-invalid-cwd");
  if (cwd && !path.isAbsolute(cwd)) throw fail("mcp-invalid-cwd");
  const rawEnv = src.env === undefined ? [] : src.env;
  if (!Array.isArray(rawEnv) || rawEnv.length > LIMITS.env) throw fail("mcp-invalid-env");
  const envNames = [];
  const values = {};
  for (const item of rawEnv) {
    const key = item && typeof item === "object" ? item.name : null;
    if (typeof key !== "string" || !ENV_NAME.test(key) || envNames.includes(key)) throw fail("mcp-invalid-env");
    envNames.push(key);
    if (item.value !== undefined && item.value !== null) {
      if (typeof item.value !== "string" || item.value.length > LIMITS.envValue || item.value.includes("\0")) throw fail("mcp-invalid-env");
      values[key] = item.value;
    }
  }
  assertEnvAllowed(envNames);
  return { definition: { name: name.trim(), command: command.trim(), args, cwd, envNames }, values };
}

/** The program that will really run, as an absolute path. Batch files are refused: they need a shell.
 *  The one exception is npm's own `npx`/`npm` on Windows, run as `node npx-cli.js` with the same arguments. */
function resolveLaunch(definition, { env = process.env, platform = process.platform } = {}) {
  const file = resolveCommand(definition.command, { env, platform, cwd: definition.cwd || undefined });
  if (!file) throw fail("mcp-command-not-found");
  if (platform === "win32" && /\.(cmd|bat)$/i.test(file)) {
    const p = path;
    const tool = p.basename(file).replace(/\.(cmd|bat)$/i, "").toLowerCase();
    const node = p.join(p.dirname(file), "node.exe");
    const cli = p.join(p.dirname(file), "node_modules", "npm", "bin", tool + "-cli.js");
    if ((tool === "npx" || tool === "npm") && fs.existsSync(node) && fs.existsSync(cli)) return { file: node, args: [cli, ...definition.args] };
    throw fail("mcp-needs-shell");
  }
  return { file, args: [...definition.args] };
}

function childEnv(base, secrets) {
  const env = {};
  for (const key of INHERIT) if (typeof base[key] === "string") env[key] = base[key];
  return { ...env, ...secrets };
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  try {
    child.stdin?.end();
  } catch {
    /* already closed */
  }
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, shell: false });
    killer.on("error", () => child.kill());
    return;
  }
  const signal = (name) => {
    try {
      process.kill(-child.pid, name);
    } catch {
      try {
        child.kill(name);
      } catch {
        /* gone */
      }
    }
  };
  signal("SIGTERM");
  const timer = setTimeout(() => signal("SIGKILL"), 2000);
  timer.unref?.();
  child.once("exit", () => clearTimeout(timer));
}

/** One running server: JSON-RPC over the process's standard input and output, one message per line. */
class McpProcess {
  constructor(child) {
    this.child = child;
    this.next = 1;
    this.pending = new Map();
    this.buffer = "";
    this.stderr = [];
    this.closed = false;
    this.exit = new Promise((resolve) => {
      const done = (reason) => {
        if (this.closed) return;
        this.closed = true;
        for (const { reject, timer } of this.pending.values()) {
          clearTimeout(timer);
          reject(fail("mcp-stopped"));
        }
        this.pending.clear();
        resolve(reason);
      };
      child.once("error", (error) => done(String(error && error.code ? error.code : error)));
      child.once("exit", (code, signal) => done(signal || "exit " + code));
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.read(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      this.stderr.push(...String(chunk).split(/\r?\n/).filter(Boolean).map((line) => line.slice(0, 400)));
      if (this.stderr.length > 40) this.stderr.splice(0, this.stderr.length - 40);
    });
    child.stdin.on("error", () => {});
  }
  read(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > LIMITS.line) {
      this.buffer = "";
      return killTree(this.child);
    }
    let at;
    while ((at = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, at).trim();
      this.buffer = this.buffer.slice(at + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue; // not protocol output
      }
      if (!message || typeof message !== "object") continue;
      if (message.method && message.id !== undefined) {
        // The server asks the client something: myLai offers nothing but a ping.
        this.write(message.method === "ping" ? { jsonrpc: "2.0", id: message.id, result: {} } : { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
      } else if (message.id !== undefined && this.pending.has(message.id)) {
        const { resolve, reject, timer } = this.pending.get(message.id);
        this.pending.delete(message.id);
        clearTimeout(timer);
        if (message.error) reject(fail("mcp-error: " + String(message.error.message || message.error.code || "error").slice(0, 300)));
        else resolve(message.result);
      }
    }
  }
  write(message) {
    if (this.closed) return;
    try {
      this.child.stdin.write(JSON.stringify(message) + "\n");
    } catch {
      /* the exit handler reports it */
    }
  }
  request(method, params, timeoutMs) {
    if (this.closed) return Promise.reject(fail("mcp-stopped"));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "timeout" } });
        reject(fail("mcp-timeout"));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    });
  }
  notify(method, params) {
    this.write({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }
}

const fitsDialog = (text) => text.length <= LIMITS.shownChars && text.split("\n").length <= LIMITS.shownLines;

const safeTool = (tool) => {
  if (!tool || typeof tool !== "object" || typeof tool.name !== "string" || !tool.name || tool.name.length > LIMITS.toolName) return null;
  let inputSchema = tool.inputSchema && typeof tool.inputSchema === "object" && !Array.isArray(tool.inputSchema) ? tool.inputSchema : { type: "object", properties: {} };
  if (JSON.stringify(inputSchema).length > LIMITS.schemaBytes) inputSchema = { type: "object", properties: {} };
  return { name: tool.name, description: typeof tool.description === "string" ? tool.description.slice(0, LIMITS.description) : "", inputSchema };
};

/** The text of a tool result. Anything that is not text is named, not passed on. */
function resultText(result) {
  const parts = [];
  for (const block of Array.isArray(result && result.content) ? result.content : []) {
    if (block && block.type === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block && typeof block.type === "string") parts.push(`[${block.type.slice(0, 40)} content not shown]`);
  }
  if (!parts.length && result && result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent, null, 2));
  const full = parts.join("\n");
  return { ok: !(result && result.isError), text: full.slice(0, LIMITS.resultChars), total: full.length, truncated: full.length > LIMITS.resultChars };
}

class McpManager {
  /**
   * @param confirm async (request, signal) => boolean. The only way a process starts or a tool runs.
   * @param vault   a TokenVault holding one JSON string: { serverId: { NAME: value } }.
   */
  constructor({ dir, vault, confirm, onEvent = () => {}, env = process.env, platform = process.platform, spawnImpl = spawn }) {
    this.file = path.join(dir, "mcp-servers.json");
    this.vault = vault;
    this.confirm = confirm;
    this.onEvent = onEvent;
    this.env = env;
    this.platform = platform;
    this.spawn = spawnImpl;
    this.running = new Map();
    this.starting = new Set();
    this.children = new Set();
    this.queue = Promise.resolve();
    this.abort = new AbortController();
    try {
      const data = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.servers = Array.isArray(data.servers) ? data.servers.filter((s) => s && typeof s.id === "string").slice(0, LIMITS.servers) : [];
    } catch {
      this.servers = [];
    }
  }
  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, servers: this.servers }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  async secrets() {
    try {
      const data = JSON.parse((await this.vault.read()) || "{}");
      return data && typeof data === "object" ? data : {};
    } catch {
      return {};
    }
  }
  async writeSecrets(all) {
    const used = Object.fromEntries(Object.entries(all).filter(([, values]) => Object.keys(values).length));
    if (Object.keys(used).length) await this.vault.set(JSON.stringify(used));
    else await this.vault.clear();
  }
  find(id) {
    const server = this.servers.find((s) => s.id === id);
    if (!server) throw fail("mcp-unknown-server");
    return server;
  }
  view(server, stored = {}) {
    const run = this.running.get(server.id);
    return {
      id: server.id, name: server.name, command: server.command, args: server.args, cwd: server.cwd,
      // Names only, and whether a value is stored: values never leave the main process.
      env: server.envNames.map((name) => ({ name, set: typeof stored[name] === "string" })),
      running: Boolean(run), starting: this.starting.has(server.id),
      tools: run ? run.tools : [], serverInfo: run ? run.info : null,
    };
  }
  async list() {
    const all = await this.secrets();
    const status = await this.vault.status();
    return { servers: this.servers.map((s) => this.view(s, all[s.id])), encryption: Boolean(status.encryption) };
  }
  /** Add or change a server. Saving never starts anything; a changed server is stopped. */
  async save(input) {
    const { definition, values } = validateDefinition(input);
    const id = input && typeof input.id === "string" ? input.id : null;
    const all = await this.secrets();
    let server;
    if (id) {
      server = this.find(id);
      this.stopNow(id);
      const before = all[id] || {};
      all[id] = Object.fromEntries(definition.envNames.map((name) => [name, values[name] !== undefined ? values[name] : before[name]]).filter(([, value]) => typeof value === "string"));
      Object.assign(server, definition);
    } else {
      if (this.servers.length >= LIMITS.servers) throw fail("mcp-too-many");
      server = { id: crypto.randomUUID(), ...definition };
      this.servers.push(server);
      all[server.id] = values;
    }
    this.persist();
    await this.writeSecrets(all);
    this.onEvent({ scope: "mcp" });
    return this.view(server, all[server.id]);
  }
  async remove(id) {
    this.find(id);
    this.stopNow(id);
    this.servers = this.servers.filter((s) => s.id !== id);
    this.persist();
    const all = await this.secrets();
    delete all[id];
    await this.writeSecrets(all);
    this.onEvent({ scope: "mcp" });
    return true;
  }
  /** One confirmation at a time, in the order they were asked. */
  ask(request) {
    const signal = this.abort.signal;
    const run = this.queue.then(async () => {
      if (signal.aborted) return false;
      try {
        return (await this.confirm(request, signal)) === true;
      } catch {
        return false;
      }
    });
    this.queue = run.catch(() => false);
    return run;
  }
  /** Closes the confirmations still waiting (the user pressed Stop in the chat): they count as refused. */
  cancelPending() {
    this.abort.abort();
    this.abort = new AbortController();
  }
  async start(id) {
    const server = this.find(id);
    if (this.running.has(id) || this.starting.has(id)) return this.view(server, (await this.secrets())[id]);
    // A definition saved by an older version, or changed in the file by hand, is checked again: nothing is asked, nothing starts.
    if (!Array.isArray(server.envNames) || server.envNames.some((name) => typeof name !== "string" || !ENV_NAME.test(name))) throw fail("mcp-invalid-env");
    assertEnvAllowed(server.envNames);
    // What is shown is exactly what is started: resolved once, before the question.
    const launch = resolveLaunch(server, { env: this.env, platform: this.platform });
    const cwd = server.cwd;
    if (cwd && !fs.existsSync(cwd)) throw fail("mcp-invalid-cwd");
    const envNames = [...server.envNames];
    if (!fitsDialog([launch.file, ...launch.args, cwd || "", ...envNames].join("\n"))) throw fail("mcp-too-long-to-show");
    this.starting.add(id);
    try {
      const allowed = await this.ask({ kind: "start", name: server.name, file: launch.file, args: launch.args, cwd, envNames });
      if (!allowed) throw fail("mcp-denied");
      if (!this.servers.includes(server)) throw fail("mcp-unknown-server");
      const stored = (await this.secrets())[id] || {};
      const secrets = Object.fromEntries(envNames.filter((name) => typeof stored[name] === "string").map((name) => [name, stored[name]]));
      const child = this.spawn(launch.file, launch.args, { shell: false, cwd: cwd || undefined, env: childEnv(this.env, secrets), stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: this.platform !== "win32" });
      const proc = new McpProcess(child);
      this.children.add(child);
      proc.exit.then(() => this.children.delete(child));
      const entry = { proc, child, tools: [], info: null };
      try {
        const init = await Promise.race([
          proc.request("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "myLai", version: "1" } }, LIMITS.initMs),
          proc.exit.then((reason) => { throw fail("mcp-start-failed: " + (proc.stderr.slice(-3).join(" ") || reason)); }),
        ]);
        entry.info = { name: String((init && init.serverInfo && init.serverInfo.name) || "").slice(0, 80), version: String((init && init.serverInfo && init.serverInfo.version) || "").slice(0, 40) };
        proc.notify("notifications/initialized");
        if (init && init.capabilities && init.capabilities.tools) {
          let cursor;
          do {
            const page = await proc.request("tools/list", cursor ? { cursor } : {}, LIMITS.initMs);
            for (const tool of Array.isArray(page && page.tools) ? page.tools : []) {
              const safe = safeTool(tool);
              if (safe && entry.tools.length < LIMITS.tools && !entry.tools.some((t) => t.name === safe.name)) entry.tools.push(safe);
            }
            cursor = page && typeof page.nextCursor === "string" && entry.tools.length < LIMITS.tools ? page.nextCursor : undefined;
          } while (cursor);
        }
      } catch (error) {
        killTree(child);
        throw error;
      }
      this.running.set(id, entry);
      proc.exit.then(() => {
        if (this.running.get(id) === entry) {
          this.running.delete(id);
          this.onEvent({ scope: "mcp", id, stopped: true });
        }
      });
    } finally {
      this.starting.delete(id);
    }
    this.onEvent({ scope: "mcp", id });
    return this.view(server, (await this.secrets())[id]);
  }
  stopNow(id) {
    const entry = this.running.get(id);
    if (!entry) return false;
    this.running.delete(id);
    killTree(entry.child);
    return true;
  }
  stop(id) {
    this.find(id);
    const stopped = this.stopNow(id);
    this.onEvent({ scope: "mcp", id, stopped: true });
    return stopped;
  }
  /** Run one tool. Asked every time: there is no "always allow", and no caller can skip the question. */
  async call(id, toolName, args) {
    const server = this.find(id);
    const entry = this.running.get(id);
    if (!entry) throw fail("mcp-not-running");
    const tool = entry.tools.find((t) => t.name === toolName);
    if (!tool) throw fail("mcp-unknown-tool");
    if (!args || typeof args !== "object" || Array.isArray(args)) throw fail("mcp-invalid-arguments");
    let text;
    try {
      text = JSON.stringify(args, null, 2);
    } catch {
      throw fail("mcp-invalid-arguments");
    }
    if (!fitsDialog(text)) throw fail("mcp-arguments-too-large");
    const allowed = await this.ask({ kind: "call", server: server.name, tool: tool.name, description: tool.description, args: text });
    if (!allowed) throw fail("mcp-denied");
    if (this.running.get(id) !== entry) throw fail("mcp-not-running");
    // Exactly the arguments that were shown.
    const result = await entry.proc.request("tools/call", { name: tool.name, arguments: JSON.parse(text) }, LIMITS.callMs);
    return resultText(result);
  }
  /** App is quitting: no process outlives it. */
  dispose() {
    this.cancelPending();
    this.running.clear();
    for (const child of this.children) killTree(child);
  }
}

module.exports = { McpManager, validateDefinition, refusedEnv, resolveLaunch, resultText, childEnv, LIMITS };
