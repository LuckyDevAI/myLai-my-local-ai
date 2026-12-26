/** The desktop app's real encrypted chat store (electron/lib/chat-vault.cjs) over a temporary folder and a stand-in keychain. */
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DesktopBridge } from "@/lib/mylai/desktop";

const require = createRequire(import.meta.url);
export interface Vault {
  keyFile: string; dir: string;
  status(): Promise<{ mode: string; reason: string | null; files: number }>;
  protection(): Promise<{ ok: boolean; reason: string | null }>;
  list(): Promise<{ mode: "encrypted" | "unavailable" | "locked"; reason: "no-keychain" | "basic-text" | "key-unreadable" | null; files: number; conversations: unknown[]; unreadable: number }>;
  put(conversation: unknown): Promise<boolean>;
  remove(ids: string[]): Promise<number>;
  removeUnreadable(): Promise<number>;
  resetKey(): Promise<{ mode: "encrypted" | "unavailable" | "locked"; reason: "no-keychain" | "basic-text" | "key-unreadable" | null; files: number }>;
}
export const { ChatVault } = require("../../electron/lib/chat-vault.cjs") as { ChatVault: new (o: { dir: string; safeStorage: object | null; platform?: string }) => Vault };

/** A keychain that really transforms the text with a secret of its own: another secret cannot open it. */
export const keychain = (secret = 0x5a, backend = "gnome_libsecret") => ({
  isAsyncEncryptionAvailable: async () => true,
  getSelectedStorageBackend: () => backend,
  encryptStringAsync: async (text: string) => Buffer.concat([Buffer.from("K1"), Buffer.from([...Buffer.from(text)].map((b) => b ^ secret))]),
  decryptStringAsync: async (data: Buffer) => {
    const result = Buffer.from([...data.subarray(2)].map((b) => b ^ secret)).toString();
    if (data.subarray(0, 2).toString() !== "K1" || !result.startsWith("{")) throw new Error("keychain: cannot decrypt");
    return { result, shouldReEncrypt: false };
  },
});
export const tempDir = () => mkdtempSync(join(tmpdir(), "mylai-chats-"));

/** Every file under a folder, as bytes: to look for text that must not be there. */
export function filesUnder(dir: string): { file: string; data: Buffer }[] {
  const out: { file: string; data: Buffer }[] = [];
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) out.push(...filesUnder(file));
    else out.push({ file, data: readFileSync(file) });
  }
  return out;
}

/** The bridge the interface gets from the desktop app, in front of a real vault. Values are copied, as across processes. */
export function chatsBridge(vault: Vault, purged: { count: number } = { count: 0 }): DesktopBridge["chats"] {
  return {
    status: async () => structuredClone(await vault.status()) as never,
    list: async () => structuredClone(await vault.list()),
    put: (conversation) => vault.put(structuredClone(conversation)),
    remove: (ids) => vault.remove(ids),
    purgeLegacy: async () => { purged.count++; return true; },
    removeUnreadable: () => vault.removeUnreadable(),
    resetKey: () => vault.resetKey(),
  };
}
