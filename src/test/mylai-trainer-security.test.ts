import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopBridge } from "@/lib/mylai/desktop";
import { TrainerError, getJob, startJob, stopJob } from "@/lib/mylai/trainer-client";
import { trainerErrorText } from "@/lib/mylai/trainer-errors";
import { canSendKey } from "@/lib/mylai/trainer-rules";

const require = createRequire(import.meta.url);
type Sent = { url: string; init: RequestInit & { headers: Record<string, string> } };
const { trainerRequest } = require("../../electron/lib/trainer.cjs") as {
  trainerRequest(o: { base: string; method?: string; path: string; body?: unknown; key?: string | null; token?: string | null }): Promise<{ ok: boolean; status: number; data: unknown }>;
};
interface Vault { status(): Promise<{ set: boolean; persisted: boolean; encryption: boolean }>; set(v: string): Promise<unknown>; clear(): Promise<unknown>; read(): Promise<string | null>; file: string }
const { TokenVault } = require("../../electron/lib/store.cjs") as { TokenVault: new (dir: string, safeStorage: object, name?: string) => Vault };

const KEY = "service-key-0123456789abcdef";
const stubFetch = (status = 200, body: unknown = { id: "job1" }) => {
  const calls: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init: Sent["init"]) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  });
  return calls;
};
const code = async (run: Promise<unknown>) => run.then(() => "ok", (error: unknown) => (error instanceof TrainerError ? error.code : String(error)));

afterEach(() => { vi.unstubAllGlobals(); delete window.mylai; });

describe("Training service key in the desktop app", () => {
  it("is sent as a Bearer header to this computer and over https", async () => {
    const calls = stubFetch();
    await trainerRequest({ base: "http://127.0.0.1:8090", method: "POST", path: "/train", body: {}, key: KEY });
    await trainerRequest({ base: "https://trainer.example.com/", path: "/train/job1", key: KEY });
    expect(calls.map((c) => c.init.headers["authorization"])).toEqual(["Bearer " + KEY, "Bearer " + KEY]);
    expect(calls[1]?.url).toBe("https://trainer.example.com/train/job1");
    expect(calls.every((c) => c.init.redirect === "error")).toBe(true);
  });
  it("never leaves over plain http to another machine: the request is not made at all", async () => {
    const calls = stubFetch();
    await expect(trainerRequest({ base: "http://192.168.1.20:8090", path: "/train/job1", key: KEY })).rejects.toThrow("insecure-key");
    await expect(trainerRequest({ base: "http://trainer.example.com", method: "POST", path: "/train", body: {}, key: KEY })).rejects.toThrow("insecure-key");
    expect(calls).toHaveLength(0);
    expect(canSendKey("http://192.168.1.20:8090")).toBe(false);
    expect(canSendKey("http://localhost:8090")).toBe(true);
  });
  it("is not sent to /health, which needs no key", async () => {
    const calls = stubFetch(200, { ok: true });
    await trainerRequest({ base: "http://192.168.1.20:8090", path: "/health", key: KEY });
    expect(calls[0]?.init.headers["authorization"]).toBeUndefined();
  });
  it("is stored encrypted, never in clear text, and stays in memory only without a keychain", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mylai-vault-"));
    const keychain = {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (text: string) => Buffer.from([...Buffer.from(text)].map((b) => b ^ 0x5a)),
      decryptStringAsync: async (data: Buffer) => ({ result: Buffer.from([...data].map((b) => b ^ 0x5a)).toString(), shouldReEncrypt: false }),
    };
    const vault = new TokenVault(dir, keychain, "trainer-key.bin");
    expect(await vault.status()).toEqual({ set: false, persisted: false, encryption: true });
    await vault.set(`  ${KEY}  `);
    expect(readdirSync(dir)).toEqual(["trainer-key.bin"]);
    expect(readFileSync(vault.file).includes(KEY)).toBe(false);
    expect(await vault.read()).toBe(KEY);
    expect((await vault.status()).persisted).toBe(true);
    await vault.clear();
    expect(readdirSync(dir)).toEqual([]);
    expect(await vault.read()).toBeNull();

    const noKeychain = new TokenVault(dir, { isAsyncEncryptionAvailable: async () => false }, "trainer-key.bin");
    await noKeychain.set(KEY);
    expect(readdirSync(dir)).toEqual([]);
    expect(await noKeychain.status()).toEqual({ set: true, persisted: false, encryption: false });
    expect(await noKeychain.read()).toBe(KEY);
  });
});

describe("Training service key in the interface", () => {
  it("in the desktop app the interface never passes the key: the main process adds it", async () => {
    const request = vi.fn(async () => ({ ok: true, status: 200, data: { id: "job1" } }));
    window.mylai = { trainer: { request } } as unknown as DesktopBridge;
    await startJob("http://127.0.0.1:8090", { steps: 1 }, [{ text: "a" }], { key: KEY });
    expect(JSON.stringify(request.mock.calls)).not.toContain(KEY);
  });
  it("reports a refused key (401) and a refused origin or address (403) as such", async () => {
    for (const [status, expected] of [[401, "unauthorized"], [403, "forbidden"], [500, "http"]] as const) {
      window.mylai = { trainer: { request: async () => ({ ok: false, status, data: null }) } } as unknown as DesktopBridge;
      expect(await code(startJob("http://127.0.0.1:8090", {}, [{ text: "a" }]))).toBe(expected);
      expect(await code(getJob("http://127.0.0.1:8090", "job1"))).toBe(expected);
      expect(await code(stopJob("http://127.0.0.1:8090", "job1"))).toBe(expected);
    }
    window.mylai = { trainer: { request: async () => { throw new Error("Error invoking remote method 'mylai:trainer.request': Error: insecure-key"); } } } as unknown as DesktopBridge;
    expect(await code(getJob("http://10.0.0.5:8090", "job1"))).toBe("insecure-key");
  });
  it("in the browser preview sends the key only to a safe address, and maps 401 and 403", async () => {
    const calls = stubFetch(401, { error: "service key missing or wrong" });
    expect(await code(getJob("http://127.0.0.1:8090", "job1", KEY))).toBe("unauthorized");
    expect(calls[0]?.init.headers["authorization"]).toBe("Bearer " + KEY);
    expect(await code(getJob("http://10.0.0.5:8090", "job1", KEY))).toBe("insecure-key");
    expect(calls).toHaveLength(1);
    stubFetch(403, { error: "origin not allowed" });
    expect(await code(stopJob("http://127.0.0.1:8090", "job1", KEY))).toBe("forbidden");
  });
  it("explains 401 and 403 in Italian and in English", () => {
    const [it401, en401] = trainerErrorText("unauthorized", "http://127.0.0.1:8090");
    expect(it401).toMatch(/401/);
    expect(it401).toMatch(/Chiave del servizio/);
    expect(en401).toMatch(/401/);
    expect(en401).toMatch(/Service key/);
    const [it403, en403] = trainerErrorText("forbidden", "http://127.0.0.1:8090");
    expect(it403).toMatch(/403/);
    expect(it403).toMatch(/--allow-host/);
    expect(en403).toMatch(/403/);
    expect(en403).toMatch(/--allow-origin/);
    expect(it401).not.toBe(en401);
  });

  it("reaches the comparison routes with the key and refuses any other path", async () => {
    const calls = stubFetch();
    await trainerRequest({ base: "http://127.0.0.1:8090", method: "POST", path: "/compare", body: { job: "j", questions: ["q"] }, key: KEY });
    await trainerRequest({ base: "http://127.0.0.1:8090", path: "/compare/abc", key: KEY });
    await trainerRequest({ base: "http://127.0.0.1:8090", method: "POST", path: "/compare/abc/stop", key: KEY });
    expect(calls.map((c) => c.url.replace("http://127.0.0.1:8090", ""))).toEqual(["/compare", "/compare/abc", "/compare/abc/stop"]);
    expect(calls.every((c) => c.init.headers["authorization"] === "Bearer " + KEY)).toBe(true);
    for (const path of ["/compare/../train", "/compare/a/b/stop", "/compared", "/admin", "/compare?x=1"]) {
      await expect(trainerRequest({ base: "http://127.0.0.1:8090", path, key: KEY })).rejects.toThrow("invalid-path");
    }
    await expect(trainerRequest({ base: "http://trainer.example.com", method: "POST", path: "/compare", body: {}, key: KEY })).rejects.toThrow("insecure-key");
    expect(calls).toHaveLength(3);
  });

  it("deletes only a job, a job's data or a comparison, with the key, and with no other method or path", async () => {
    const calls = stubFetch();
    for (const path of ["/train/job1", "/train/job1/data", "/compare/abc"]) await trainerRequest({ base: "http://127.0.0.1:8090", method: "DELETE", path, key: KEY });
    expect(calls.map((c) => [c.init.method, c.url.replace("http://127.0.0.1:8090", ""), c.init.headers["authorization"]])).toEqual([
      ["DELETE", "/train/job1", "Bearer " + KEY], ["DELETE", "/train/job1/data", "Bearer " + KEY], ["DELETE", "/compare/abc", "Bearer " + KEY],
    ]);
    for (const path of ["/train", "/compare", "/health", "/train/job1/stop", "/train/job1/data/x", "/compare/abc/data", "/train/../x", "/train/job1?keep=1", "/"]) {
      await expect(trainerRequest({ base: "http://127.0.0.1:8090", method: "DELETE", path, key: KEY })).rejects.toThrow("invalid-path");
    }
    for (const method of ["PUT", "PATCH", "delete", "TRACE"]) {
      await expect(trainerRequest({ base: "http://127.0.0.1:8090", method, path: "/train/job1", key: KEY })).rejects.toThrow("invalid-method");
    }
    // Reading or stopping cannot be turned into a deletion path.
    await expect(trainerRequest({ base: "http://127.0.0.1:8090", method: "GET", path: "/train/job1/data", key: KEY })).rejects.toThrow("invalid-path");
    await expect(trainerRequest({ base: "http://trainer.example.com", method: "DELETE", path: "/train/job1", key: KEY })).rejects.toThrow("insecure-key");
    expect(calls).toHaveLength(3);
  });
});
