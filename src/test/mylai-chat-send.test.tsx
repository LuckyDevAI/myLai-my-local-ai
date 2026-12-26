import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "@/components/mylai/store";
import { ChatView } from "@/components/mylai/views/ChatView";
import { I18nProvider } from "@/lib/i18n";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }));
vi.mock("@/components/mylai/VoiceInput", () => ({ VoiceInput: () => null }));

function Harness() {
  const app = useApp();
  return (
    <>
      <button type="button" onClick={() => void app.startEngine()}>start engine ({app.cfg.mode})</button>
      <output data-testid="sent">{app.msgs.filter((m) => m.role === "user").map((m) => m.content).join(" | ")}</output>
      <ChatView />
    </>
  );
}

beforeEach(() => {
  localStorage.setItem("mylai.lang", "it");
  localStorage.setItem("mylai.cfg", JSON.stringify({ mode: "sim" }));
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => { cleanup(); localStorage.clear(); });

const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Messaggio" });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const enter = (init: object = {}) => fireEvent.keyDown(field(), { key: "Enter", ...init });
const sent = () => screen.getByTestId("sent").textContent;

async function open({ engine }: { engine: boolean }) {
  render(<I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>);
  const start = await screen.findByRole("button", { name: "start engine (sim)" });
  if (engine) {
    fireEvent.click(start);
    await screen.findByText("Scrivi un messaggio per iniziare.");
  }
}

it("keeps the text typed while the model is still answering, and sends it once the model is free", async () => {
  await open({ engine: true });
  type("Prima domanda");
  enter();
  await waitFor(() => expect(sent()).toBe("Prima domanda"));
  expect(field().value).toBe(""); // accepted: the field is emptied
  await screen.findByRole("button", { name: "Ferma" }); // the model is answering

  type("Seconda domanda");
  enter();
  expect(field().value).toBe("Seconda domanda"); // refused: nothing is lost
  expect(sent()).toBe("Prima domanda");

  fireEvent.click(screen.getByRole("button", { name: "Ferma" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Ferma" })).toBeNull());
  enter();
  await waitFor(() => expect(sent()).toBe("Prima domanda | Seconda domanda"));
  expect(field().value).toBe("");
});

it("keeps the text when the engine is stopped", async () => {
  await open({ engine: false });
  type("Messaggio senza motore");
  enter();
  expect(field().value).toBe("Messaggio senza motore");
  expect(sent()).toBe("");
});

it("does not send on the Enter that confirms an IME composition", async () => {
  await open({ engine: true });
  type("にほんご");
  enter({ isComposing: true });
  enter({ keyCode: 229 });
  expect(sent()).toBe("");
  expect(field().value).toBe("にほんご");
  enter({ shiftKey: true }); // Shift+Enter is a new line, not a send
  expect(sent()).toBe("");
  enter();
  await waitFor(() => expect(sent()).toBe("にほんご"));
  expect(field().value).toBe("");
});
