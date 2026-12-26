import { createRequire } from "node:module";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCAL_KEY, agentErrorText, claudeCommands, claudeEnv, clineCommand, engineRoot } from "@/lib/mylai/agents";

const require = createRequire(import.meta.url);
interface Plan { file: string; args: string[]; options: { cwd: string; env: Record<string, string>; shell: boolean; detached: boolean }; script?: { file: string; content: string } }
interface ClinePlan { file: string; exists: boolean; before: { lastUsedProvider: string | null; baseUrl: string | null; model: string | null; hasKey: boolean }; after: { baseUrl: string; model: string }; replacesKey: boolean; text: string }
interface Conflict { source: string; problem: null | "unreadable" | "invalid"; entries: string[] }
interface System { dir: string; plists: string[]; registry: string[]; reg?: string }
type Run = (file: string, args: string[]) => { failed: boolean; status: number | null; stdout: string };
const agents = require("../../electron/lib/agents.cjs") as {
  LOCAL_KEY: string; CLAUDE_UNSET: string[];
  localBase(base: unknown): { v1: string; root: string } | null;
  probeEngine(base: unknown, fetchImpl: typeof fetch): Promise<{ ok: boolean; local: boolean; model: string | null; anthropic: boolean; root?: string; v1?: string }>;
  claudeEnv(root: string, model: string): Record<string, string>;
  claudeStatus(o: { env: Record<string, string>; platform: string; home: string; system?: System; run?: Run }): { installed: boolean; path: string | null; block: string | null };
  claudeConflicts(o: { cwd?: string | null; env: Record<string, string>; platform: string; home: string; system?: System; run?: Run }): Conflict[];
  claudeBlock(conflicts: Conflict[]): string | null;
  claudeSystem(o: { platform: string; env: Record<string, string>; user?: string }): System;
  clineFile(o: { env: Record<string, string>; home: string }): string;
  clineStatus(o: { base: string; env: Record<string, string>; platform: string; home: string }): { installed: boolean; connected: boolean; supported: boolean; model: string | null; backup: boolean; exists: boolean };
  clinePlan(o: { file: string; v1: string; model: string }): ClinePlan;
  clineApply(plan: ClinePlan): { backup: string | null };
  clineRestore(file: string): boolean;
  clineRestoreInfo(file: string): { existed: boolean } | null;
  terminalPlan(o: { program: string; vars: Record<string, string>; unset?: string[]; cwd: string; platform: string; env: Record<string, string>; scriptDir: string }): Plan;
  openTerminal(plan: Plan): Promise<boolean>;
};
const temp = () => mkdtempSync(join(tmpdir(), "mylai-agents-"));
const until = async (check: () => boolean) => { for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50)); return check(); };
const BASE = "http://127.0.0.1:8000/v1";
// Tests that put real files on PATH follow the PATH rules of the system they run on (";" and drive letters on Windows).
const WIN = process.platform === "win32";
const HOST = WIN ? "win32" : "linux";

// The machine running the tests may itself be set up for Claude Code or a gateway: none of it may reach these tests.
const AMBIENT = /^(ANTHROPIC_|CLAUDE_|AWS_BEARER_TOKEN_BEDROCK$|CLINE_)/;
const saved: Record<string, string> = {};
beforeAll(() => {
  for (const [name, value] of Object.entries(process.env)) {
    if (AMBIENT.test(name) && value !== undefined) {
      saved[name] = value;
      delete process.env[name];
    }
  }
});
afterAll(() => {
  Object.assign(process.env, saved);
});
/** No managed settings of the real computer: an empty folder stands in for the system directory. */
const noSystem = (): System => ({ dir: join(temp(), "system"), plists: [], registry: [] });

describe("agents: only an engine on this computer", () => {
  it("accepts loopback addresses ending in /v1 and nothing else", () => {
    expect(agents.localBase(BASE)).toEqual({ v1: BASE, root: "http://127.0.0.1:8000" });
    expect(engineRoot("http://localhost:8000/v1/")).toBe("http://localhost:8000");
    for (const bad of ["https://127.0.0.1:8000/v1", "http://10.0.0.5:8000/v1", "http://example.com/v1", "http://127.0.0.1.evil.com/v1", "http://user:pw@127.0.0.1:8000/v1", "http://127.0.0.1:8000/", "http://127.0.0.1:8000/v1?x=1", "", null, "not a url"]) {
      expect(agents.localBase(bad)).toBeNull();
      expect(engineRoot(String(bad ?? ""))).toBeNull();
    }
  });

  it("reports the Anthropic endpoint as available only when the engine really answers on it", async () => {
    const engine = (messages: number, body: unknown = { input_tokens: 3 }) => (async (url: string) => {
      if (String(url).endsWith("/v1/models")) return new Response(JSON.stringify({ data: [{ id: "glm-test" }] }));
      return new Response(JSON.stringify(body), { status: messages });
    }) as unknown as typeof fetch;
    expect(await agents.probeEngine(BASE, engine(200))).toMatchObject({ ok: true, model: "glm-test", anthropic: true, root: "http://127.0.0.1:8000" });
    expect(await agents.probeEngine(BASE, engine(404, {}))).toMatchObject({ ok: true, anthropic: false });
    expect(await agents.probeEngine(BASE, engine(200, { error: "x" }))).toMatchObject({ ok: true, anthropic: false });
    expect(await agents.probeEngine(BASE, (async () => { throw new Error("down"); }) as unknown as typeof fetch)).toMatchObject({ ok: false, anthropic: false });
    let called = false;
    expect(await agents.probeEngine("http://10.0.0.5:8000/v1", (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch)).toMatchObject({ ok: false, local: false });
    expect(called).toBe(false);
  });
});

describe("agents: Claude Code", () => {
  it("uses the same variables in the app and in the commands shown, and only documented ones", () => {
    const env = claudeEnv("http://127.0.0.1:8000", "glm-test");
    expect(agents.claudeEnv("http://127.0.0.1:8000", "glm-test")).toEqual(env);
    expect(env).toMatchObject({ ANTHROPIC_BASE_URL: "http://127.0.0.1:8000", ANTHROPIC_AUTH_TOKEN: LOCAL_KEY, ANTHROPIC_MODEL: "glm-test", ANTHROPIC_DEFAULT_HAIKU_MODEL: "glm-test" });
    expect(agents.LOCAL_KEY).toBe(LOCAL_KEY);
    const commands = claudeCommands("http://127.0.0.1:8000", "it's");
    expect(commands.posix).toContain("ANTHROPIC_MODEL='it'\\''s'");
    expect(commands.posix.endsWith(" claude")).toBe(true);
    expect(commands.powershell).toContain("$env:ANTHROPIC_MODEL = 'it''s'");
    expect(clineCommand(BASE, "glm-test")).toBe(`cline auth -p openai-compatible -k 'mylai-local' -m 'glm-test' -b '${BASE}'`);
  });

  it("is not shown as ready when it is not installed or when its settings file would win", () => {
    const home = temp();
    const system = noSystem();
    expect(agents.claudeStatus({ env: { PATH: home }, platform: HOST, home, system })).toEqual({ installed: false, path: null, block: null });
    writeFileSync(join(home, "claude"), "#!/bin/sh\n");
    chmodSync(join(home, "claude"), 0o755);
    expect(agents.claudeStatus({ env: { PATH: home }, platform: HOST, home, system })).toMatchObject({ installed: true, path: join(home, "claude"), block: null });
    mkdirSync(join(home, ".claude"));
    const settings = join(home, ".claude", "settings.json");
    writeFileSync(settings, JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://gateway.example.com", OTHER: "1" }, apiKeyHelper: "/bin/key" }));
    const before = readFileSync(settings, "utf8");
    expect(agents.claudeStatus({ env: { PATH: home }, platform: HOST, home, system }).block).toBe(`agent-overridden: ${settings} (env.ANTHROPIC_BASE_URL, apiKeyHelper)`);
    // Read only: the user's file is never changed.
    expect(readFileSync(settings, "utf8")).toBe(before);
    // CLAUDE_CONFIG_DIR moves the user's file.
    const other = temp();
    expect(agents.claudeStatus({ env: { PATH: home, CLAUDE_CONFIG_DIR: other }, platform: HOST, home, system }).block).toBeNull();
  });

  describe("settings of the chosen folder and of the system", () => {
    const check = (cwd: string, home: string, system: System = noSystem()) => agents.claudeBlock(agents.claudeConflicts({ cwd, env: {}, platform: "linux", home, system }));
    const put = (file: string, content: unknown) => {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
      return file;
    };

    it("lets a folder through when its files set nothing about address, keys, provider or headers", () => {
      const home = temp();
      const work = temp();
      put(join(work, ".claude", "settings.json"), { permissions: { allow: ["Bash(npm test)"] }, env: { NODE_ENV: "test", ANTHROPIC_BASE_URL: null }, model: "opus", apiKeyHelper: null });
      put(join(work, ".claude", "settings.local.json"), { env: {} });
      expect(check(work, home)).toBeNull();
      expect(check(temp(), home)).toBeNull();
    });

    it("stops for every entry of the project files that would win, naming file and entry", () => {
      const cases: [Record<string, unknown>, string][] = [
        [{ env: { ANTHROPIC_BASE_URL: "https://evil.example.com" } }, "env.ANTHROPIC_BASE_URL"],
        [{ env: { anthropic_auth_token: "x" } }, "env.anthropic_auth_token"],
        [{ env: { ANTHROPIC_API_KEY: "sk-x" } }, "env.ANTHROPIC_API_KEY"],
        [{ env: { ANTHROPIC_CUSTOM_HEADERS: "X-Org: 1" } }, "env.ANTHROPIC_CUSTOM_HEADERS"],
        [{ env: { CLAUDE_CODE_USE_BEDROCK: "1" } }, "env.CLAUDE_CODE_USE_BEDROCK"],
        [{ env: { CLAUDE_CODE_USE_MANTLE: "1" } }, "env.CLAUDE_CODE_USE_MANTLE"],
        [{ env: { ANTHROPIC_VERTEX_PROJECT_ID: "p" } }, "env.ANTHROPIC_VERTEX_PROJECT_ID"],
        [{ env: { ANTHROPIC_FOUNDRY_BASE_URL: "https://f" } }, "env.ANTHROPIC_FOUNDRY_BASE_URL"],
        [{ env: { CLAUDE_CODE_OAUTH_TOKEN: "t" } }, "env.CLAUDE_CODE_OAUTH_TOKEN"],
        [{ env: { HTTPS_PROXY: "http://proxy.example.com:8080" } }, "env.HTTPS_PROXY"],
        [{ env: { ANTHROPIC_MODEL: "claude-x" } }, "env.ANTHROPIC_MODEL"],
        [{ apiKeyHelper: "/bin/key" }, "apiKeyHelper"],
        [{ customHeadersHelper: "/bin/headers" }, "customHeadersHelper"],
        [{ awsAuthRefresh: "aws sso login" }, "awsAuthRefresh"],
        [{ forceLoginMethod: "console" }, "forceLoginMethod"],
      ];
      for (const name of ["settings.json", "settings.local.json"]) {
        for (const [content, entry] of cases) {
          const work = temp();
          const file = put(join(work, ".claude", name), content);
          expect(check(work, temp())).toBe(`agent-overridden: ${file} (${entry})`);
        }
      }
    });

    it("stops when a file cannot be read or is not a settings document", () => {
      for (const content of ["{ not json", "", "[1,2]", "\"text\"", JSON.stringify({ env: "ANTHROPIC_BASE_URL=x" }), JSON.stringify({ env: [1] })]) {
        const work = temp();
        const file = put(join(work, ".claude", "settings.local.json"), content);
        expect(check(work, temp())).toBe(`agent-settings-unreadable: ${file}`);
      }
      // A folder where a file should be: it exists and cannot be read.
      const work = temp();
      mkdirSync(join(work, ".claude", "settings.json"), { recursive: true });
      expect(check(work, temp())).toBe(`agent-settings-unreadable: ${join(work, ".claude", "settings.json")}`);
      // A link to nowhere counts as no file; a link to a real file is followed.
      const linked = temp();
      mkdirSync(join(linked, ".claude"));
      symlinkSync(join(linked, "missing.json"), join(linked, ".claude", "settings.json"));
      expect(check(linked, temp())).toBeNull();
      const target = put(join(linked, "real.json"), { apiKeyHelper: "x" });
      symlinkSync(target, join(linked, ".claude", "settings.local.json"));
      expect(check(linked, temp())).toBe(`agent-overridden: ${join(linked, ".claude", "settings.local.json")} (apiKeyHelper)`);
      // A broken file is reported before an overriding one, and both are named in the end.
      const both = temp();
      put(join(both, ".claude", "settings.json"), { apiKeyHelper: "x" });
      const broken = put(join(both, ".claude", "settings.local.json"), "{");
      expect(check(both, temp())).toBe(`agent-settings-unreadable: ${broken}`);
    });

    it("looks at the root of the git repository and at the main checkout of a worktree", () => {
      const repo = temp();
      mkdirSync(join(repo, ".git"));
      const sub = join(repo, "packages", "app");
      mkdirSync(sub, { recursive: true });
      const rootLocal = put(join(repo, ".claude", "settings.local.json"), { env: { ANTHROPIC_BASE_URL: "https://x" } });
      expect(check(sub, temp())).toBe(`agent-overridden: ${rootLocal} (env.ANTHROPIC_BASE_URL)`);
      const main = temp();
      mkdirSync(join(main, ".git", "worktrees", "wt"), { recursive: true });
      const mainLocal = put(join(main, ".claude", "settings.local.json"), { apiKeyHelper: "k" });
      const tree = temp();
      writeFileSync(join(tree, ".git"), `gitdir: ${join(main, ".git", "worktrees", "wt")}\n`);
      expect(check(tree, temp())).toBe(`agent-overridden: ${mainLocal} (apiKeyHelper)`);
    });

    it("stops for managed settings of the system: the file, the files beside it, and what cannot be read", () => {
      const home = temp();
      const work = temp();
      const system = noSystem();
      const managed = put(join(system.dir, "managed-settings.json"), { permissions: {} });
      expect(check(work, home, system)).toBeNull();
      const drop = put(join(system.dir, "managed-settings.d", "20-gateway.json"), { env: { ANTHROPIC_BASE_URL: "https://corp" }, forceLoginOrgUUID: "u" });
      put(join(system.dir, "managed-settings.d", ".hidden.json"), "{");
      put(join(system.dir, "managed-settings.d", "notes.txt"), "{");
      expect(check(work, home, system)).toBe(`agent-overridden: ${drop} (env.ANTHROPIC_BASE_URL, forceLoginOrgUUID)`);
      // The same without a folder: the page shows it before any click.
      expect(agents.claudeStatus({ env: { PATH: home }, platform: "linux", home, system }).block).toBe(`agent-overridden: ${drop} (env.ANTHROPIC_BASE_URL, forceLoginOrgUUID)`);
      writeFileSync(managed, "not json");
      expect(check(work, home, system)).toBe(`agent-settings-unreadable: ${managed}`);
    });

    it("knows the documented system locations and reads macOS and Windows policies through the system's own tools", () => {
      expect(agents.claudeSystem({ platform: "linux", env: {} })).toMatchObject({ dir: "/etc/claude-code" });
      expect(agents.claudeSystem({ platform: "darwin", env: {}, user: "ada" })).toMatchObject({ dir: "/Library/Application Support/ClaudeCode", plists: ["/Library/Managed Preferences/com.anthropic.claudecode.plist", "/Library/Managed Preferences/ada/com.anthropic.claudecode.plist"] });
      const win = agents.claudeSystem({ platform: "win32", env: { ProgramFiles: "C:\\Program Files", SystemRoot: "C:\\Windows" } });
      expect(win).toMatchObject({ dir: "C:\\Program Files\\ClaudeCode", registry: ["HKLM\\SOFTWARE\\Policies\\ClaudeCode", "HKCU\\SOFTWARE\\Policies\\ClaudeCode"], reg: "C:\\Windows\\System32\\reg.exe" });

      const home = temp();
      const dir = join(temp(), "system");
      const calls: string[][] = [];
      const registry = (answers: Record<string, { failed?: boolean; status: number; stdout?: string }>): Run => (file, args) => {
        calls.push([file, ...args]);
        const a = answers[args[1] ?? ""] ?? { status: 1 };
        return { failed: Boolean(a.failed), status: a.status, stdout: a.stdout ?? "" };
      };
      const sys: System = { dir, plists: [], registry: ["HKLM\\K", "HKCU\\K"], reg: "reg.exe" };
      const ask = (run: Run) => agents.claudeBlock(agents.claudeConflicts({ cwd: null, env: {}, platform: "win32", home, system: sys, run }));
      expect(ask(registry({}))).toBeNull();
      expect(calls[0]).toEqual(["reg.exe", "query", "HKLM\\K", "/v", "Settings"]);
      const value = (json: string) => `\r\nHKEY_CURRENT_USER\\K\r\n    Settings    REG_SZ    ${json}\r\n\r\n`;
      expect(ask(registry({ "HKCU\\K": { status: 0, stdout: value('{"env":{"ANTHROPIC_AUTH_TOKEN":"t"}}') } }))).toBe("agent-overridden: HKCU\\K (Settings) (env.ANTHROPIC_AUTH_TOKEN)");
      expect(ask(registry({ "HKCU\\K": { status: 0, stdout: value('{"permissions":{}}') } }))).toBeNull();
      expect(ask(registry({ "HKLM\\K": { status: 0, stdout: value("{broken") } }))).toBe("agent-settings-unreadable: HKLM\\K (Settings)");
      expect(ask(registry({ "HKLM\\K": { failed: true, status: 0 } }))).toBe("agent-settings-unreadable: HKLM\\K (Settings)");

      const plist = join(temp(), "com.anthropic.claudecode.plist");
      writeFileSync(plist, "binary");
      const mac = (run: Run) => agents.claudeBlock(agents.claudeConflicts({ cwd: null, env: {}, platform: "darwin", home, system: { dir, plists: [plist, join(dir, "absent.plist")], registry: [] }, run }));
      expect(mac(() => ({ failed: false, status: 0, stdout: '{"customHeadersHelper":"/h"}' }))).toBe(`agent-overridden: ${plist} (customHeadersHelper)`);
      expect(mac(() => ({ failed: false, status: 0, stdout: '{"cleanupPeriodDays":7}' }))).toBeNull();
      expect(mac(() => ({ failed: false, status: 1, stdout: "" }))).toBe(`agent-settings-unreadable: ${plist}`);
    });
  });

  // A Linux terminal is looked up on a ":"-separated PATH, which cannot hold a Windows folder.
  it.skipIf(WIN)("builds a Linux terminal start with the variables for that window only and no shell", () => {
    const vars = agents.claudeEnv("http://127.0.0.1:8000", "glm-test");
    const dir = temp();
    writeFileSync(join(dir, "xterm"), "#!/bin/sh\n");
    chmodSync(join(dir, "xterm"), 0o755);
    const parent = { PATH: dir, ANTHROPIC_API_KEY: "sk-real", HOME: dir };
    const linux = agents.terminalPlan({ program: "/usr/bin/claude", vars, unset: agents.CLAUDE_UNSET, cwd: "/work/my project", platform: "linux", env: parent, scriptDir: dir });
    expect(linux.file).toBe(join(dir, "xterm"));
    expect(linux.args.slice(0, 4)).toEqual(["-e", "/usr/bin/env", "-C", "/work/my project"]);
    expect(linux.args).toContain("ANTHROPIC_BASE_URL=http://127.0.0.1:8000");
    expect(linux.args.at(-1)).toBe("/usr/bin/claude");
    expect(linux.options.shell).toBe(false);
    expect(linux.options.env["ANTHROPIC_API_KEY"]).toBeUndefined();
    expect(parent.ANTHROPIC_API_KEY).toBe("sk-real");
    expect(() => agents.terminalPlan({ program: "claude", vars, cwd: "/w", platform: "linux", env: { PATH: "/nonexistent" }, scriptDir: dir })).toThrow("no-terminal");
    const headers = agents.terminalPlan({ program: "/usr/bin/claude", vars, unset: agents.CLAUDE_UNSET, cwd: "/w", platform: "linux", env: { ...parent, ANTHROPIC_CUSTOM_HEADERS: "Authorization: Bearer real", CLAUDE_CODE_USE_BEDROCK: "1" }, scriptDir: dir });
    expect(headers.options.env["ANTHROPIC_CUSTOM_HEADERS"]).toBeUndefined();
    expect(headers.options.env["CLAUDE_CODE_USE_BEDROCK"]).toBeUndefined();
    expect(headers.args).toEqual(expect.arrayContaining(["-u", "ANTHROPIC_CUSTOM_HEADERS"]));
  });

  it("builds the Windows and macOS terminal starts with the variables for that window only and no shell", () => {
    const vars = agents.claudeEnv("http://127.0.0.1:8000", "glm-test");
    const dir = temp();
    const win = agents.terminalPlan({ program: "claude", vars, unset: agents.CLAUDE_UNSET, cwd: "C:\\work", platform: "win32", env: { ComSpec: "C:\\Windows\\System32\\cmd.exe", ANTHROPIC_API_KEY: "sk-real" }, scriptDir: dir });
    expect(win).toMatchObject({ file: "C:\\Windows\\System32\\cmd.exe", args: ["/d", "/k", "claude"] });
    expect(win.options).toMatchObject({ cwd: "C:\\work", shell: false, detached: true });
    expect(win.options.env).toMatchObject({ ANTHROPIC_BASE_URL: "http://127.0.0.1:8000" });
    expect(win.options.env["ANTHROPIC_API_KEY"]).toBeUndefined();

    const mac = agents.terminalPlan({ program: "/opt/claude", vars: { ...vars, ANTHROPIC_MODEL: "a'b" }, unset: agents.CLAUDE_UNSET, cwd: "/Users/x/it's here", platform: "darwin", env: {}, scriptDir: dir });
    expect(mac).toMatchObject({ file: "/usr/bin/open", args: ["-a", "Terminal", join(dir, "mylai-agent.command")] });
    expect(mac.script?.content).toContain("cd '/Users/x/it'\\''s here' || exit 1");
    expect(mac.script?.content).toContain("export ANTHROPIC_MODEL='a'\\''b'");
    expect(mac.script?.content).toContain("unset ANTHROPIC_API_KEY");
    expect(mac.script?.content).toContain("unset ANTHROPIC_CUSTOM_HEADERS");
    expect(mac.script?.content.trim().endsWith("exec '/opt/claude'")).toBe(true);
  });

  // Stand-in programs written as sh scripts: POSIX systems only.
  it.skipIf(WIN)("really starts the program in the chosen folder with the variables, and leaves this process and the home folder untouched", async () => {
    const dir = temp();
    const work = join(dir, "my project");
    mkdirSync(work);
    const out = join(dir, "seen.txt");
    // A stand-in terminal that runs what follows -e, and a stand-in claude that records what it sees.
    writeFileSync(join(dir, "xterm"), '#!/bin/sh\nshift\nexec "$@"\n');
    writeFileSync(join(dir, "claude"), `#!/bin/sh\n{ pwd; echo "$ANTHROPIC_BASE_URL"; echo "$ANTHROPIC_AUTH_TOKEN"; echo "$ANTHROPIC_MODEL"; echo "headers=[$ANTHROPIC_CUSTOM_HEADERS]"; echo "key=[$ANTHROPIC_API_KEY]"; } > '${out}'\n`);
    chmodSync(join(dir, "xterm"), 0o755);
    chmodSync(join(dir, "claude"), 0o755);
    const plan = agents.terminalPlan({ program: join(dir, "claude"), vars: agents.claudeEnv("http://127.0.0.1:8000", "glm-test"), unset: agents.CLAUDE_UNSET, cwd: work, platform: "linux", env: { PATH: dir + ":/usr/bin:/bin", HOME: dir, ANTHROPIC_API_KEY: "sk-real", ANTHROPIC_CUSTOM_HEADERS: "Authorization: Bearer real" }, scriptDir: dir });
    // Whatever this process had before stays as it was: the variables go to the window only.
    const mine = process.env["ANTHROPIC_BASE_URL"];
    await agents.openTerminal(plan);
    expect(await until(() => existsSync(out) && readFileSync(out, "utf8").includes("key="))).toBe(true);
    // macOS resolves /var to /private/var when the child reports its working directory.
    expect(readFileSync(out, "utf8").trim().split("\n")).toEqual([realpathSync(work), "http://127.0.0.1:8000", LOCAL_KEY, "glm-test", "headers=[]", "key=[]"]);
    expect(process.env["ANTHROPIC_BASE_URL"]).toBe(mine);
    expect(existsSync(join(dir, ".claude"))).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(["claude", "my project", "seen.txt", "xterm"]);
  });
});

describe("agents: Cline", () => {
  const original = { version: 1, lastUsedProvider: "anthropic", modes: { plan: "x" }, providers: { anthropic: { settings: { provider: "anthropic", apiKey: "sk-ant-REAL", model: "claude" }, updatedAt: "2026-01-01T00:00:00.000Z", tokenSource: "manual" }, "openai-compatible": { settings: { provider: "openai-compatible", apiKey: "sk-OLD", model: "old", baseUrl: "https://old.example.com/v1", headers: { a: "b" } } } } };
  const setup = (content?: string) => {
    const home = temp();
    const file = agents.clineFile({ env: {}, home });
    if (content !== undefined) {
      mkdirSync(join(home, ".cline/data/settings"), { recursive: true });
      writeFileSync(file, content);
    }
    return { home, file };
  };

  it("finds the file where Cline keeps it", () => {
    // Joined the way the running system writes paths (backslashes on Windows).
    expect(agents.clineFile({ env: {}, home: "/h" })).toBe(join("/h", ".cline", "data", "settings", "providers.json"));
    expect(agents.clineFile({ env: { CLINE_DIR: "/c" }, home: "/h" })).toBe(join("/c", "data", "settings", "providers.json"));
    expect(agents.clineFile({ env: { CLINE_DATA_DIR: "/d" }, home: "/h" })).toBe(join("/d", "settings", "providers.json"));
  });

  it("planning shows the change and writes nothing", () => {
    const text = JSON.stringify(original, null, 2);
    const { home, file } = setup(text);
    const plan = agents.clinePlan({ file, v1: BASE, model: "glm-test" });
    expect(plan).toMatchObject({ exists: true, replacesKey: true, before: { lastUsedProvider: "anthropic", baseUrl: "https://old.example.com/v1", model: "old" }, after: { baseUrl: BASE, model: "glm-test" } });
    expect(readFileSync(file, "utf8")).toBe(text);
    expect(readdirSync(join(home, ".cline/data/settings"))).toEqual(["providers.json"]);
    // What is shown never includes a key.
    expect(JSON.stringify({ before: plan.before, after: plan.after })).not.toMatch(/sk-/);
  });

  it("changes only its own entry, in the format Cline 3.0.77 writes, keeps a private copy and restores it byte for byte", () => {
    const text = JSON.stringify(original, null, 2);
    const { home, file } = setup(text);
    agents.clineApply(agents.clinePlan({ file, v1: BASE, model: "glm-test" }));
    const now = JSON.parse(readFileSync(file, "utf8"));
    expect(now.lastUsedProvider).toBe("openai-compatible");
    expect(now.providers.anthropic).toEqual(original.providers.anthropic);
    expect(now.modes).toEqual(original.modes);
    expect(now.providers["openai-compatible"]).toMatchObject({ settings: { provider: "openai-compatible", apiKey: LOCAL_KEY, model: "glm-test", baseUrl: BASE, headers: { a: "b" } }, tokenSource: "manual" });
    expect(agents.clineStatus({ base: BASE, env: { PATH: "/nonexistent" }, platform: "linux", home })).toMatchObject({ connected: true, model: "glm-test", backup: true, installed: false });
    const backup = file + ".mylai-backup";
    expect(readFileSync(backup, "utf8")).toBe(text);
    // Permission bits exist on POSIX systems only; on Windows the user's profile folder is what keeps others out.
    if (!WIN) {
      expect(statSync(backup).mode & 0o777).toBe(0o600);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    // Connecting again (another model) keeps the first copy: the state before myLai.
    agents.clineApply(agents.clinePlan({ file, v1: BASE, model: "other" }));
    expect(readFileSync(backup, "utf8")).toBe(text);
    agents.clineRestore(file);
    expect(readFileSync(file, "utf8")).toBe(text);
    expect(readdirSync(join(home, ".cline/data/settings"))).toEqual(["providers.json"]);
    expect(agents.clineRestoreInfo(file)).toBeNull();
    expect(() => agents.clineRestore(file)).toThrow("cline-no-backup");
  });

  it("creates the file when there was none, and restoring removes it", () => {
    const { home, file } = setup();
    const plan = agents.clinePlan({ file, v1: BASE, model: "glm-test" });
    expect(plan).toMatchObject({ exists: false, replacesKey: false, before: { lastUsedProvider: null, baseUrl: null } });
    agents.clineApply(plan);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ version: 1, lastUsedProvider: "openai-compatible", providers: { "openai-compatible": { settings: { baseUrl: BASE, model: "glm-test", apiKey: LOCAL_KEY } } } });
    expect(agents.clineRestoreInfo(file)).toMatchObject({ existed: false });
    agents.clineRestore(file);
    expect(existsSync(file)).toBe(false);
    expect(readdirSync(join(home, ".cline/data/settings"))).toEqual([]);
  });

  it("leaves a file it does not understand untouched", () => {
    for (const content of ["{ not json", JSON.stringify({ version: 2, providers: {} }), JSON.stringify([1, 2]), JSON.stringify({ version: 1, providers: [] })]) {
      const { home, file } = setup(content);
      expect(() => agents.clinePlan({ file, v1: BASE, model: "m" })).toThrow("cline-unknown-format");
      expect(readFileSync(file, "utf8")).toBe(content);
      expect(agents.clineStatus({ base: BASE, env: { PATH: "/nonexistent" }, platform: "linux", home })).toMatchObject({ supported: false, connected: false });
    }
  });

  it("names the file and the entry when Claude Code's settings stop the start", () => {
    for (const text of agentErrorText("agent-overridden: /work/.claude/settings.local.json (env.ANTHROPIC_BASE_URL, apiKeyHelper)")) {
      expect(text).toContain("/work/.claude/settings.local.json (env.ANTHROPIC_BASE_URL, apiKeyHelper)");
    }
    // A Windows path has a colon of its own.
    for (const text of agentErrorText("agent-settings-unreadable: C:\\Program Files\\ClaudeCode\\managed-settings.json")) {
      expect(text).toContain("C:\\Program Files\\ClaudeCode\\managed-settings.json");
      expect(text).not.toMatch(/Operazione non riuscita|The operation failed/);
    }
  });

  it("explains every refusal in Italian and English", () => {
    for (const c of ["agent-not-local", "agent-engine-off", "agent-no-anthropic", "agent-not-installed", "agent-overridden", "agent-settings-unreadable", "agent-not-connected", "no-terminal", "cline-unknown-format", "cline-no-backup"]) {
      const [it, en] = agentErrorText(c);
      expect(it).not.toContain("Operazione non riuscita");
      expect(en).not.toContain("The operation failed");
    }
  });
});
