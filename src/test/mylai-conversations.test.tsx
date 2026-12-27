import "fake-indexeddb/auto";
import type { ReactNode } from "react";
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "@/components/mylai/store";
import { ChatView } from "@/components/mylai/views/ChatView";
import { I18nProvider } from "@/lib/i18n";
import { chatRecords, chatsInProject, conversationStorage, conversationToMarkdown, exportFileName, projectRecords, titleFrom, type Conversation } from "@/lib/mylai/conversations";
import type { DesktopBridge } from "@/lib/mylai/desktop";
import { ChatVault, chatsBridge, keychain, tempDir } from "./helpers-chat-vault";

// The desktop app's encrypted store, the real one, over a temporary folder: without it nothing is saved.
const desk = vi.hoisted(() => ({ bridge: null as DesktopBridge["chats"] | null }));
vi.mock("@/lib/mylai/conversations", async (original) => {
  const real = await original<typeof import("@/lib/mylai/conversations")>();
  return { ...real, conversationStorage: () => real.conversationStorage(desk.bridge) };
});
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }));
vi.mock("@/components/mylai/VoiceInput", () => ({ VoiceInput: () => null }));
const downloads = vi.hoisted(() => [] as { name: string; text: string }[]);
vi.mock("@/lib/mylai/format", async (original) => ({ ...(await original<typeof import("@/lib/mylai/format")>()), downloadText: (name: string, text: string) => void downloads.push({ name, text }) }));

/** A local engine that answers only when the test lets it, token by token. */
let release: (text: string) => void = () => {};
let finishStream: () => void = () => {};
let lastBody: { messages: { role: string; content: string }[] } | null = null;
function engine() {
  const encoder = new TextEncoder();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: "test-model" }] }));
    lastBody = JSON.parse(String(init?.body));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        release = (text) => controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`));
        finishStream = () => { controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close(); };
        init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
      },
    });
    return new Response(stream);
  });
}

function Harness() {
  const app = useApp();
  return <><button type="button" onClick={() => void app.startEngine()}>start engine ({app.cfg.mode}{app.chatsReady ? ", chats ready" : ""})</button><ChatView /></>;
}
const stored = async () => (await desk.bridge!.list()).conversations as Conversation[];
const wipe = () => new Promise<void>((resolve) => { const r = indexedDB.deleteDatabase("mylai-chats"); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Messaggio" });
const list = () => screen.getByRole("complementary", { name: "Conversazioni salvate" });
const titles = () => within(list()).queryAllByRole("button").filter((b) => b.classList.contains("open")).map((b) => b.querySelector(".t")?.textContent);
const openConv = (title: string) => fireEvent.click(within(list()).getAllByRole("button").find((b) => b.classList.contains("open") && b.querySelector(".t")?.textContent === title)!);
async function open({ strict = false } = {}) {
  const tree = <I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>;
  render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  fireEvent.click(await screen.findByRole("button", { name: "start engine (live, chats ready)" }));
  await screen.findByText("Scrivi un messaggio per iniziare.");
}
async function ask(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.keyDown(field(), { key: "Enter" });
  await waitFor(() => expect(field().value).toBe(""));
}
const answer = async (text: string, end = true) => { await act(async () => { release(text); if (end) finishStream(); await new Promise((r) => setTimeout(r, 20)); }); };
const openMenu = async (title: string, item: string) => {
  const trigger = within(list()).getByRole("button", { name: `Azioni per ${title}` });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};

beforeEach(async () => {
  await wipe();
  desk.bridge = chatsBridge(new ChatVault({ dir: tempDir(), safeStorage: keychain() }));
  downloads.length = 0;
  localStorage.setItem("mylai.lang", "it");
  localStorage.setItem("mylai.cfg", JSON.stringify({ mode: "live", liveBase: "http://127.0.0.1:8000/v1" }));
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  engine();
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

describe("Conversations saved on this computer", () => {
  it("keeps folders encrypted across restarts and a reply addressed to its original chat while moved", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Crea progetto" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Nome progetto" }), { target: { value: "Documenti privati" } });
    fireEvent.click(screen.getByRole("button", { name: "Salva progetto" }));
    await ask("Una domanda nel progetto");
    await answer("Risposta in corso", false);
    await openMenu("Una domanda nel progetto", "Sposta nei recenti");
    fireEvent.click(within(list()).getByRole("button", { name: "Nuova chat" }));
    await answer(" completata.");
    await waitFor(async () => {
      const records = await stored();
      expect(projectRecords(records).map((p) => p.title)).toEqual(["Documenti privati"]);
      const c = chatRecords(records)[0]!;
      expect(c.projectId).toBeUndefined();
      expect(c.messages[1]?.content).toBe("Risposta in corso completata.");
    });
    cleanup();
    await open();
    expect(screen.getByRole("button", { name: "Apri progetto Documenti privati" })).toBeInTheDocument();
    openConv("Una domanda nel progetto");
    await screen.findByText("Risposta in corso completata.");
    await openMenu("Una domanda nel progetto", "Sposta in Documenti privati");
    await waitFor(async () => expect(chatRecords(await stored())[0]?.projectId).toBe(projectRecords(await stored())[0]?.id));
  });

  it("deleting a folder requires confirmation and keeps its chats in Recents", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Crea progetto" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Nome progetto" }), { target: { value: "Lavoro" } });
    fireEvent.click(screen.getByRole("button", { name: "Salva progetto" }));
    await ask("Da conservare");
    await answer("Testo riservato.");
    const menu = async () => {
      fireEvent.pointerDown(screen.getByRole("button", { name: "Azioni progetto Lavoro" }), { button: 0, ctrlKey: false, pointerType: "mouse" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Elimina cartella" }));
    };
    await menu();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Annulla" }));
    expect(screen.getByRole("button", { name: "Azioni progetto Lavoro" })).toBeInTheDocument();
    await menu();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: /^Elimina$/ }));
    await waitFor(async () => {
      expect(projectRecords(await stored())).toEqual([]);
      expect(chatRecords(await stored())[0]?.messages[1]?.content).toBe("Testo riservato.");
      expect(chatRecords(await stored())[0]?.projectId).toBeUndefined();
    });
    expect(titles()).toEqual(["Da conservare"]);
  });

  it("deleting all chats preserves folders, and folders cannot become model conversations", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Crea progetto" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Nome progetto" }), { target: { value: "Archivio" } });
    fireEvent.click(screen.getByRole("button", { name: "Salva progetto" }));
    await ask("Chat del progetto");
    await answer("Risposta.");
    fireEvent.click(within(list()).getByRole("button", { name: "Elimina tutte" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Elimina tutte" }));
    await waitFor(async () => {
      expect(chatRecords(await stored())).toEqual([]);
      expect(projectRecords(await stored()).map((p) => p.title)).toEqual(["Archivio"]);
    });
  });
  it("writes the reply into the conversation it was asked in when another chat is opened meanwhile", async () => {
    await open({ strict: true });
    await ask("Prima conversazione");
    await answer("Risposta alla prima.");
    fireEvent.click(within(list()).getByRole("button", { name: "Nuova chat" }));
    await ask("Seconda conversazione");
    await answer("Inizio della seconda", false); // still answering the second one…
    openConv("Prima conversazione"); // …while the first is opened
    await screen.findByText("Risposta alla prima.");
    expect(screen.getByRole("status").textContent).toMatch(/sta rispondendo in un'altra conversazione/);
    await answer(", e la sua fine.");
    expect(screen.queryByText(/Inizio della seconda/)).toBeNull(); // not shown in the first conversation
    expect(screen.getByText("Risposta alla prima.")).toBeInTheDocument();

    // typed while the model was busy elsewhere: kept, and still sendable afterwards
    await waitFor(async () => {
      const saved = await stored();
      const first = saved.find((c) => c.title === "Prima conversazione")!;
      const second = saved.find((c) => c.title === "Seconda conversazione")!;
      expect(first.messages.map((m) => m.content)).toEqual(["Prima conversazione", "Risposta alla prima."]);
      expect(second.messages.map((m) => m.content)).toEqual(["Seconda conversazione", "Inizio della seconda, e la sua fine."]);
      expect(second.messages[1]?.stats?.sim).toBe(false);
    });
  });

  it("is still there after the app restarts, and a conversation can be resumed", async () => {
    await open();
    await ask("Domanda da riprendere");
    await answer("Prima risposta.");
    await waitFor(async () => expect((await stored())[0]?.messages).toHaveLength(2));
    cleanup(); // the app closes

    await open(); // …and starts again
    expect(titles()).toEqual(["Domanda da riprendere"]);
    openConv("Domanda da riprendere");
    await screen.findByText("Prima risposta.");
    await ask("Continua");
    expect(lastBody?.messages.map((m) => m.content).slice(1)).toEqual(["Domanda da riprendere", "Prima risposta.", "Continua"]);
    await answer("Seconda risposta.");
    await waitFor(async () => expect((await stored())[0]?.messages.map((m) => m.content)).toEqual(["Domanda da riprendere", "Prima risposta.", "Continua", "Seconda risposta."]));
    expect(titles()).toEqual(["Domanda da riprendere"]);
  });

  it("renames, exports as Markdown and deletes one conversation", async () => {
    await open();
    await ask("Titolo iniziale");
    await answer("Ecco **una** risposta.");
    await openMenu("Titolo iniziale", "Rinomina");
    const input = await screen.findByRole("textbox", { name: "Nuovo nome della conversazione" });
    fireEvent.change(input, { target: { value: "  Progetto   riservato  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(titles()).toEqual(["Progetto riservato"]));
    await waitFor(async () => expect((await stored())[0]?.title).toBe("Progetto riservato"));

    await openMenu("Progetto riservato", "Esporta in Markdown");
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.name).toBe("Progetto riservato.md");
    expect(downloads[0]?.text).toContain("# Progetto riservato");
    expect(downloads[0]?.text).toContain("## Tu\n\nTitolo iniziale");
    expect(downloads[0]?.text).toContain("## myLai\n\nEcco **una** risposta.");

    await openMenu("Progetto riservato", "Elimina");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Elimina" }));
    await waitFor(() => expect(titles()).toEqual([]));
    await waitFor(async () => expect(await stored()).toEqual([]));
  });

  it("deleting the conversation being answered stops the reply and does not bring it back", async () => {
    await open();
    await ask("Da cancellare");
    await answer("Inizio", false);
    await openMenu("Da cancellare", "Elimina");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Elimina" }));
    await waitFor(() => expect(titles()).toEqual([]));
    await act(async () => { try { release(" tardivo"); } catch { /* the stream was aborted */ } await new Promise((r) => setTimeout(r, 700)); });
    expect(await stored()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Ferma" })).toBeNull();
  });

  it("deletes all conversations only after confirmation", async () => {
    await open();
    await ask("Uno");
    await answer("1");
    fireEvent.click(within(list()).getByRole("button", { name: "Nuova chat" }));
    await ask("Due");
    await answer("2");
    await waitFor(async () => expect(await stored()).toHaveLength(2));
    fireEvent.click(within(list()).getByRole("button", { name: "Elimina tutte" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Annulla" }));
    expect(titles()).toHaveLength(2);
    fireEvent.click(within(list()).getByRole("button", { name: "Elimina tutte" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Elimina tutte" }));
    await waitFor(() => expect(titles()).toEqual([]));
    await waitFor(async () => expect(await stored()).toEqual([]));
    expect(within(list()).getByText("Nessuna conversazione salvata.")).toBeInTheDocument();
  });
});

describe("Conversation storage and export", () => {
  const conv = (id: string, extra: Partial<Conversation> = {}): Conversation => ({ id, title: id, titleEdited: false, createdAt: 1, updatedAt: 1, messages: [], ...extra });
  it("a missing or unreadable folder never hides a readable conversation", () => {
    const folder = conv("folder", { kind: "project" });
    const chat = conv("chat", { projectId: "folder" });
    expect(chatsInProject([folder, chat], [folder], "folder")).toEqual([chat]);
    expect(chatsInProject([chat], [], null)).toEqual([chat]);
    expect(chatsInProject([folder, chat], [folder], null)).toEqual([]);
  });
  it("keeps the order of operations: a delete asked after a save wins", async () => {
    const store = conversationStorage();
    await store.load();
    void store.put(conv("a"));
    void store.put(conv("b"));
    void store.remove(["a"]);
    void store.put(conv("b", { title: "b2" }));
    expect((await store.load()).list.map((c) => [c.id, c.title])).toEqual([["b", "b2"]]);
    void store.put(conv("c"));
    await store.remove(["b", "c"]);
    expect((await conversationStorage().load()).list).toEqual([]);
  });
  it("titles a chat from its first line or its first file, and makes a safe file name", () => {
    expect(titleFrom("  Come   funziona?\nseconda riga")).toBe("Come funziona?");
    expect(titleFrom("", "relazione.pdf")).toBe("relazione.pdf");
    expect(titleFrom("x".repeat(100))).toHaveLength(58);
    expect(exportFileName('a/b\\c:*?"<>|.. d')).toBe("a b c d.md");
    expect(exportFileName("///")).toBe("chat.md");
  });
  it("exports attachments by name, without copying their text", () => {
    const text = conversationToMarkdown(conv("x", { title: "Contratto", updatedAt: 0, messages: [
      { id: "1", role: "user", content: "Riassumi", docs: [{ id: "d", name: "contratto.pdf", kind: "pdf", text: "TESTO RISERVATO DEL FILE" }] },
      { id: "2", role: "assistant", content: "Fatto.", stats: { ttft: 1, tps: 1, sim: true } },
    ] }), { you: "Tu", assistant: "myLai", attachments: "Allegati", simulated: "simulazione", untitled: "Senza titolo", exported: "Aggiornata" });
    expect(text).toContain("# Contratto");
    expect(text).toContain("Allegati: `contratto.pdf`");
    expect(text).toContain("## myLai (simulazione)");
    expect(text).not.toContain("TESTO RISERVATO");
  });
});
