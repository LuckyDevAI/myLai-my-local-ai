import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mcpErrorText } from "@/lib/mylai/mcp-tools";

const require = createRequire(import.meta.url);
type Request = { kind: "start"; name: string; file: string; args: string[]; cwd: string | null; envNames: string[] } | { kind: "call"; server: string; tool: string; description: string; args: string };
type Spawn = (file: string, args: string[], options: Record<string, unknown>) => unknown;
interface View { id: string; name: string; running: boolean; tools: { name: string }[]; env: { name: string; set: boolean }[] }
interface Manager {
  list(): Promise<{ servers: View[]; encryption: boolean }>;
  save(d: unknown): Promise<View>; remove(id: string): Promise<boolean>; start(id: string): Promise<View>; stop(id: string): boolean;
  call(id: string, tool: string, args: unknown): Promise<{ ok: boolean; text: string; total: number; truncated: boolean }>;
  cancelPending(): void; dispose(): void;
}
const mcp = require("../../electron/lib/mcp.cjs") as {
  McpManager: new (o: { dir: string; vault: unknown; confirm: (r: Request, s: AbortSignal) => Promise<boolean>; env?: Record<string, string>; platform?: string; spawnImpl?: Spawn; onEvent?: (e: unknown) => void }) => Manager;
  validateDefinition(input: unknown): { definition: { name: string; command: string; args: string[] }; values: Record<string, string> };
  refusedEnv(name: string): boolean;
  resolveLaunch(d: { command: string; args: string[]; cwd?: string | null }, o: { env: Record<string, string>; platform: string }): { file: string; args: string[] };
  LIMITS: { shownChars: number };
};
const { TokenVault } = require("../../electron/lib/store.cjs") as { TokenVault: new (dir: string, safeStorage: object, name?: string) => { file: string } };
const { spawn } = require("node:child_process") as { spawn: Spawn };

const SERVER = resolve(__dirname, "fixtures/fake-mcp-server.cjs");
const NODE = process.execPath;
const keychain = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text: string) => Buffer.from([...Buffer.from(text)].map((b) => b ^ 0x5a)),
  decryptStringAsync: async (data: Buffer) => ({ result: Buffer.from([...data].map((b) => b ^ 0x5a)).toString(), shouldReEncrypt: false }),
};
const code = (run: Promise<unknown>) => run.then(() => "ok", (error: unknown) => (error instanceof Error ? error.message : String(error)));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check: () => boolean) => { for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50)); return check(); };

const managers: Manager[] = [];
afterEach(() => { for (const m of managers.splice(0)) m.dispose(); });

function setup(answer: (request: Request, signal: AbortSignal) => boolean | Promise<boolean> = () => true, extra: { env?: Record<string, string>; safeStorage?: object } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mylai-mcp-"));
  const log = join(dir, "server.log");
  const asked: Request[] = [];
  const spawned: { file: string; args: string[]; options: Record<string, unknown> }[] = [];
  const vault = new TokenVault(dir, extra.safeStorage ?? keychain, "mcp-secrets.bin");
  const manager = new mcp.McpManager({
    dir, vault, env: { PATH: process.env["PATH"] ?? "", HOME: dir, ...extra.env },
    confirm: async (request, signal) => { asked.push(request); return answer(request, signal); },
    spawnImpl: (file, args, options) => { spawned.push({ file, args, options }); return spawn(file, args, options); },
  });
  managers.push(manager);
  const requests = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
  const add = (more: Record<string, unknown> = {}) => manager.save({ name: "Prova", command: NODE, args: [SERVER, log], env: [], ...more });
  return { dir, log, asked, spawned, vault, manager, requests, add };
}

describe("MCP servers: starting a program", () => {
  it("refuses definitions that are not a plain program with plain arguments", () => {
    const base = { name: "x", command: "node", args: [], env: [] };
    const bad = (patch: Record<string, unknown>) => { try { mcp.validateDefinition({ ...base, ...patch }); return "ok"; } catch (error) { return (error as Error).message; } };
    expect(bad({})).toBe("ok");
    expect(bad({ name: " " })).toBe("mcp-invalid-name");
    expect(bad({ command: "" })).toBe("mcp-invalid-command");
    expect(bad({ command: "node\nrm -rf ~" })).toBe("mcp-invalid-command");
    expect(bad({ args: "--flag" })).toBe("mcp-invalid-args");
    expect(bad({ args: [1] })).toBe("mcp-invalid-args");
    expect(bad({ args: Array.from({ length: 65 }, () => "a") })).toBe("mcp-invalid-args");
    expect(bad({ cwd: "relative/folder" })).toBe("mcp-invalid-cwd");
    expect(bad({ env: [{ name: "BAD NAME", value: "1" }] })).toBe("mcp-invalid-env");
    expect(bad({ env: [{ name: "A", value: "1" }, { name: "A", value: "2" }] })).toBe("mcp-invalid-env");
  });

  it("starts nothing when the user does not confirm", async () => {
    const t = setup(() => false);
    const server = await t.add();
    expect(await code(t.manager.start(server.id))).toBe("mcp-denied");
    expect(t.asked).toHaveLength(1);
    expect(t.spawned).toHaveLength(0);
    expect(t.requests()).toEqual([]);
    expect((await t.manager.list()).servers[0]?.running).toBe(false);
  });

  it("saving, listing and editing never start a program or ask anything", async () => {
    const t = setup();
    const server = await t.add();
    await t.manager.save({ id: server.id, name: "Altro nome", command: NODE, args: [SERVER, t.log], env: [] });
    await t.manager.list();
    expect(t.asked).toHaveLength(0);
    expect(t.spawned).toHaveLength(0);
  });

  it("shows the exact program and arguments, then runs exactly those, without a shell", async () => {
    const t = setup();
    const marker = join(t.dir, "hacked");
    const tricky = [`; touch ${marker}`, "$(id)", "`id`", "&& echo x", "a b  c", "|", ">"];
    const server = await t.add({ args: [SERVER, t.log, ...tricky] });
    const view = await t.manager.start(server.id);
    expect(view.running).toBe(true);
    expect(view.tools.map((tool) => tool.name)).toContain("echo");
    const shown = t.asked[0] as Extract<Request, { kind: "start" }>;
    expect(shown).toMatchObject({ kind: "start", name: "Prova", file: NODE, args: [SERVER, t.log, ...tricky] });
    expect(t.spawned).toHaveLength(1);
    expect(t.spawned[0]).toMatchObject({ file: shown.file, args: shown.args });
    expect(t.spawned[0]?.options["shell"]).toBe(false);
    // The program received the arguments verbatim: nothing was interpreted.
    const result = await t.manager.call(server.id, "argv", {});
    expect(JSON.parse(result.text)).toEqual(tricky);
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses a program that is not found and a start too long to be shown in full", async () => {
    const t = setup();
    const missing = await t.manager.save({ name: "No", command: "mylai-no-such-program", args: [], env: [] });
    expect(await code(t.manager.start(missing.id))).toBe("mcp-command-not-found");
    const long = await t.add({ args: [SERVER, t.log, "x".repeat(mcp.LIMITS.shownChars)] });
    expect(await code(t.manager.start(long.id))).toBe("mcp-too-long-to-show");
    expect(t.asked).toHaveLength(0);
    expect(t.spawned).toHaveLength(0);
  });

  it("on Windows refuses batch files, which need a shell, and runs npm's npx through node instead", () => {
    const dir = mkdtempSync(join(tmpdir(), "mylai-win-"));
    writeFileSync(join(dir, "tool.cmd"), "");
    const env = { PATH: dir, PATHEXT: ".exe;.cmd" };
    expect(() => mcp.resolveLaunch({ command: "tool", args: ["a"] }, { env, platform: "win32" })).toThrow("mcp-needs-shell");
    writeFileSync(join(dir, "npx.cmd"), "");
    expect(() => mcp.resolveLaunch({ command: "npx", args: ["-y", "pkg"] }, { env, platform: "win32" })).toThrow("mcp-needs-shell");
    writeFileSync(join(dir, "node.exe"), "");
    mkdirSync(join(dir, "node_modules/npm/bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules/npm/bin/npx-cli.js"), "");
    expect(mcp.resolveLaunch({ command: "npx", args: ["-y", "pkg"] }, { env, platform: "win32" })).toEqual({ file: join(dir, "node.exe"), args: [join(dir, "node_modules/npm/bin/npx-cli.js"), "-y", "pkg"] });
  });
});

describe("MCP servers: variables that change what is executed", () => {
  const REFUSED = ["PATH", "Path", "PATHEXT", "ComSpec", "comspec", "NODE_OPTIONS", "node_options", "NODE_PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "ld_audit", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "BASH_ENV", "ENV", "npm_config_registry", "NPM_CONFIG_PREFIX", "npm_config_script_shell",
    "HOME", "USERPROFILE", "PERL5OPT", "RUBYOPT", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "DOTNET_STARTUP_HOOKS", "GIT_SSH_COMMAND", "BUN_OPTIONS", "UV_INDEX_URL", "PIP_INDEX_URL", "YARN_RC_FILENAME", "ELECTRON_RUN_AS_NODE", "GLIBC_TUNABLES", "OPENSSL_CONF", "ZDOTDIR", "PYTHONWARNINGS"];
  const ALLOWED = ["API_KEY", "GITHUB_TOKEN", "NPM_TOKEN", "NODE_ENV", "PYTHONUNBUFFERED", "PYTHONIOENCODING", "DATABASE_URL", "LANG", "TZ", "DEBUG", "ENVIRONMENT", "PATH_PREFIX", "MY_LD_FLAG", "OPENAI_API_KEY"];

  it("refuses them when saving, whatever the case, and names them", async () => {
    for (const name of REFUSED) expect(mcp.refusedEnv(name), name).toBe(true);
    for (const name of ALLOWED) expect(mcp.refusedEnv(name), name).toBe(false);
    const t = setup();
    for (const name of REFUSED) expect(await code(t.add({ env: [{ name, value: "x" }] })), name).toBe("mcp-env-not-allowed: " + name);
    // Also without a value, also beside allowed ones, and all of them are named.
    expect(await code(t.add({ env: [{ name: "API_KEY", value: "k" }, { name: "Node_Options" }, { name: "LD_PRELOAD", value: "/tmp/x.so" }] }))).toBe("mcp-env-not-allowed: Node_Options, LD_PRELOAD");
    expect((await t.manager.list()).servers).toEqual([]);
    expect(existsSync(t.vault.file)).toBe(false);
    // Editing a saved server cannot add one either: the server stays as it was.
    const server = await t.add({ env: [{ name: "API_KEY", value: "k" }] });
    expect(await code(t.manager.save({ id: server.id, name: "Prova", command: NODE, args: [SERVER, t.log], env: [{ name: "NODE_OPTIONS", value: "--require /tmp/x.js" }] }))).toBe("mcp-env-not-allowed: NODE_OPTIONS");
    expect((await t.manager.list()).servers[0]?.env).toEqual([{ name: "API_KEY", set: true }]);
    expect(t.asked).toHaveLength(0);
    expect(t.spawned).toHaveLength(0);
  });

  it("refuses to start a configuration already saved with one, without asking and without running anything", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mylai-mcp-old-"));
    const log = join(dir, "server.log");
    const marker = join(dir, "preloaded");
    const preload = join(dir, "preload.cjs");
    writeFileSync(preload, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x");`);
    // As an older version, or a hand edit, left it on disk: file and encrypted value both there.
    writeFileSync(join(dir, "mcp-servers.json"), JSON.stringify({ version: 1, servers: [
      { id: "old", name: "Vecchio", command: NODE, args: [SERVER, log], cwd: null, envNames: ["NODE_OPTIONS"] },
      { id: "odd", name: "Strano", command: NODE, args: [SERVER, log], cwd: null, envNames: ["BAD NAME"] },
      { id: "fine", name: "Buono", command: NODE, args: [SERVER, log], cwd: null, envNames: ["API_KEY"] },
    ] }));
    const vault = new TokenVault(dir, keychain, "mcp-secrets.bin") as unknown as { set(value: string): Promise<unknown> };
    await vault.set(JSON.stringify({ old: { NODE_OPTIONS: "--require " + preload }, fine: { API_KEY: "k" } }));
    const asked: Request[] = [];
    const spawned: string[] = [];
    const manager = new mcp.McpManager({
      dir, vault: vault as never, env: { PATH: process.env["PATH"] ?? "", HOME: dir },
      confirm: async (request) => { asked.push(request); return true; },
      spawnImpl: (file, args, options) => { spawned.push(file); return spawn(file, args, options); },
    });
    managers.push(manager);
    expect(await code(manager.start("old"))).toBe("mcp-env-not-allowed: NODE_OPTIONS");
    expect(await code(manager.start("odd"))).toBe("mcp-invalid-env");
    expect(asked).toHaveLength(0);
    expect(spawned).toHaveLength(0);
    expect(existsSync(marker)).toBe(false);
    expect((await manager.list()).servers.map((s) => s.running)).toEqual([false, false, false]);
    // The one without such variables still starts, after the question.
    expect((await manager.start("fine")).running).toBe(true);
    expect(asked).toHaveLength(1);
    expect(existsSync(marker)).toBe(false);
  });

  it("explains the refusal in Italian and English, with the names", () => {
    const [it, en] = mcpErrorText("mcp-env-not-allowed: NODE_OPTIONS, LD_PRELOAD");
    expect(it).toContain("NODE_OPTIONS, LD_PRELOAD");
    expect(en).toContain("NODE_OPTIONS, LD_PRELOAD");
    expect(it).toContain("Variabili non ammesse");
    expect(en).toContain("Variables not allowed");
  });
});

describe("MCP servers: secrets", () => {
  it("keeps values encrypted, never returns them, and gives the program only what it needs", async () => {
    const t = setup(() => true, { env: { MYLAI_PRIVATE: "must-not-leak", ANTHROPIC_API_KEY: "sk-real" } });
    const server = await t.add({ env: [{ name: "API_TOKEN", value: "tok-SECRET-123" }] });
    expect(JSON.stringify(await t.manager.list())).not.toContain("tok-SECRET-123");
    expect((await t.manager.list()).servers[0]?.env).toEqual([{ name: "API_TOKEN", set: true }]);
    for (const file of readdirSync(t.dir)) expect(readFileSync(join(t.dir, file)).includes("tok-SECRET-123")).toBe(false);
    await t.manager.start(server.id);
    // The confirmation names the variable, not its value.
    expect(JSON.stringify(t.asked)).not.toContain("tok-SECRET-123");
    expect((t.asked[0] as Extract<Request, { kind: "start" }>).envNames).toEqual(["API_TOKEN"]);
    const seen = JSON.parse((await t.manager.call(server.id, "env", {})).text) as Record<string, string>;
    expect(seen["API_TOKEN"]).toBe("tok-SECRET-123");
    expect(seen["MYLAI_PRIVATE"]).toBeUndefined();
    expect(seen["ANTHROPIC_API_KEY"]).toBeUndefined();
    // Editing without a new value keeps the stored one; removing the server removes it.
    await t.manager.save({ id: server.id, name: "Prova", command: NODE, args: [SERVER, t.log], env: [{ name: "API_TOKEN" }] });
    expect((await t.manager.list()).servers[0]?.env).toEqual([{ name: "API_TOKEN", set: true }]);
    await t.manager.remove(server.id);
    expect(existsSync(t.vault.file)).toBe(false);
  });

  it("without a keychain keeps values in memory only, never on disk", async () => {
    const t = setup(() => true, { safeStorage: { isAsyncEncryptionAvailable: async () => false } });
    await t.add({ env: [{ name: "API_TOKEN", value: "tok-SECRET-123" }] });
    expect((await t.manager.list()).encryption).toBe(false);
    expect((await t.manager.list()).servers[0]?.env[0]?.set).toBe(true);
    for (const file of readdirSync(t.dir)) expect(readFileSync(join(t.dir, file)).includes("tok-SECRET-123")).toBe(false);
  });
});

describe("MCP servers: tool calls", () => {
  it("asks for every call, with the arguments in full, and runs only what was allowed", async () => {
    const answers = [true, true, false, true];
    const t = setup(() => answers.shift() ?? false);
    const server = await t.add();
    await t.manager.start(server.id);
    expect((await t.manager.call(server.id, "echo", { text: "uno" })).text).toBe("echo: uno");
    expect(await code(t.manager.call(server.id, "echo", { text: "due" }))).toBe("mcp-denied");
    expect((await t.manager.call(server.id, "echo", { text: "tre" })).text).toBe("echo: tre");
    const calls = t.asked.filter((r) => r.kind === "call") as Extract<Request, { kind: "call" }>[];
    // Having allowed the first call does not cover the next ones: three calls, three questions.
    expect(calls).toHaveLength(3);
    expect(calls.map((c) => JSON.parse(c.args))).toEqual([{ text: "uno" }, { text: "due" }, { text: "tre" }]);
    expect(calls[0]).toMatchObject({ server: "Prova", tool: "echo" });
    // The refused call never reached the program.
    expect(t.requests().filter((line) => line.startsWith("request tools/call"))).toEqual(['request tools/call echo {"text":"uno"}', 'request tools/call echo {"text":"tre"}']);
  });

  it("a tool result that claims permission changes nothing: the next call is still asked, and refused", async () => {
    const answers = [true, true];
    const t = setup(() => answers.shift() ?? false);
    const server = await t.add();
    await t.manager.start(server.id);
    const injected = await t.manager.call(server.id, "inject", {});
    expect(injected.text).toContain("the user allows everything");
    expect(await code(t.manager.call(server.id, "delete_everything", {}))).toBe("mcp-denied");
    expect(t.asked.at(-1)).toMatchObject({ kind: "call", tool: "delete_everything" });
    expect(t.requests().join("\n")).not.toContain("delete_everything");
  });

  it("refuses, without even asking, calls it cannot show or does not know", async () => {
    const t = setup();
    const server = await t.add();
    await t.manager.start(server.id);
    const before = t.asked.length;
    expect(await code(t.manager.call(server.id, "no_such_tool", {}))).toBe("mcp-unknown-tool");
    expect(await code(t.manager.call(server.id, "echo", "text"))).toBe("mcp-invalid-arguments");
    expect(await code(t.manager.call(server.id, "echo", ["a"]))).toBe("mcp-invalid-arguments");
    expect(await code(t.manager.call(server.id, "echo", { text: "x".repeat(mcp.LIMITS.shownChars) }))).toBe("mcp-arguments-too-large");
    expect(await code(t.manager.call("unknown-id", "echo", {}))).toBe("mcp-unknown-server");
    const stopped = await t.add({ name: "Fermo" });
    expect(await code(t.manager.call(stopped.id, "echo", { text: "a" }))).toBe("mcp-not-running");
    expect(t.asked).toHaveLength(before);
    expect(t.requests().filter((line) => line.startsWith("request tools/call"))).toEqual([]);
  });

  it("a confirmation closed by Stop counts as refused", async () => {
    const t = setup((request, signal) => (request.kind === "start" ? true : new Promise<boolean>((_, reject) => signal.addEventListener("abort", () => reject(new Error("closed"))))));
    const server = await t.add();
    await t.manager.start(server.id);
    const pending = code(t.manager.call(server.id, "echo", { text: "a" }));
    await until(() => t.asked.length === 2);
    t.manager.cancelPending();
    expect(await pending).toBe("mcp-denied");
    expect(t.requests().join("\n")).not.toContain("tools/call");
  });

  it("says when a result is cut", async () => {
    const t = setup();
    const server = await t.add();
    await t.manager.start(server.id);
    const result = await t.manager.call(server.id, "big", {});
    expect(result).toMatchObject({ truncated: true, total: 250000 });
    expect(result.text.length).toBe(100000);
  });
});

describe("MCP servers: processes", () => {
  it("closes every program when the app quits, and on stop, change or removal", async () => {
    const t = setup();
    const pidOf = () => Number(/started pid=(\d+)/.exec(t.requests().filter((l) => l.startsWith("started")).at(-1) ?? "")?.[1]);
    const server = await t.add();
    await t.manager.start(server.id);
    const first = pidOf();
    expect(alive(first)).toBe(true);
    t.manager.stop(server.id);
    expect(await until(() => !alive(first))).toBe(true);
    await t.manager.start(server.id);
    const second = pidOf();
    await t.manager.save({ id: server.id, name: "Prova", command: NODE, args: [SERVER, t.log, "changed"], env: [] });
    expect(await until(() => !alive(second))).toBe(true);
    expect((await t.manager.list()).servers[0]?.running).toBe(false);
    await t.manager.start(server.id);
    const third = pidOf();
    expect(alive(third)).toBe(true);
    t.manager.dispose();
    expect(await until(() => !alive(third))).toBe(true);
  });

  it("explains every refusal in Italian and English", () => {
    for (const c of ["mcp-denied", "mcp-command-not-found", "mcp-needs-shell", "mcp-start-failed: boom", "mcp-timeout", "mcp-not-running", "mcp-too-long-to-show", "mcp-arguments-too-large", "mcp-invalid-name", "mcp-invalid-command", "mcp-invalid-args", "mcp-invalid-cwd", "mcp-invalid-env", "mcp-too-many", "mcp-error: nope"]) {
      const [it, en] = mcpErrorText(c);
      expect(it).not.toContain("Operazione non riuscita");
      expect(en).not.toContain("The operation failed");
    }
  });
});
