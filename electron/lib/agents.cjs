// Connecting coding agents (Claude Code, Cline) to the local engine.
//  - Claude Code: nothing is written. The variables exist only in the terminal window myLai opens.
//  - Cline: its provider file is changed only after the user saw the change and agreed; the file as
//    it was is kept beside it and can be put back.
//    Before the window opens, every settings source Claude Code reads for that folder is checked (read only):
//    any of them that sets an address, a credential, a provider, headers or a credential helper stops the start.
// Formats checked against Claude Code 2.1.358 (code.claude.com/docs/en/llm-gateway-connect, env-vars, settings,
// managed-settings, settings-reference; read again on 2026-12-26)
// and Cline CLI 3.0.77 (docs.cline.bot/cli/configuration and the file `cline auth` writes).
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { resolveCommand } = require("./which.cjs");

/** The engine has no key on this computer: agents still want a non-empty one. Not a secret. */
const LOCAL_KEY = "mylai-local";
const fail = (code) => new Error(code);

/** `http://127.0.0.1:8000/v1` and the like: only an engine on this computer. Returns { v1, root } or null. */
function localBase(base) {
  let url;
  try {
    url = new URL(String(base || ""));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname.replace(/\/+$/, "") !== "/v1") return null;
  return { v1: url.origin + "/v1", root: url.origin };
}

/** Is the engine there, which model does it serve, does it speak the Anthropic Messages API? */
async function probeEngine(base, fetchImpl = fetch) {
  const local = localBase(base);
  if (!local) return { ok: false, local: false, model: null, anthropic: false };
  let model = null;
  try {
    const res = await fetchImpl(local.v1 + "/models", { signal: AbortSignal.timeout(4000), redirect: "error" });
    if (!res.ok) return { ok: false, local: true, model: null, anthropic: false };
    const body = await res.json();
    model = (body && body.data && body.data[0] && typeof body.data[0].id === "string" && body.data[0].id) || null;
  } catch {
    return { ok: false, local: true, model: null, anthropic: false };
  }
  if (!model) return { ok: false, local: true, model: null, anthropic: false };
  let anthropic = false;
  try {
    // An estimate only: nothing is generated.
    const res = await fetchImpl(local.root + "/v1/messages/count_tokens", {
      method: "POST", signal: AbortSignal.timeout(8000), redirect: "error",
      headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", authorization: "Bearer " + LOCAL_KEY },
      body: JSON.stringify({ model, messages: [{ role: "user", content: "." }] }),
    });
    const body = res.ok ? await res.json().catch(() => null) : null;
    anthropic = Boolean(body && typeof body.input_tokens === "number");
  } catch {
    anthropic = false;
  }
  return { ok: true, local: true, model, anthropic, v1: local.v1, root: local.root };
}

// ---------------------------------------------------------------- Claude Code
/** Variables for one Claude Code process. Keep in step with src/lib/mylai/agents.ts (a test compares them). */
function claudeEnv(root, model) {
  return {
    ANTHROPIC_BASE_URL: root,
    ANTHROPIC_AUTH_TOKEN: LOCAL_KEY,
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    API_FORCE_IDLE_TIMEOUT: "0",
  };
}
/** Left out of the window's environment so no real key, header or other provider travels with the session. */
const CLAUDE_UNSET = ["ANTHROPIC_API_KEY", "ANTHROPIC_CUSTOM_HEADERS", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_MANTLE", "CLAUDE_CODE_USE_ANTHROPIC_AWS", "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD"];

// A settings file's `env` block wins over the environment of the window (documented), and so do the keys below.
// Names from the current env-vars and settings-reference pages ("Authentication and providers").
const CLAUDE_ENV_NAMES = new Set([
  "ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL",
  "ANTHROPIC_PROFILE", "ANTHROPIC_CONFIG_DIR", "ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_ORGANIZATION_ID", "ANTHROPIC_WORKSPACE_ID",
  "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN", "AWS_BEARER_TOKEN_BEDROCK", "CLAUDE_GATEWAY_KEY_EXCHANGES", "CLAUDE_CODE_GATEWAY_HINT_HEADERS",
]);
const CLAUDE_ENV_PATTERNS = [
  /^ANTHROPIC_(?:[A-Z0-9_]+_)?(?:BASE_URL|API_KEY|AUTH_TOKEN|CUSTOM_HEADERS)$/,
  /^ANTHROPIC_(?:AWS|BEDROCK|VERTEX|FOUNDRY|GOOGLE_CLOUD)_/,
  /^CLAUDE_CODE_USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_AWS|ANTHROPIC_GOOGLE_CLOUD)$/,
  /^CLAUDE_CODE_SKIP_[A-Z0-9_]*AUTH$/,
  /^(?:HTTPS?|ALL)_PROXY$/,
];
const CLAUDE_KEYS = ["apiKeyHelper", "customHeadersHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh", "forceLoginMethod", "forceLoginOrgUUID", "forceLoginGatewayUrl", "inferenceIdpOidc", "allowedProviders", "enforceAnthropicSignIn", "policyHelper"];
const blocksClaude = (name) => {
  const upper = String(name).toUpperCase();
  return CLAUDE_ENV_NAMES.has(upper) || CLAUDE_ENV_PATTERNS.some((pattern) => pattern.test(upper));
};
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The entries of one settings document that would take the session away from the local engine. Null: not a settings document. */
function claudeEntries(data) {
  if (!plain(data)) return null;
  const block = data.env === undefined || data.env === null ? {} : data.env;
  if (!plain(block)) return null;
  const found = Object.keys(block).filter((name) => block[name] !== null && block[name] !== undefined && blocksClaude(name)).map((name) => "env." + name);
  for (const key of CLAUDE_KEYS) if (data[key] !== null && data[key] !== undefined) found.push(key);
  return found;
}

/** One file: null when it does not exist, otherwise what stops the start (possibly nothing). Never written. */
function readClaudeFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
    return { source: file, problem: "unreadable", entries: [] };
  }
  let entries = null;
  try {
    entries = claudeEntries(JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch {
    entries = null;
  }
  return entries ? { source: file, problem: null, entries } : { source: file, problem: "invalid", entries: [] };
}

/** The folder itself, the root of its git repository and, for a worktree, the main checkout: Claude Code keeps the local file there. */
function projectRoots(cwd) {
  const roots = [path.resolve(cwd)];
  const add = (dir) => {
    if (dir && !roots.includes(dir)) roots.push(dir);
  };
  let dir = roots[0];
  for (let depth = 0; depth < 64; depth++) {
    const git = path.join(dir, ".git");
    let stat = null;
    try {
      stat = fs.statSync(git);
    } catch {
      stat = null;
    }
    if (stat) {
      add(dir);
      if (stat.isFile()) {
        try {
          const match = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(git, "utf8"));
          const parts = match ? path.resolve(dir, match[1].trim()).split(path.sep) : [];
          const at = parts.lastIndexOf(".git");
          if (at > 0) add(parts.slice(0, at).join(path.sep) || path.sep);
        } catch {
          /* not a worktree pointer */
        }
      }
      break;
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return roots;
}

/** Where the system keeps managed settings (documented under "Where each mechanism stores the policy"). */
function claudeSystem({ platform = process.platform, env = process.env, user = "" } = {}) {
  if (platform === "darwin") {
    const prefs = "/Library/Managed Preferences";
    return { dir: "/Library/Application Support/ClaudeCode", plists: [path.posix.join(prefs, "com.anthropic.claudecode.plist"), ...(user ? [path.posix.join(prefs, user, "com.anthropic.claudecode.plist")] : [])], registry: [] };
  }
  if (platform === "win32") {
    return { dir: path.win32.join(env.ProgramFiles || "C:\\Program Files", "ClaudeCode"), plists: [], registry: ["HKLM\\SOFTWARE\\Policies\\ClaudeCode", "HKCU\\SOFTWARE\\Policies\\ClaudeCode"], reg: path.win32.join(env.SystemRoot || env.SYSTEMROOT || "C:\\Windows", "System32", "reg.exe") };
  }
  return { dir: "/etc/claude-code", plists: [], registry: [] };
}
const runTool = (file, args) => {
  const done = spawnSync(file, args, { shell: false, encoding: "utf8", timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  return { failed: Boolean(done.error), status: done.status, stdout: String(done.stdout || "") };
};
const parsed = (source, text) => {
  let entries = null;
  try {
    entries = claudeEntries(JSON.parse(text));
  } catch {
    entries = null;
  }
  return entries ? { source, problem: null, entries } : { source, problem: "invalid", entries: [] };
};

/**
 * Everything Claude Code would read when started in `cwd` (or, without `cwd`, everywhere): the user's file,
 * the project's two files, the system's managed files and, on macOS and Windows, the managed preferences.
 * Returns only the sources that stop the start: `{ source, problem: null | "unreadable" | "invalid", entries }`.
 */
function claudeConflicts({ cwd = null, env = process.env, platform = process.platform, home = os.homedir(), system, run = runTool } = {}) {
  const sys = system || claudeSystem({ platform, env, user: (() => { try { return os.userInfo().username; } catch { return ""; } })() });
  const files = [path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json")];
  if (cwd) for (const root of projectRoots(cwd)) files.push(path.join(root, ".claude", "settings.json"), path.join(root, ".claude", "settings.local.json"));
  files.push(path.join(sys.dir, "managed-settings.json"));
  const found = [];
  const dropIn = path.join(sys.dir, "managed-settings.d");
  try {
    for (const name of fs.readdirSync(dropIn).sort()) if (!name.startsWith(".") && name.endsWith(".json")) files.push(path.join(dropIn, name));
  } catch (error) {
    if (!error || (error.code !== "ENOENT" && error.code !== "ENOTDIR")) found.push({ source: dropIn, problem: "unreadable", entries: [] });
  }
  for (const file of [...new Set(files)]) {
    const result = readClaudeFile(file);
    if (result && (result.problem || result.entries.length)) found.push(result);
  }
  for (const plist of sys.plists || []) {
    if (!fs.existsSync(plist)) continue;
    const out = run("/usr/bin/plutil", ["-convert", "json", "-o", "-", plist]);
    const result = out.failed || out.status !== 0 ? { source: plist, problem: "unreadable", entries: [] } : parsed(plist, out.stdout);
    if (result.problem || result.entries.length) found.push(result);
  }
  for (const key of sys.registry || []) {
    const source = key + " (Settings)";
    const out = run(sys.reg, ["query", key, "/v", "Settings"]);
    if (out.failed) {
      found.push({ source, problem: "unreadable", entries: [] });
      continue;
    }
    if (out.status !== 0) continue; // the value is not there
    const match = /^\s*Settings\s+REG_(?:EXPAND_)?SZ\s+(.*)$/m.exec(out.stdout);
    const result = match ? parsed(source, match[1].trim()) : { source, problem: "invalid", entries: [] };
    if (result.problem || result.entries.length) found.push(result);
  }
  return found;
}

/** The reason not to start, as an error code the interface explains, or null. Names the file and the entry. */
function claudeBlock(conflicts) {
  const broken = conflicts.filter((item) => item.problem);
  if (broken.length) return "agent-settings-unreadable: " + broken.map((item) => item.source).join("; ");
  const setting = conflicts.filter((item) => item.entries.length);
  return setting.length ? "agent-overridden: " + setting.map((item) => `${item.source} (${item.entries.join(", ")})`).join("; ") : null;
}

/** Without a folder: is Claude Code there, and do the user's or the system's settings already stop a connection? */
function claudeStatus({ env = process.env, platform = process.platform, home = os.homedir(), system, run } = {}) {
  const file = resolveCommand("claude", { env, platform });
  return { installed: Boolean(file), path: file, block: claudeBlock(claudeConflicts({ env, platform, home, system, run })) };
}

// ---------------------------------------------------------------- Cline
function clineFile({ env = process.env, home = os.homedir() } = {}) {
  const data = env.CLINE_DATA_DIR || path.join(env.CLINE_DIR || path.join(home, ".cline"), "data");
  return path.join(data, "settings", "providers.json");
}
const backupFile = (file) => file + ".mylai-backup";
const PROVIDER = "openai-compatible";

function readProviders(file) {
  if (!fs.existsSync(file)) return { exists: false, data: null, supported: true };
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const supported = Boolean(data) && typeof data === "object" && !Array.isArray(data) && data.version === 1 && (data.providers === undefined || (typeof data.providers === "object" && data.providers !== null && !Array.isArray(data.providers)));
    return { exists: true, data, supported };
  } catch {
    return { exists: true, data: null, supported: false };
  }
}
const describe = (data) => {
  const entry = data && data.providers && data.providers[PROVIDER];
  const settings = entry && entry.settings ? entry.settings : null;
  return {
    lastUsedProvider: data && typeof data.lastUsedProvider === "string" ? data.lastUsedProvider : null,
    baseUrl: settings && typeof settings.baseUrl === "string" ? settings.baseUrl : null,
    model: settings && typeof settings.model === "string" ? settings.model : null,
    hasKey: Boolean(settings && settings.apiKey),
  };
};

function clineStatus({ base, env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const file = clineFile({ env, home });
  const current = readProviders(file);
  const now = describe(current.data);
  const local = localBase(base);
  return {
    installed: Boolean(resolveCommand("cline", { env, platform })),
    file, exists: current.exists, supported: current.supported,
    connected: Boolean(current.supported && local && now.lastUsedProvider === PROVIDER && now.baseUrl === local.v1),
    model: now.model, backup: fs.existsSync(backupFile(file)),
  };
}

const clineCommand = (options = {}) => resolveCommand("cline", { env: options.env || process.env, platform: options.platform || process.platform }) || "cline";

/** What would change, without changing it. `text` is the exact new content of the file. */
function clinePlan({ file, v1, model, now = new Date() }) {
  const current = readProviders(file);
  if (!current.supported) throw fail("cline-unknown-format");
  const data = current.data ? JSON.parse(JSON.stringify(current.data)) : { version: 1, modes: {}, providers: {} };
  const before = describe(current.data);
  data.providers = data.providers || {};
  const entry = data.providers[PROVIDER] && typeof data.providers[PROVIDER] === "object" ? data.providers[PROVIDER] : {};
  data.providers[PROVIDER] = { ...entry, settings: { ...(entry.settings || {}), provider: PROVIDER, apiKey: LOCAL_KEY, model, baseUrl: v1 }, updatedAt: now.toISOString(), tokenSource: "manual" };
  data.lastUsedProvider = PROVIDER;
  return { file, exists: current.exists, before, after: { lastUsedProvider: PROVIDER, baseUrl: v1, model }, replacesKey: before.hasKey, text: JSON.stringify(data, null, 2) + "\n" };
}

function writePrivate(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".mylai-tmp";
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Apply a plan the user approved. The first copy of the original file is kept: connecting twice does not lose it. */
function clineApply(plan) {
  const backup = backupFile(plan.file);
  const marker = backup + ".json";
  if (!fs.existsSync(marker)) {
    if (plan.exists) writePrivate(backup, fs.readFileSync(plan.file));
    writePrivate(marker, JSON.stringify({ existed: plan.exists, savedAt: new Date().toISOString() }));
  }
  writePrivate(plan.file, plan.text);
  return { backup: plan.exists ? backup : null };
}

function clineRestoreInfo(file) {
  const marker = backupFile(file) + ".json";
  if (!fs.existsSync(marker)) return null;
  try {
    const info = JSON.parse(fs.readFileSync(marker, "utf8"));
    return { existed: Boolean(info.existed), savedAt: typeof info.savedAt === "string" ? info.savedAt : null };
  } catch {
    return null;
  }
}
/** Put the file back as it was before myLai touched it (or remove it, if there was none). */
function clineRestore(file) {
  const info = clineRestoreInfo(file);
  if (!info) throw fail("cline-no-backup");
  const backup = backupFile(file);
  if (info.existed) {
    if (!fs.existsSync(backup)) throw fail("cline-no-backup");
    writePrivate(file, fs.readFileSync(backup));
    fs.rmSync(backup, { force: true });
  } else fs.rmSync(file, { force: true });
  fs.rmSync(backup + ".json", { force: true });
  return true;
}

// ---------------------------------------------------------------- a terminal window
const LINUX_TERMINALS = [["x-terminal-emulator", ["-e"]], ["gnome-terminal", ["--"]], ["konsole", ["-e"]], ["xfce4-terminal", ["-x"]], ["kitty", []], ["alacritty", ["-e"]], ["xterm", ["-e"]]];
const shQuote = (value) => "'" + String(value).replace(/'/g, "'\\''") + "'";

function findTerminal({ env = process.env, platform = process.platform } = {}) {
  if (platform !== "linux") return { name: platform === "darwin" ? "Terminal" : "cmd.exe", file: null, flags: [] };
  for (const [name, flags] of LINUX_TERMINALS) {
    const file = resolveCommand(name, { env, platform });
    if (file) return { name, file, flags };
  }
  return null;
}

/**
 * How to open a terminal window running `program` in `cwd` with `vars` set for that window only.
 * Pure: returns what to run (and, on macOS, the script to write first).
 */
function terminalPlan({ program, vars, unset = [], cwd, platform = process.platform, env = process.env, scriptDir }) {
  const inherited = { ...env };
  for (const name of unset) delete inherited[name];
  if (platform === "win32") {
    // A detached console program gets a window of its own; cmd finds `program` on PATH (also when it is a .cmd file).
    return { file: env.ComSpec || "cmd.exe", args: ["/d", "/k", program], options: { cwd, env: { ...inherited, ...vars }, detached: true, stdio: "ignore", shell: false, windowsHide: false } };
  }
  if (platform === "darwin") {
    const script = path.join(scriptDir, "mylai-agent.command");
    const lines = ["#!/bin/sh", "cd " + shQuote(cwd) + " || exit 1", ...unset.map((name) => "unset " + name), ...Object.entries(vars).map(([name, value]) => "export " + name + "=" + shQuote(value)), "exec " + shQuote(program), ""];
    return { file: "/usr/bin/open", args: ["-a", "Terminal", script], options: { cwd, env: inherited, detached: true, stdio: "ignore", shell: false }, script: { file: script, content: lines.join("\n") } };
  }
  const terminal = findTerminal({ env, platform });
  if (!terminal) throw fail("no-terminal");
  // `env` sets the variables and the folder for the program itself: it does not depend on what the terminal passes on.
  const command = ["/usr/bin/env", "-C", cwd, ...unset.flatMap((name) => ["-u", name]), ...Object.entries(vars).map(([name, value]) => name + "=" + value), program];
  return { file: terminal.file, args: [...terminal.flags, ...command], options: { cwd, env: inherited, detached: true, stdio: "ignore", shell: false } };
}

function openTerminal(plan, spawnImpl = spawn) {
  if (plan.script) {
    fs.mkdirSync(path.dirname(plan.script.file), { recursive: true });
    fs.writeFileSync(plan.script.file, plan.script.content, { mode: 0o700 });
    fs.chmodSync(plan.script.file, 0o700);
  }
  return new Promise((resolve, reject) => {
    const child = spawnImpl(plan.file, plan.args, plan.options);
    child.once("error", () => reject(fail("no-terminal")));
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}

module.exports = { LOCAL_KEY, localBase, probeEngine, claudeEnv, claudeStatus, claudeConflicts, claudeBlock, claudeSystem, CLAUDE_UNSET, clineFile, clineCommand, clineStatus, clinePlan, clineApply, clineRestore, clineRestoreInfo, findTerminal, terminalPlan, openTerminal };
