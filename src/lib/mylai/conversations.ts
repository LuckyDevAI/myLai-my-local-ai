/**
 * Saved conversations. They live only on this computer and nothing is sent anywhere.
 *
 * On disk they are encrypted: the desktop app keeps one file per conversation (with the text of
 * its attachments), encrypted with a key that the system keychain protects and that never reaches
 * the interface (electron/lib/chat-vault.cjs). Where that protection is missing nothing is
 * written: chats last until the app closes, and the page says so.
 *
 * Versions up to 0.2.0 kept them in clear text in the app's browser database (IndexedDB). That
 * database is only read now: its conversations are moved into the encrypted files, checked, and
 * then the database is erased. When they cannot be encrypted they are left where they are, and
 * shown as "still in clear text" until the user deletes them.
 *
 * All writes go through one queue, so a save that is still running can never bring back a
 * conversation that was deleted after it.
 */
import type { ChatBubble } from "./chat-context";
import { desktop, type DesktopBridge } from "./desktop";

export interface Conversation { id: string; title: string; titleEdited: boolean; createdAt: number; updatedAt: number; messages: ChatBubble[]; kind?: "project"; projectId?: string }

/** Folder records use the same encrypted vault as chats; their names never enter filenames. */
export const chatRecords = (list: Conversation[]) => list.filter((c) => c.kind !== "project");
export const projectRecords = (list: Conversation[]) => list.filter((c) => c.kind === "project");
/** A missing/unreadable folder must never hide a readable conversation. */
export const chatsInProject = (list: Conversation[], projects: Conversation[], id: string | null) =>
  chatRecords(list).filter((c) => id ? c.projectId === id : !projects.some((p) => p.id === c.projectId));

export function titleFrom(text: string, firstFile?: string): string {
  const line = text.trim().split("\n")[0]?.replace(/\s+/g, " ").trim() ?? "";
  const base = line || firstFile || "";
  return base.length > 60 ? base.slice(0, 57).trimEnd() + "…" : base;
}

export const sortConversations = (list: Conversation[]) => [...list].sort((a, b) => b.updatedAt - a.updatedAt);

export const exportFileName = (title: string) => (title.replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "chat") + ".md";

/** The conversation as a Markdown file. Attached files are listed by name: their text is not copied. */
export function conversationToMarkdown(conv: Conversation, labels: { you: string; assistant: string; attachments: string; simulated: string; untitled: string; exported: string; tools?: string }, lang = "it"): string {
  const out = [`# ${conv.title || labels.untitled}`, "", `_${labels.exported}: ${new Date(conv.updatedAt).toLocaleString(lang)}_`, ""];
  for (const m of conv.messages) {
    out.push(`## ${m.role === "user" ? labels.you : labels.assistant}${m.stats?.sim ? ` (${labels.simulated})` : ""}`, "");
    // Tool requests are listed by name and outcome: their arguments and results are not copied.
    if (m.tools?.length) out.push(`${labels.tools ?? "Tools"}: ${m.tools.map((t) => "`" + `${t.server} · ${t.tool} (${t.status})`.replace(/`/g, "'") + "`").join(", ")}`, "");
    if (m.content.trim()) out.push(m.content.trim(), "");
    if (m.docs?.length) out.push(`${labels.attachments}: ${m.docs.map((d) => "`" + d.name.replace(/`/g, "'") + "`").join(", ")}`, "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

// ---------------------------------------------------------------- the old clear-text database (read and erased, never written)
const DB = "mylai-chats";
const STORE = "conversations";

/** Opens the old database only when it is there: opening a missing one would create it. */
async function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return null;
  if (typeof indexedDB.databases === "function" && !(await indexedDB.databases()).some((d) => d.name === DB)) return null;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB);
    let created = false;
    // Where the list of databases is not available and this one did not exist: undo its creation.
    request.onupgradeneeded = () => {
      created = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => (created ? resolve(null) : reject(request.error ?? new Error("indexeddb")));
    request.onblocked = () => reject(new Error("indexeddb-blocked"));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  if (!db.objectStoreNames.contains(STORE)) {
    db.close();
    return undefined;
  }
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = work(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(request ? request.result : undefined);
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("indexeddb"));
    };
  });
}

const isConversation = (value: unknown): value is Conversation => {
  const c = value as Conversation | null;
  return Boolean(c && typeof c.id === "string" && typeof c.title === "string" && Array.isArray(c.messages));
};

const readPlain = async () => ((await run<unknown[]>("readonly", (store) => store.getAll())) ?? []).filter(isConversation);

function deletePlainDb(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return resolve();
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("indexeddb"));
    request.onblocked = () => reject(new Error("indexeddb-blocked"));
  });
}

// ---------------------------------------------------------------- storage
export type StorageReason = "no-keychain" | "basic-text" | "key-unreadable" | "no-desktop" | null;
export interface StorageState {
  /** encrypted: chats are saved, encrypted. unavailable: nothing is saved. locked: the key cannot be read, nothing is saved or changed. */
  mode: "encrypted" | "unavailable" | "locked";
  reason: StorageReason;
  /** Encrypted chats on disk that cannot be read (lost key, damaged file). Never overwritten. */
  unreadable: number;
  /** Chats of an earlier version still on disk in clear text. */
  plain: number;
  /** Clear-text chats encrypted during this load (their clear copies are gone when `plain` is 0). */
  migrated: number;
}

export interface ConversationStorage {
  load(): Promise<{ list: Conversation[]; state: StorageState }>;
  /** Resolves false when nothing was written because chats are not being saved. */
  put(conv: Conversation): Promise<boolean>;
  remove(ids: string[]): Promise<void>;
  /** Erases the clear-text chats of an earlier version. */
  deletePlain(): Promise<void>;
  /** Both are confirmed by the user in a window of the desktop app; false when nothing was done. Load again afterwards. */
  useNewKey(): Promise<boolean>;
  deleteUnreadable(): Promise<boolean>;
}

type ChatsBridge = DesktopBridge["chats"];

/** Every operation waits for the previous one, in the order it was asked. `bridge`: the desktop app's encrypted store (null in a browser). */
export function conversationStorage(bridge: ChatsBridge | null = desktop()?.chats ?? null): ConversationStorage {
  let queue: Promise<unknown> = Promise.resolve();
  let mode: StorageState["mode"] = "unavailable";
  /** Ids that still have a clear-text copy. */
  let plainIds = new Set<string>();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };
  const erasePlain = async () => {
    await deletePlainDb();
    // The database engine keeps deleted records in its files for a while: the desktop app removes the files.
    await bridge?.purgeLegacy().catch(() => {});
    plainIds = new Set();
  };

  const load = async (): Promise<{ list: Conversation[]; state: StorageState }> => {
    const plain = await readPlain().catch(() => [] as Conversation[]);
    plainIds = new Set(plain.map((c) => c.id));
    if (!bridge) {
      mode = "unavailable";
      return { list: plain, state: { mode, reason: "no-desktop", unreadable: 0, plain: plain.length, migrated: 0 } };
    }
    const saved = await bridge.list();
    mode = saved.mode;
    if (saved.mode !== "encrypted") return { list: plain, state: { mode, reason: saved.reason, unreadable: saved.files, plain: plain.length, migrated: 0 } };
    const byId = new Map(saved.conversations.filter(isConversation).map((c) => [c.id, c]));
    let migrated = 0;
    let failed = 0;
    for (const conv of plain) {
      const have = byId.get(conv.id);
      // Already moved by an earlier start that was interrupted before the clear copy was erased.
      if (have && have.updatedAt >= conv.updatedAt) continue;
      try {
        await bridge.put(conv);
        byId.set(conv.id, conv);
        migrated++;
      } catch {
        failed++;
        if (!have) byId.set(conv.id, conv); // still shown: its clear copy stays on disk
      }
    }
    let left = plain.length;
    if (plain.length && failed === 0) {
      // The clear copies go only once every one of them has been read back from the encrypted files.
      try {
        const check = await bridge.list();
        const ids = new Set(check.conversations.filter(isConversation).map((c) => c.id));
        if (plain.every((c) => ids.has(c.id))) {
          await erasePlain();
          left = 0;
        }
      } catch {
        left = plain.length;
      }
    }
    return { list: [...byId.values()], state: { mode, reason: null, unreadable: saved.unreadable, plain: left, migrated } };
  };

  return {
    load: () => enqueue(load),
    put: (conv) => enqueue(async () => {
      if (mode !== "encrypted" || !bridge) return false;
      await bridge.put(conv);
      return true;
    }),
    remove: (ids) => enqueue(async () => {
      if (mode === "encrypted" && bridge) await bridge.remove(ids);
      // A deleted chat must not survive in the clear-text database either.
      const old = ids.filter((id) => plainIds.has(id));
      if (old.length) {
        await run("readwrite", (store) => { for (const id of old) store.delete(id); });
        for (const id of old) plainIds.delete(id);
        if (!plainIds.size) await erasePlain().catch(() => {});
      }
    }),
    deletePlain: () => enqueue(erasePlain),
    useNewKey: () => enqueue(async () => (bridge ? (await bridge.resetKey()).mode === "encrypted" : false)),
    deleteUnreadable: () => enqueue(async () => (bridge ? (await bridge.removeUnreadable()) >= 0 : false)),
  };
}
