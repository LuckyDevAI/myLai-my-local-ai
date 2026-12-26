/**
 * Saved conversations. They live only on this computer, in the browser database of the app
 * (IndexedDB): nothing is sent anywhere. All writes go through one queue, so a save that is
 * still running can never bring back a conversation that was deleted after it.
 */
import type { ChatBubble } from "./chat-context";

export interface Conversation { id: string; title: string; titleEdited: boolean; createdAt: number; updatedAt: number; messages: ChatBubble[] }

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

// ---------------------------------------------------------------- storage
const DB = "mylai-chats";
const STORE = "conversations";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no-indexeddb"));
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb"));
    request.onblocked = () => reject(new Error("indexeddb-blocked"));
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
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
      }),
  );
}

const isConversation = (value: unknown): value is Conversation => {
  const c = value as Conversation | null;
  return Boolean(c && typeof c.id === "string" && typeof c.title === "string" && Array.isArray(c.messages));
};

export interface ConversationStorage {
  loadAll(): Promise<Conversation[]>;
  put(conv: Conversation): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

/** Every operation waits for the previous one, in the order it was asked. */
export function conversationStorage(): ConversationStorage {
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };
  return {
    loadAll: () => enqueue(async () => ((await run<unknown[]>("readonly", (store) => store.getAll())) ?? []).filter(isConversation)),
    put: (conv) => enqueue(async () => void (await run("readwrite", (store) => store.put(conv)))),
    remove: (id) => enqueue(async () => void (await run("readwrite", (store) => store.delete(id)))),
    clear: () => enqueue(async () => void (await run("readwrite", (store) => store.clear()))),
  };
}
