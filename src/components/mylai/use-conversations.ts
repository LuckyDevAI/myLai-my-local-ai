import { useCallback, useEffect, useRef, useState } from "react";
import { conversationStorage, type Conversation, type ConversationStorage, type StorageState } from "@/lib/mylai/conversations";

/**
 * The saved conversations, in memory and on disk (encrypted files of the desktop app, this computer only).
 *
 * Every change goes through `commit`, which updates a ref at once: a reply that is still being
 * written is addressed by conversation id and message id, so it lands in the right conversation
 * whichever one is on screen, and a save always writes the latest text.
 */
export function useConversations() {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [ready, setReady] = useState(false);
  /** How chats are protected on disk; null until the first load. Anything but "encrypted" means they are not being saved. */
  const [protection, setProtection] = useState<StorageState | null>(null);
  /** A write was refused or failed: said on the page, never ignored. */
  const [saveFailed, setSaveFailed] = useState(false);
  const ref = useRef<Conversation[]>([]);
  const storage = useRef<ConversationStorage | null>(null);
  const dirty = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commit = useCallback((change: (list: Conversation[]) => Conversation[]) => {
    ref.current = change(ref.current);
    setConvs(ref.current);
  }, []);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const ids = [...dirty.current];
    dirty.current.clear();
    for (const id of ids) {
      const conv = ref.current.find((c) => c.id === id);
      // Deleted in the meantime: nothing to write (and the delete is already queued after any earlier save).
      if (conv && storage.current) void storage.current.put(conv).catch(() => setSaveFailed(true));
    }
  }, []);

  /** Mark a conversation as changed. `now`: write at once (a new message, a finished reply); otherwise within half a second. */
  const touch = useCallback((id: string, now = false) => {
    dirty.current.add(id);
    if (now) flush();
    else timer.current ??= setTimeout(flush, 500);
  }, [flush]);

  const open = useCallback((store: ConversationStorage, alive: () => boolean) =>
    store.load().then(
      ({ list, state }) => {
        if (!alive()) return;
        storage.current = store;
        // Anything written before the load finished stays; saved conversations are added to it.
        commit((current) => [...current, ...list.filter((c) => !current.some((x) => x.id === c.id))]);
        for (const c of ref.current) if (!list.some((x) => x.id === c.id)) dirty.current.add(c.id);
        setProtection(state);
        flush();
        setReady(true);
      },
      () => {
        if (!alive()) return;
        storage.current = store;
        // The encrypted store did not answer: nothing is saved, and nothing on disk was touched.
        setProtection({ mode: "locked", reason: "key-unreadable", unreadable: 0, plain: 0, migrated: 0 });
        setReady(true);
      },
    ), [commit, flush]);

  useEffect(() => {
    let cancelled = false;
    void open(conversationStorage(), () => !cancelled);
    const onHide = () => flush();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      flush();
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [open, flush]);

  /** Read the saved chats again (after the key was replaced, or unreadable ones were deleted). */
  const reload = useCallback(() => open(storage.current ?? conversationStorage(), () => true), [open]);

  /** Erase the chats an earlier version left on disk in clear text. Those open in this session stay on screen. */
  const deletePlain = useCallback(async () => {
    const store = storage.current;
    if (!store) return;
    await store.deletePlain();
    setProtection((state) => (state ? { ...state, plain: 0 } : state));
  }, []);

  /** Both ask the user in a window of the desktop app, then read the chats again. */
  const useNewKey = useCallback(async () => {
    if (await storage.current?.useNewKey()) await reload();
  }, [reload]);
  const deleteUnreadable = useCallback(async () => {
    if (await storage.current?.deleteUnreadable()) await reload();
  }, [reload]);

  const update = useCallback((id: string, change: (conv: Conversation) => Conversation, now = false) => {
    if (!ref.current.some((c) => c.id === id)) return; // deleted: a late reply chunk must not bring it back
    commit((list) => list.map((c) => (c.id === id ? change(c) : c)));
    touch(id, now);
  }, [commit, touch]);

  const add = useCallback((conv: Conversation) => {
    commit((list) => [conv, ...list]);
    touch(conv.id, true);
  }, [commit, touch]);

  const remove = useCallback((id: string) => {
    dirty.current.delete(id);
    commit((list) => list.filter((c) => c.id !== id));
    void storage.current?.remove([id]).catch(() => setSaveFailed(true));
  }, [commit]);

  /** Deletes the chats on screen. Encrypted chats that cannot be read are not among them and stay on disk. */
  const clear = useCallback(() => {
    const ids = ref.current.map((c) => c.id);
    dirty.current.clear();
    commit(() => []);
    void storage.current?.remove(ids).catch(() => setSaveFailed(true));
  }, [commit]);

  return { convs, ref, ready, protection, saveFailed, add, update, remove, clear, flush, reload, deletePlain, useNewKey, deleteUnreadable };
}
