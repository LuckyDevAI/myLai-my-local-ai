import { useCallback, useEffect, useRef, useState } from "react";
import { conversationStorage, type Conversation, type ConversationStorage } from "@/lib/mylai/conversations";

/**
 * The saved conversations, in memory and on disk (IndexedDB, this computer only).
 *
 * Every change goes through `commit`, which updates a ref at once: a reply that is still being
 * written is addressed by conversation id and message id, so it lands in the right conversation
 * whichever one is on screen, and a save always writes the latest text.
 */
export function useConversations() {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [ready, setReady] = useState(false);
  /** false: this system cannot save (no IndexedDB): chats last until the app closes. */
  const [saved, setSaved] = useState(true);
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
      if (conv && storage.current) void storage.current.put(conv).catch(() => setSaved(false));
    }
  }, []);

  /** Mark a conversation as changed. `now`: write at once (a new message, a finished reply); otherwise within half a second. */
  const touch = useCallback((id: string, now = false) => {
    dirty.current.add(id);
    if (now) flush();
    else timer.current ??= setTimeout(flush, 500);
  }, [flush]);

  useEffect(() => {
    let cancelled = false;
    const store = conversationStorage();
    store.loadAll().then(
      (list) => {
        if (cancelled) return;
        storage.current = store;
        // Anything written before the load finished stays; saved conversations are added to it.
        commit((current) => [...current, ...list.filter((c) => !current.some((x) => x.id === c.id))]);
        for (const c of ref.current) if (!list.some((x) => x.id === c.id)) dirty.current.add(c.id);
        flush();
        setReady(true);
      },
      () => {
        if (cancelled) return;
        setSaved(false);
        setReady(true);
      },
    );
    const onHide = () => flush();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      flush();
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [commit, flush]);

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
    void storage.current?.remove(id).catch(() => setSaved(false));
  }, [commit]);

  const clear = useCallback(() => {
    dirty.current.clear();
    commit(() => []);
    void storage.current?.clear().catch(() => setSaved(false));
  }, [commit]);

  return { convs, ref, ready, saved, add, update, remove, clear, flush };
}
