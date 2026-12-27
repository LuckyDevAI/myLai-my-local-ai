import "fake-indexeddb/auto";
import type { ReactNode } from "react";
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "@/components/mylai/store";
import { ChatView } from "@/components/mylai/views/ChatView";
import { I18nProvider } from "@/lib/i18n";
import { conversationStorage, type Conversation } from "@/lib/mylai/conversations";
import type { DesktopBridge } from "@/lib/mylai/desktop";
import { ChatVault, chatsBridge, filesUnder, keychain, tempDir } from "./helpers-chat-vault";

const desk = vi.hoisted(() => ({ bridge: null as DesktopBridge["chats"] | null }));
vi.mock("@/lib/mylai/conversations", async (original) => {
  const real = await original<typeof import("@/lib/mylai/conversations")>();
  return { ...real, conversationStorage: (bridge?: DesktopBridge["chats"] | null) => real.conversationStorage(bridge === undefined ? desk.bridge : bridge) };
});
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }));
vi.mock("@/components/mylai/VoiceInput", () => ({ VoiceInput: () => null }));

const SECRET = "CODICE-RISERVATO-7731";
const conv = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id, title: "Titolo " + SECRET + " " + id, titleEdited: false, createdAt: 1, updatedAt: 10,
  messages: [{ id: "m1", role: "user", content: "Domanda " + SECRET, docs: [{ id: "d1", name: "contratto-" + SECRET + ".pdf", kind: "pdf", text: "Testo dell'allegato " + SECRET }] }, { id: "m2", role: "assistant", content: "Risposta " + SECRET }],
  ...extra,
});
const noSecret = (dir: string) => {
  for (const { file, data } of filesUnder(dir)) expect(data.includes(SECRET), file).toBe(false);
};
const code = (run: Promise<unknown>) => run.then(() => "ok", (error: unknown) => (error instanceof Error ? error.message : String(error)));

// ---- the clear-text database of versions up to 0.2.0
const DB = "mylai-chats";
const wipe = () => new Promise<void>((resolve) => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
const seedPlain = (list: Conversation[]) => new Promise<void>((resolve, reject) => {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => request.result.createObjectStore("conversations", { keyPath: "id" });
  request.onsuccess = () => {
    const tx = request.result.transaction("conversations", "readwrite");
    for (const c of list) tx.objectStore("conversations").put(c);
    tx.oncomplete = () => { request.result.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  };
  request.onerror = () => reject(request.error);
});
const plainLeft = async (): Promise<string[] | null> => {
  if (!(await indexedDB.databases()).some((d) => d.name === DB)) return null;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB);
    let created = false;
    // Erased between the two lines above: do not bring it back by looking at it.
    request.onupgradeneeded = () => { created = true; request.transaction?.abort(); };
    request.onsuccess = () => {
      const all = request.result.transaction("conversations").objectStore("conversations").getAll();
      all.onsuccess = () => { request.result.close(); resolve((all.result as Conversation[]).map((c) => c.id).sort()); };
    };
    request.onerror = () => (created ? resolve(null) : reject(request.error));
  });
};

beforeEach(wipe);

describe("Chats on disk: the encrypted store of the desktop app", () => {
  it("writes nothing readable: not the title, the messages, the attachment text or its name, and not the key", async () => {
    const dir = tempDir();
    const vault = new ChatVault({ dir, safeStorage: keychain() });
    expect(await vault.status()).toEqual({ mode: "encrypted", reason: null, files: 0 });
    await vault.put(conv("a"));
    await vault.put(conv("b", { updatedAt: 20 }));
    expect(readdirSync(join(dir, "chats")).sort()).toEqual(["a.mlc", "b.mlc"]);
    noSecret(dir);
    // The key file is what the keychain returned, not the key: the stand-in keychain's own output starts with "K1".
    const keyFile = readFileSync(vault.keyFile);
    expect(keyFile.subarray(0, 2).toString()).toBe("K1");
    expect(keyFile.toString("latin1")).not.toMatch(/"key"/);
    if (process.platform !== "win32") {
      expect(statSync(vault.keyFile).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, "chats", "a.mlc")).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, "chats")).mode & 0o777).toBe(0o700);
    }
    // Two saves of the same conversation do not produce the same bytes.
    const first = readFileSync(join(dir, "chats", "a.mlc"));
    await vault.put(conv("a"));
    expect(readFileSync(join(dir, "chats", "a.mlc")).equals(first)).toBe(false);
    // After a restart (a new process, the same keychain) everything is back.
    const again = new ChatVault({ dir, safeStorage: keychain() });
    const list = await again.list();
    expect(list).toMatchObject({ mode: "encrypted", unreadable: 0, files: 2 });
    expect((list.conversations as Conversation[]).sort((x, y) => x.id.localeCompare(y.id))).toEqual([conv("a"), conv("b", { updatedAt: 20 })]);
    expect(await again.remove(["a", "../b", "missing"])).toBe(1);
    expect(readdirSync(join(dir, "chats"))).toEqual(["b.mlc"]);
    expect(await code(again.put({ ...conv("x"), id: "../escape" }))).toBe("chat-invalid");
  });

  it("syncs the temporary file before renaming it, then syncs its folder, for the key and every chat", async () => {
    const dir = tempDir();
    const fds = new Map<number, string>();
    const events: string[] = [];
    const original = { open: fs.openSync, fsync: fs.fsyncSync, close: fs.closeSync, rename: fs.renameSync };
    const label = (fd: number) => fds.get(fd) ?? `fd ${fd}`;
    vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      const requested = String(file);
      // Windows cannot open a directory: use a real file as the descriptor, keeping the requested name in the trace.
      const actual = process.platform === "win32" && (requested === dir || requested === join(dir, "chats")) ? join(dir, "chat-key.bin") : file;
      // The stand-in is opened for writing: Windows refuses to sync a handle that is read-only.
      const fd = original.open(actual, actual === file ? flags : "r+", mode);
      fds.set(fd, requested);
      return fd;
    });
    vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => { events.push(`fsync:${label(fd)}`); original.fsync(fd); });
    vi.spyOn(fs, "closeSync").mockImplementation((fd) => { events.push(`close:${label(fd)}`); original.close(fd); });
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { events.push(`rename:${String(from)}->${String(to)}`); original.rename(from, to); });
    try {
      const vault = new ChatVault({ dir, safeStorage: keychain() });
      await vault.status();
      await vault.put(conv("a"));
      const key = vault.keyFile;
      const chat = join(dir, "chats", "a.mlc");
      expect(events.filter((event) => event.startsWith("fsync:") || event.startsWith("rename:"))).toEqual([
        `fsync:${key}.tmp`, `rename:${key}.tmp->${key}`, `fsync:${dir}`,
        `fsync:${chat}.tmp`, `rename:${chat}.tmp->${chat}`, `fsync:${join(dir, "chats")}`,
      ]);
      // Both file descriptors are closed before either rename.
      const keyRename = events.indexOf(`rename:${key}.tmp->${key}`);
      const chatRename = events.indexOf(`rename:${chat}.tmp->${chat}`);
      expect(events.indexOf(`close:${key}.tmp`)).toBeLessThan(keyRename);
      expect(events.indexOf(`close:${chat}.tmp`)).toBeLessThan(chatRename);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("writes nothing at all where the keychain cannot protect the key, and says why", async () => {
    const cases: [object | null, string, string][] = [
      [null, "linux", "no-keychain"],
      [{ ...keychain(), isAsyncEncryptionAvailable: async () => false }, "win32", "no-keychain"],
      [{ ...keychain(), isAsyncEncryptionAvailable: async () => { throw new Error("no"); } }, "darwin", "no-keychain"],
      [keychain(0x5a, "basic_text"), "linux", "basic-text"],
      [keychain(0x5a, "unknown"), "linux", "basic-text"],
    ];
    for (const [safeStorage, platform, reason] of cases) {
      const dir = tempDir();
      const vault = new ChatVault({ dir, safeStorage, platform });
      expect(await vault.status()).toEqual({ mode: "unavailable", reason, files: 0 });
      expect(await code(vault.put(conv("a")))).toBe("chat-not-encrypted");
      expect(await vault.list()).toMatchObject({ mode: "unavailable", conversations: [] });
      expect(readdirSync(dir)).toEqual([]);
    }
    // "basic_text" is a Linux matter only: elsewhere the name is not consulted.
    // (Asked without writing a key, so the answer does not depend on the system running the test.)
    for (const platform of ["darwin", "win32"]) {
      expect(await new ChatVault({ dir: tempDir(), safeStorage: keychain(0x5a, "basic_text"), platform }).protection()).toEqual({ ok: true, reason: null });
    }
    if (process.platform !== "win32") expect(await new ChatVault({ dir: tempDir(), safeStorage: keychain(0x5a, "basic_text"), platform: "darwin" }).status()).toMatchObject({ mode: "encrypted" });
  });

  it("a key that cannot be read locks the chats: nothing is overwritten, and a new key is used only on request", async () => {
    const dir = tempDir();
    await new ChatVault({ dir, safeStorage: keychain() }).put(conv("a"));
    const keyBefore = readFileSync(join(dir, "chat-key.bin"));
    const chatBefore = readFileSync(join(dir, "chats", "a.mlc"));
    // The system keychain changed (another user profile, a reinstalled system): the key file no longer opens.
    const vault = new ChatVault({ dir, safeStorage: keychain(0x33) });
    expect(await vault.status()).toEqual({ mode: "locked", reason: "key-unreadable", files: 1 });
    expect(await vault.list()).toMatchObject({ mode: "locked", conversations: [], unreadable: 1 });
    expect(await code(vault.put(conv("b")))).toBe("chat-locked");
    expect(await code(vault.put(conv("a")))).toBe("chat-locked");
    expect(await code(vault.remove(["a"]))).toBe("chat-locked");
    expect(await code(vault.removeUnreadable())).toBe("chat-locked");
    expect(readFileSync(join(dir, "chat-key.bin")).equals(keyBefore)).toBe(true);
    expect(readFileSync(join(dir, "chats", "a.mlc")).equals(chatBefore)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(["chat-key.bin", "chats"]);
    // With the right keychain back, nothing was lost.
    expect(((await new ChatVault({ dir, safeStorage: keychain() }).list()).conversations as Conversation[])[0]).toEqual(conv("a"));

    // The user asks for a new key: the old key file is kept under another name, the old chat is left as it is.
    expect(await vault.resetKey()).toMatchObject({ mode: "encrypted", files: 1 });
    const kept = readdirSync(dir).filter((name) => name.startsWith("chat-key.unreadable-"));
    expect(kept).toHaveLength(1);
    expect(readFileSync(join(dir, kept[0]!)).equals(keyBefore)).toBe(true);
    expect(await vault.list()).toMatchObject({ mode: "encrypted", conversations: [], unreadable: 1 });
    // A new chat is saved; one with the id of the unreadable file is refused, and deleting by id does not touch it.
    await vault.put(conv("b"));
    expect(await code(vault.put(conv("a")))).toBe("chat-unreadable-exists");
    expect(await vault.remove(["a", "b"])).toBe(1);
    expect(readFileSync(join(dir, "chats", "a.mlc")).equals(chatBefore)).toBe(true);
    // Only the explicit request removes it.
    expect(await vault.removeUnreadable()).toBe(1);
    expect(readdirSync(join(dir, "chats"))).toEqual([]);
  });

  it("a damaged or swapped file is reported and kept, and a lost key file does not take the chats with it", async () => {
    const dir = tempDir();
    const vault = new ChatVault({ dir, safeStorage: keychain() });
    for (const id of ["a", "b", "c"]) await vault.put(conv(id));
    const file = (id: string) => join(dir, "chats", id + ".mlc");
    const damaged = readFileSync(file("a"));
    damaged[damaged.length - 3] = damaged[damaged.length - 3]! ^ 0xff;
    writeFileSync(file("a"), damaged);
    writeFileSync(file("b"), readFileSync(file("c"))); // a valid file under another name
    writeFileSync(file("short"), "x");
    const fresh = new ChatVault({ dir, safeStorage: keychain() });
    const list = await fresh.list();
    expect((list.conversations as Conversation[]).map((c) => c.id)).toEqual(["c"]);
    expect(list.unreadable).toBe(3);
    expect(await code(fresh.put(conv("a")))).toBe("chat-unreadable-exists");
    expect(readFileSync(file("a")).equals(damaged)).toBe(true);

    // The key file is gone (deleted by hand, a partial backup): a new key is made, the old chats stay, unreadable.
    const lost = tempDir();
    await new ChatVault({ dir: lost, safeStorage: keychain() }).put(conv("a"));
    const before = readFileSync(join(lost, "chats", "a.mlc"));
    renameSync(join(lost, "chat-key.bin"), join(lost, "elsewhere.bin"));
    const next = new ChatVault({ dir: lost, safeStorage: keychain() });
    expect(await next.list()).toMatchObject({ mode: "encrypted", conversations: [], unreadable: 1 });
    await next.put(conv("b"));
    expect(readFileSync(join(lost, "chats", "a.mlc")).equals(before)).toBe(true);
  });
});

describe("Chats saved in clear text by an earlier version", () => {
  it("are encrypted without losing any, checked, and only then erased", async () => {
    const dir = tempDir();
    const purged = { count: 0 };
    const bridge = chatsBridge(new ChatVault({ dir, safeStorage: keychain() }), purged);
    const old = [conv("a"), conv("b", { updatedAt: 30 }), conv("c", { messages: [] })];
    await seedPlain(old);
    const { list, state } = await conversationStorage(bridge).load();
    expect(list.sort((x, y) => x.id.localeCompare(y.id))).toEqual(old);
    expect(state).toEqual({ mode: "encrypted", reason: null, unreadable: 0, plain: 0, migrated: 3 });
    expect(await plainLeft()).toBeNull(); // the clear-text database is gone…
    expect(purged.count).toBe(1); // …and the desktop app was asked to remove its files
    expect(readdirSync(join(dir, "chats")).sort()).toEqual(["a.mlc", "b.mlc", "c.mlc"]);
    noSecret(dir);
    // The next start finds them encrypted and has nothing left to move.
    const again = await conversationStorage(bridge).load();
    expect(again.state).toMatchObject({ migrated: 0, plain: 0 });
    expect(again.list).toHaveLength(3);
  });

  it("stay where they are when one cannot be encrypted, and the move completes at the next start", async () => {
    const dir = tempDir();
    const purged = { count: 0 };
    const real = chatsBridge(new ChatVault({ dir, safeStorage: keychain() }), purged);
    await seedPlain([conv("a"), conv("b")]);
    const failing: DesktopBridge["chats"] = { ...real, put: async (c) => { if ((c as Conversation).id === "b") throw new Error("disk full"); return real.put(c); } };
    const first = await conversationStorage(failing).load();
    expect(first.list.map((c) => c.id).sort()).toEqual(["a", "b"]); // both still on screen
    expect(first.state).toMatchObject({ mode: "encrypted", plain: 2, migrated: 1 });
    expect(await plainLeft()).toEqual(["a", "b"]); // nothing erased
    expect(purged.count).toBe(0);
    const second = await conversationStorage(real).load();
    expect(second.state).toMatchObject({ plain: 0, migrated: 1 });
    expect(await plainLeft()).toBeNull();
    expect(second.list.map((c) => c.id).sort()).toEqual(["a", "b"]);
  });

  // Which sync fails, under which system's rules. The folder sync is skipped by design on Windows, so there the
  // one that must block is the temporary file's; on the other systems both must.
  it.each([
    ["the folder", "linux", 0],
    ["the temporary file", "linux", 2],
    ["the temporary file", "win32", 2],
  ] as const)("an fsync error on %s (%s rules) leaves every clear-text copy in place", async (what, platform, movedLater) => {
    const dir = tempDir();
    const purged = { count: 0 };
    const bridge = chatsBridge(new ChatVault({ dir, safeStorage: keychain(), platform }), purged);
    await seedPlain([conv("a"), conv("b")]);
    const fds = new Map<number, string>();
    const original = { open: fs.openSync, fsync: fs.fsyncSync };
    let diskFails = true;
    vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      const requested = String(file);
      // Windows cannot sync a directory: use a real file as the descriptor, keeping the requested name in the trace.
      const actual = process.platform === "win32" && (requested === dir || requested === join(dir, "chats")) ? join(dir, "chat-key.bin") : file;
      // The stand-in is opened for writing: Windows refuses to sync a handle that is read-only.
      const fd = original.open(actual, actual === file ? flags : "r+", mode);
      fds.set(fd, requested);
      return fd;
    });
    vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
      const name = fds.get(fd) ?? "";
      if (diskFails && (what === "the folder" ? name === join(dir, "chats") : name.startsWith(join(dir, "chats")) && name.endsWith(".tmp"))) throw new Error("power loss: sync failed");
      original.fsync(fd);
    });
    try {
      const first = await conversationStorage(bridge).load();
      expect(first.list.map((c) => c.id).sort()).toEqual(["a", "b"]);
      expect(first.state).toMatchObject({ plain: 2, migrated: 0 });
      expect(await plainLeft()).toEqual(["a", "b"]);
      expect(purged.count).toBe(0);
      // Recover the disk, but keep directory handles simulated for Linux rules on Windows.
      diskFails = false;
      const second = await conversationStorage(bridge).load();
      expect(second.state).toMatchObject({ plain: 0, migrated: movedLater });
      expect(await plainLeft()).toBeNull();
      expect(purged.count).toBe(1);
      expect(second.list.map((c) => c.id).sort()).toEqual(["a", "b"]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("on Windows a folder that cannot be synced is tolerated, but a file that cannot be synced still fails the write", async () => {
    const dir = tempDir();
    const vault = new ChatVault({ dir, safeStorage: keychain(), platform: "win32" });
    const fds = new Map<number, string>();
    const original = { open: fs.openSync, fsync: fs.fsyncSync };
    let failFiles = false;
    vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      const fd = original.open(file, flags, mode);
      fds.set(fd, String(file));
      return fd;
    });
    vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
      const name = fds.get(fd) ?? "";
      // What Windows answers for a folder.
      if (name === dir || name === join(dir, "chats")) throw Object.assign(new Error("EPERM: operation not permitted, fsync"), { code: "EPERM" });
      if (failFiles && name.endsWith(".tmp")) throw new Error("disk error");
      original.fsync(fd);
    });
    try {
      await vault.put(conv("a"));
      expect(readdirSync(join(dir, "chats"))).toEqual(["a.mlc"]);
      failFiles = true;
      expect(await code(vault.put(conv("b")))).not.toBe("ok");
      expect(readdirSync(join(dir, "chats")).filter((name) => name.endsWith(".mlc"))).toEqual(["a.mlc"]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("an interrupted move does not replace a newer encrypted copy with the older clear one", async () => {
    const bridge = chatsBridge(new ChatVault({ dir: tempDir(), safeStorage: keychain() }));
    await bridge.put(conv("a", { title: "più recente", updatedAt: 99 }));
    await seedPlain([conv("a", { title: "vecchia", updatedAt: 10 })]);
    const { list, state } = await conversationStorage(bridge).load();
    expect(list.map((c) => c.title)).toEqual(["più recente"]);
    expect(state).toMatchObject({ plain: 0, migrated: 0 });
    expect(await plainLeft()).toBeNull();
  });

  it("where encryption is missing they are shown, never rewritten, and erased only when the user asks", async () => {
    for (const bridge of [chatsBridge(new ChatVault({ dir: tempDir(), safeStorage: keychain(0x5a, "basic_text"), platform: "linux" })), null]) {
      await wipe();
      await seedPlain([conv("a"), conv("b")]);
      const store = conversationStorage(bridge);
      const { list, state } = await store.load();
      expect(list.map((c) => c.id).sort()).toEqual(["a", "b"]);
      expect(state).toEqual({ mode: "unavailable", reason: bridge ? "basic-text" : "no-desktop", unreadable: 0, plain: 2, migrated: 0 });
      // A new chat and a change to an old one are not written anywhere.
      expect(await store.put(conv("new"))).toBe(false);
      expect(await store.put(conv("a", { title: "cambiata" }))).toBe(false);
      expect(await plainLeft()).toEqual(["a", "b"]);
      // Deleting one chat removes its clear copy; deleting the copies removes the database.
      await store.remove(["a"]);
      expect(await plainLeft()).toEqual(["b"]);
      await store.deletePlain();
      expect(await plainLeft()).toBeNull();
    }
  });

  it("with the key locked they are left alone and nothing is created", async () => {
    const dir = tempDir();
    await new ChatVault({ dir, safeStorage: keychain() }).put(conv("z"));
    await seedPlain([conv("a")]);
    const { list, state } = await conversationStorage(chatsBridge(new ChatVault({ dir, safeStorage: keychain(0x33) }))).load();
    expect(state).toEqual({ mode: "locked", reason: "key-unreadable", unreadable: 1, plain: 1, migrated: 0 });
    expect(list.map((c) => c.id)).toEqual(["a"]);
    expect(await plainLeft()).toEqual(["a"]);
    expect(readdirSync(join(dir, "chats"))).toEqual(["z.mlc"]);
  });
});

// ---------------------------------------------------------------- what the Chat page says
function Harness() {
  const app = useApp();
  return <><button type="button" onClick={() => void app.startEngine()}>start engine ({app.cfg.mode}{app.chatsReady ? ", ready" : ""})</button><ChatView /></>;
}
let sent: { messages: { role: string; content: string }[] }[] = [];
async function openChat(cfg: Record<string, unknown> = {}) {
  sent = [];
  localStorage.setItem("mylai.lang", "it");
  localStorage.setItem("mylai.cfg", JSON.stringify({ mode: "live", liveBase: "http://127.0.0.1:8000/v1", ...cfg }));
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: "test-model" }] }));
    sent.push(JSON.parse(String(init?.body)));
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Fatto." } }] })}\n\ndata: [DONE]\n\n`);
  });
  render(<I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "start engine (live, ready)" }));
  await screen.findByText("Scrivi un messaggio per iniziare.");
}
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Messaggio" });
const side = () => screen.getByRole("complementary", { name: "Conversazioni salvate" });
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); desk.bridge = null; });

describe("Chat page: how the chats are protected is always on screen", () => {
  it("says the chats are encrypted, saves what is written, and after a restart shows it again from files without clear text", async () => {
    const dir = tempDir();
    desk.bridge = chatsBridge(new ChatVault({ dir, safeStorage: keychain() }));
    await openChat();
    expect(within(side()).getByText(/cifrate: la chiave è custodita dal portachiavi di sistema/)).toBeInTheDocument();
    expect(within(side()).queryByRole("alert")).toBeNull();
    fireEvent.change(field(), { target: { value: "Domanda " + SECRET } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await screen.findByText("Fatto.");
    await waitFor(() => expect(readdirSync(join(dir, "chats"))).toHaveLength(1));
    await waitFor(async () => expect(((await desk.bridge!.list()).conversations as Conversation[])[0]?.messages[1]?.content).toBe("Fatto."));
    noSecret(dir);
    cleanup();
    await openChat();
    fireEvent.click(await within(side()).findByText("Domanda " + SECRET));
    expect(await screen.findByText("Fatto.")).toBeInTheDocument();
  });

  it("moves the clear-text chats of an earlier version and says so", async () => {
    const dir = tempDir();
    desk.bridge = chatsBridge(new ChatVault({ dir, safeStorage: keychain() }));
    await seedPlain([conv("a", { title: "Vecchia chat" })]);
    await openChat();
    expect(await within(side()).findByText("Vecchia chat")).toBeInTheDocument();
    expect(within(side()).getByRole("status").textContent).toMatch(/1 chat salvate in chiaro da una versione precedente sono state cifrate; le copie in chiaro sono state eliminate/);
    expect(await plainLeft()).toBeNull();
    noSecret(dir);
  });

  it("without a keychain it says clearly that chats are not saved, writes nothing, and erases old clear copies only after a confirmation", async () => {
    const dir = tempDir();
    desk.bridge = chatsBridge(new ChatVault({ dir, safeStorage: keychain(0x5a, "basic_text"), platform: "linux" }));
    await seedPlain([conv("a", { title: "Vecchia chat" })]);
    await openChat();
    const alert = within(side()).getByRole("alert");
    expect(alert.textContent).toMatch(/Le chat non vengono salvate\./);
    expect(alert.textContent).toMatch(/GNOME Keyring o KWallet/);
    expect(alert.textContent).toMatch(/non le scrive in chiaro sul disco/);
    expect(alert.textContent).toMatch(/1 chat salvate da una versione precedente sono ancora sul disco in chiaro/);
    fireEvent.change(field(), { target: { value: "Nuova domanda " + SECRET } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await screen.findByText("Fatto.");
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(readdirSync(dir)).toEqual([]); // nothing encrypted with a worthless key…
    expect(await plainLeft()).toEqual(["a"]); // …and nothing added in clear text
    fireEvent.click(within(alert).getByRole("button", { name: "Elimina le copie in chiaro" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Annulla" }));
    expect(await plainLeft()).toEqual(["a"]);
    fireEvent.click(within(side()).getByRole("button", { name: "Elimina le copie in chiaro" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Elimina le copie in chiaro" }));
    await waitFor(async () => expect(await plainLeft()).toBeNull());
    await waitFor(() => expect(within(side()).getByRole("alert").textContent).not.toMatch(/ancora sul disco in chiaro/));
  });

  it("in the browser preview it says that encryption exists only in the desktop app", async () => {
    await openChat();
    expect(within(side()).getByRole("alert").textContent).toMatch(/Le chat non vengono salvate\..*anteprima nel browser/);
  });

  it("with an unreadable key it offers to try again or to use a new key, and leaves the saved chats untouched", async () => {
    const dir = tempDir();
    await new ChatVault({ dir, safeStorage: keychain() }).put(conv("old"));
    const before = readFileSync(join(dir, "chats", "old.mlc"));
    const vault = new ChatVault({ dir, safeStorage: keychain(0x33) });
    desk.bridge = chatsBridge(vault);
    await openChat();
    const alert = within(side()).getByRole("alert");
    expect(alert.textContent).toMatch(/La chiave delle chat non si può leggere dal portachiavi di sistema/);
    expect(alert.textContent).toMatch(/le 1 chat cifrate già salvate restano dove sono, intatte/);
    fireEvent.change(field(), { target: { value: "Durante il blocco" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await screen.findByText("Fatto.");
    fireEvent.click(within(alert).getByRole("button", { name: "Riprova" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(readdirSync(join(dir, "chats"))).toEqual(["old.mlc"]);
    // "Use a new key" (the desktop app asks for confirmation in its own window: here it is given).
    fireEvent.click(within(side()).getByRole("button", { name: "Usa una nuova chiave" }));
    await within(side()).findByText(/1 chat salvate non si possono leggere/);
    // The chat written while locked is saved now, under the new key; the old file is byte for byte the same.
    await waitFor(() => expect(readdirSync(join(dir, "chats"))).toHaveLength(2));
    expect(readFileSync(join(dir, "chats", "old.mlc")).equals(before)).toBe(true);
    expect(existsSync(join(dir, "chat-key.bin"))).toBe(true);
    mkdirSync(join(dir, "x"), { recursive: true });
  });
});
