// Connecting coding agents (Claude Code, Cline) to the local engine.
//  - Claude Code: nothing is written. The variables exist only in the terminal window myLai opens.
//  - Cline: its provider file is changed only after the user saw the change and agreed; the file as
//    it was is kept beside it and can be put back.
// Formats checked against Claude Code 2.1.358 (code.claude.com/docs/en/llm-gateway-connect, env-vars)
// and Cline CLI 3.0.77 (docs.cline.bot/cli/configuration and the file `cline auth` writes).
const { spawn } = require("node:child_process");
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
/** Left out of the window's environment so no real Anthropic key travels with the session. */
const CLAUDE_UNSET = ["ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];
/** Claude Code's own settings file wins over the environment (documented): these keys there would undo the connection. */
const CLAUDE_OVERRIDING = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];

function claudeStatus({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const file = resolveCommand("claude", { env, platform });
  let overrides = [];
  try {
    // Read only. myLai never writes this file.
    const settings = JSON.parse(fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json"), "utf8"));
    const block = settings && typeof settings.env === "object" && settings.env ? settings.env : {};
    overrides = CLAUDE_OVERRIDING.filter((name) => block[name] !== undefined);
    if (settings && settings.apiKeyHelper) overrides.push("apiKeyHelper");
  } catch {
    overrides = [];
  }
  return { installed: Boolean(file), path: file, overrides };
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

module.exports = { LOCAL_KEY, localBase, probeEngine, claudeEnv, claudeStatus, CLAUDE_UNSET, clineFile, clineCommand, clineStatus, clinePlan, clineApply, clineRestore, clineRestoreInfo, findTerminal, terminalPlan, openTerminal };
