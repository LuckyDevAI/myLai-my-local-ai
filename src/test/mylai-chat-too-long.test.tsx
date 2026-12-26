import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "@/components/mylai/store";
import { ChatView } from "@/components/mylai/views/ChatView";
import { I18nProvider } from "@/lib/i18n";
import { CHARS_PER_TOKEN, buildPrompt, leftLines, messageOverflow, nothingLeft, systemPrompt } from "@/lib/mylai/chat-context";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }));
vi.mock("@/components/mylai/VoiceInput", () => ({ VoiceInput: () => null }));

describe("A written message larger than the context", () => {
  const nonce = "0".repeat(24);
  // What fits once the reply, the safety margin and the system message are taken out.
  const room = (contextTokens: number, replyTokens: number) => (contextTokens - replyTokens - 64) * CHARS_PER_TOKEN - systemPrompt(nonce).length;

  it("is reported by itself, with its size and the room there is; one that fits is not", () => {
    const fits = room(1024, 256);
    expect(fits).toBeGreaterThan(100);
    expect(messageOverflow({ text: "x".repeat(fits), contextTokens: 1024, replyTokens: 256 })).toBeNull();
    expect(messageOverflow({ text: "x".repeat(fits + 1), contextTokens: 1024, replyTokens: 256 })).toEqual({ tokens: Math.ceil((fits + 1) / 3), room: Math.floor(fits / 3) });
    expect(messageOverflow({ text: "ciao", contextTokens: 1024, replyTokens: 256 })).toBeNull();
    // With tools offered the system message is longer, so less fits.
    expect(messageOverflow({ text: "x".repeat(fits), contextTokens: 1024, replyTokens: 256, tools: true })).not.toBeNull();
    // A reply as large as the context leaves no room at all.
    expect(messageOverflow({ text: "ciao", contextTokens: 512, replyTokens: 512 })).toEqual({ tokens: 2, room: 0 });
  });

  it("is never cut, and what is left out says so before anything else", () => {
    const text = "y".repeat(room(1024, 256) + 500);
    const history = [{ id: "1", role: "user" as const, content: "prima" }, { id: "2", role: "assistant" as const, content: "risposta" }, { id: "3", role: "user" as const, content: text }];
    const plan = buildPrompt({ history, contextTokens: 1024, replyTokens: 256, nonce });
    expect(plan.messages.at(-1)).toEqual({ role: "user", content: text }); // sent as written
    expect(plan.left.message).toEqual({ chars: text.length, room: room(1024, 256) });
    expect(plan.left.olderMessages).toBe(2);
    expect(nothingLeft(plan.left)).toBe(false);
    expect(nothingLeft({ olderMessages: 0, docs: [], message: { chars: 10, room: 1 } })).toBe(false);
    const lines = leftLines(plan.left, 1024);
    expect(lines[0]?.[0]).toMatch(/^Il messaggio scritto è più lungo del contesto del modello: circa .* token, mentre ce ne stanno .* \(stima\)/);
    expect(lines[0]?.[1]).toMatch(/^The written message is longer than the model's context/);
    expect(lines.at(-1)?.[0]).toMatch(/Accorcia il messaggio, aumenta il contesto nella pagina Inferenza, oppure allega il testo come file/);
    // A message that fits leaves the field unset.
    expect(buildPrompt({ history: history.slice(0, 1), contextTokens: 1024, replyTokens: 256, nonce }).left.message).toBeUndefined();
  });
});

describe("Chat page: warning before a message that is too long is sent", () => {
  let sent: { messages: { role: string; content: string }[] }[] = [];
  function Harness() {
    const app = useApp();
    return <><button type="button" onClick={() => void app.startEngine()}>start engine ({app.cfg.mode}{app.chatsReady ? ", ready" : ""})</button><ChatView /></>;
  }
  const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Messaggio" });
  /** Warnings of the conversation itself (the side panel has its own, about how chats are saved). */
  const alerts = () => screen.queryAllByRole("alert").filter((el) => !screen.getByRole("complementary", { name: "Conversazioni salvate" }).contains(el));
  beforeEach(async () => {
    sent = [];
    localStorage.setItem("mylai.lang", "it");
    localStorage.setItem("mylai.cfg", JSON.stringify({ mode: "live", liveBase: "http://127.0.0.1:8000/v1", ctx: 1024, maxTok: 256 }));
    Element.prototype.scrollIntoView = () => {};
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: "test-model" }] }));
      sent.push(JSON.parse(String(init?.body)));
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Fatto." } }] })}\n\ndata: [DONE]\n\n`);
    });
    render(<I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "start engine (live, ready)" }));
    await screen.findByText("Scrivi un messaggio per iniziare.");
  });
  afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

  it("shows the warning while writing, does not send on Enter, and sends only with the deliberate button", async () => {
    const long = "parola ".repeat(600); // 4,200 characters: about 1,400 tokens in a context of 1,024
    expect(screen.getByRole("button", { name: "Invia" })).toBeInTheDocument();
    expect(alerts()).toEqual([]);
    fireEvent.change(field(), { target: { value: "Una domanda breve" } });
    expect(alerts()).toEqual([]);

    fireEvent.change(field(), { target: { value: long } });
    const alert = alerts()[0]!;
    expect(alert.textContent).toMatch(/Attenzione: il messaggio è troppo lungo per il modello/);
    expect(alert.textContent).toMatch(/Il messaggio scritto è più lungo del contesto del modello: circa 1\.?400 token/);
    expect(screen.queryByRole("button", { name: "Invia" })).toBeNull();
    expect(screen.getByText(/Invio non invia un messaggio troppo lungo/)).toBeInTheDocument();

    fireEvent.keyDown(field(), { key: "Enter" });
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0); // nothing left the page…
    expect(field().value).toBe(long); // …and nothing typed was lost

    fireEvent.click(screen.getByRole("button", { name: "Invia comunque" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.messages.at(-1)?.content).toBe(long.trim()); // as written, not cut by myLai
    await screen.findByText("Fatto.");
    // The sent message keeps the notice.
    expect(alerts()[0]?.textContent).toMatch(/Non tutto è entrato nel contesto del modello.*Il messaggio scritto è più lungo del contesto/);
    expect(field().value).toBe("");
    expect(screen.getByRole("button", { name: "Invia" })).toBeInTheDocument();
  });

  it("a message that fits is sent with Enter as before", async () => {
    fireEvent.change(field(), { target: { value: "Una domanda breve" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(alerts()).toEqual([]);
  });
});
