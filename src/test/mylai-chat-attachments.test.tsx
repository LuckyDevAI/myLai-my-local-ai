import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "@/components/mylai/store";
import { ChatView } from "@/components/mylai/views/ChatView";
import { I18nProvider } from "@/lib/i18n";
import * as fx from "./fixtures-documents";

// Chats are saved by the desktop app's encrypted store (the real one, over a temporary folder).
vi.mock("@/lib/mylai/conversations", async (original) => {
  const real = await original<typeof import("@/lib/mylai/conversations")>();
  const { ChatVault, chatsBridge, keychain, tempDir } = await import("./helpers-chat-vault");
  return { ...real, conversationStorage: () => real.conversationStorage(chatsBridge(new ChatVault({ dir: tempDir(), safeStorage: keychain() }))) };
});
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }));
vi.mock("@/components/mylai/VoiceInput", () => ({ VoiceInput: () => null }));
vi.mock("@/lib/mylai/pdf-loader", () => ({ loadPdfJs: () => import("pdfjs-dist/legacy/build/pdf.mjs") }));

let requests: { url: string; body: { messages: { role: string; content: string }[] } | null }[] = [];
function Harness() {
  const app = useApp();
  return <><button type="button" onClick={() => void app.startEngine()}>start engine ({app.cfg.mode}{app.chatsReady ? ", ready" : ""})</button><ChatView /></>;
}
const pdf = (name: string, base64: string) => new File([Uint8Array.from(Buffer.from(base64, "base64"))], name);
const picker = () => screen.getByLabelText<HTMLInputElement>("Scegli i file da allegare");
const attach = async (...files: File[]) => { await act(async () => { fireEvent.change(picker(), { target: { files } }); }); };
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Messaggio" });

beforeEach(async () => {
  requests = [];
  localStorage.setItem("mylai.lang", "it");
  localStorage.setItem("mylai.cfg", JSON.stringify({ mode: "live", liveBase: "http://127.0.0.1:8000/v1", ctx: 4096, maxTok: 512 }));
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    requests.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (String(url).endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: "test-model" }] }));
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Letto." } }] })}\n\ndata: [DONE]\n\n`);
  });
  render(<I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "start engine (live, ready)" }));
  await screen.findByText("Scrivi un messaggio per iniziare.");
  requests = [];
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it("reads an attached PDF without any network request and sends its text as data in the user's turn", async () => {
  await attach(pdf("relazione.pdf", fx.textPdf));
  const chips = await screen.findByLabelText("File allegati");
  await within(chips).findByText("relazione.pdf", {}, { timeout: 20_000 });
  expect(requests).toEqual([]); // extraction asked nothing of the network, not even the local engine
  expect(screen.queryByRole("alert")).toBeNull(); // it fits: no warning
  fireEvent.change(field(), { target: { value: "Qual è il fatturato?" } });
  fireEvent.keyDown(field(), { key: "Enter" });
  await screen.findByText("Letto.");
  expect(requests).toHaveLength(1);
  expect(requests[0]?.url).toBe("http://127.0.0.1:8000/v1/chat/completions");
  const [system, user] = requests[0]!.body!.messages;
  expect(system?.role).toBe("system");
  expect(system?.content).not.toContain("fatturato");
  expect(user?.role).toBe("user");
  expect(user?.content.startsWith("Qual è il fatturato?")).toBe(true);
  expect(user?.content).toMatch(/----- BEGIN FILE 1 "relazione\.pdf" \[[0-9a-f]{24}\] -----\nRelazione annuale myLai/);
  expect(user?.content).toContain("Il fatturato del 2026 e stato di 1234 euro.");
  expect(screen.queryByLabelText("File allegati")).toBeNull(); // accepted: the attachments leave the composer
  expect(screen.getByText("relazione.pdf")).toBeInTheDocument(); // …and stay on the sent message
}, 30_000); // Includes the first pdf.js import and extraction on Windows.

it("explains why a password-protected, a scanned, a damaged and an unsupported file are refused", async () => {
  await attach(pdf("segreto.pdf", fx.encryptedPdf), pdf("scansione.pdf", fx.scannedPdf), new File(["non un pdf"], "rotto.pdf"), new File(["x"], "foto.png"));
  const alert = await screen.findByRole("alert");
  await waitFor(() => expect(within(alert).getAllByRole("listitem")).toHaveLength(4));
  expect(alert.textContent).toContain("«segreto.pdf»: il file è protetto da password");
  expect(alert.textContent).toContain("«scansione.pdf»: non contiene testo leggibile");
  expect(alert.textContent).toContain("«rotto.pdf»: il file è danneggiato");
  expect(alert.textContent).toContain("«foto.png»: formato non supportato");
  expect(screen.queryByLabelText("File allegati")).toBeNull();
  expect(screen.getByRole("button", { name: "Invia" })).toBeDisabled();
});

it("warns before sending, and on the sent message, when a file is larger than the model's context", async () => {
  const text = Array.from({ length: 3000 }, (_, i) => `Riga numero ${i} del documento.`).join("\n");
  await attach(new File([text], "lungo.txt"));
  const warning = await screen.findByRole("alert");
  expect(warning.textContent).toContain("Attenzione: non tutto entra nel contesto del modello");
  expect(warning.textContent).toMatch(/«lungo\.txt»: il modello riceve solo i primi [\d.]+ caratteri su [\d.]+ \(\d+%\)\. Il resto resta fuori\./);
  expect(warning.textContent).toMatch(/Contesto impostato: 4\.?096 token/);
  fireEvent.click(screen.getByRole("button", { name: "Invia" })); // files alone can be sent
  await screen.findByText("Letto.");
  const sent = requests[0]!.body!.messages[1]!.content;
  const included = Number(/only partly included: the first (\d+) of/.exec(sent)?.[1]);
  expect(included).toBeGreaterThan(1000);
  expect(included).toBeLessThan(text.length);
  expect(sent).toContain(text.slice(0, included));
  expect(sent).not.toContain("Riga numero 2999 del documento.");
  expect(requests[0]!.body!.messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual((4096 - 512) * 3);
  const onMessage = await screen.findByRole("alert");
  expect(onMessage.textContent).toContain("Non tutto è entrato nel contesto del modello");
  expect(onMessage.textContent).toContain(included.toLocaleString("it"));
});

it("accepts at most five files per message and says how many were left out", async () => {
  await attach(...Array.from({ length: 7 }, (_, i) => new File([`testo ${i}`], `f${i}.txt`)));
  const chips = await screen.findByLabelText("File allegati");
  await waitFor(() => expect(within(chips).getAllByRole("button")).toHaveLength(5));
  expect((await screen.findByRole("alert")).textContent).toContain("al massimo 5 file per messaggio: 2 non aggiunti");
  fireEvent.click(within(chips).getByRole("button", { name: "Rimuovi f0.txt" }));
  await waitFor(() => expect(within(chips).getAllByRole("button")).toHaveLength(4));
});
