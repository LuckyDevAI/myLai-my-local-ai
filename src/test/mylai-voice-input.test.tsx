import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VoiceInput } from "@/components/mylai/VoiceInput";
import { I18nProvider } from "@/lib/i18n";
import type { DesktopBridge } from "@/lib/mylai/desktop";

const capture = vi.hoisted(() => ({ stop: vi.fn(), cancel: vi.fn(), start: vi.fn() }));
vi.mock("@/lib/mylai/voice-audio", () => ({ startVoiceCapture: capture.start }));
const voice = { status: vi.fn(), install: vi.fn(), transcribe: vi.fn(), cancel: vi.fn() };
beforeEach(() => {
  localStorage.setItem("mylai.lang", "it");
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn() } });
  window.mylai = { voice } as unknown as DesktopBridge;
  voice.status.mockResolvedValue({ ready: true, busy: false, model: "Whisper base" });
  voice.cancel.mockResolvedValue(undefined);
  capture.start.mockResolvedValue({ stop: capture.stop, cancel: capture.cancel });
  capture.stop.mockResolvedValue(new ArrayBuffer(50));
});
afterEach(() => { cleanup(); delete window.mylai; localStorage.clear(); vi.clearAllMocks(); });
const show = (onText = vi.fn()) => { render(<I18nProvider><VoiceInput onText={onText} onBusy={() => {}} /></I18nProvider>); return onText; };
async function record() {
  fireEvent.click(await screen.findByRole("button", { name: "Dettatura vocale" }));
  fireEvent.click(await screen.findByRole("button", { name: "Inizia dettatura" }));
  await screen.findByRole("button", { name: "Ferma e trascrivi" });
}
it("starts only after confirmation and returns editable text without sending a chat", async () => {
  const onText = show(); voice.transcribe.mockResolvedValue({ text: "Messaggio dettato", language: "it" });
  fireEvent.click(await screen.findByRole("button", { name: "Dettatura vocale" }));
  await screen.findByRole("button", { name: "Inizia dettatura" });
  expect(capture.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Inizia dettatura" }));
  fireEvent.click(await screen.findByRole("button", { name: "Ferma e trascrivi" }));
  await waitFor(() => expect(onText).toHaveBeenCalledWith("Messaggio dettato"));
  expect(capture.stop).toHaveBeenCalledTimes(1);
});
it("cancel stops capture and does not transcribe", async () => {
  const onText = show(); await record();
  fireEvent.click(screen.getByRole("button", { name: "Annulla dettatura" }));
  expect(capture.cancel).toHaveBeenCalledTimes(1);
  expect(voice.transcribe).not.toHaveBeenCalled(); expect(onText).not.toHaveBeenCalled();
});
it("discards a late transcription after cancellation", async () => {
  let resolve!: (v: { text: string }) => void;
  voice.transcribe.mockImplementation(() => new Promise((r) => { resolve = r; }));
  const onText = show(); await record();
  fireEvent.click(screen.getByRole("button", { name: "Ferma e trascrivi" }));
  await waitFor(() => expect(voice.transcribe).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "Annulla dettatura" }));
  resolve({ text: "Non aggiungere" });
  await screen.findByText("Dettatura annullata. Nessun testo aggiunto.");
  expect(onText).not.toHaveBeenCalled();
});
it("releases the microphone when leaving Chat", async () => {
  show(); await record(); cleanup();
  expect(capture.cancel).toHaveBeenCalledTimes(1);
});