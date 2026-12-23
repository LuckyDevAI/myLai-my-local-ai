import { StrictMode } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AppProvider, useApp } from "@/components/mylai/store";
import { I18nProvider } from "@/lib/i18n";

afterEach(() => { cleanup(); localStorage.clear(); });
function SavedRuns() {
  const app = useApp();
  return <div>{app.runs.length} saved runs · {app.cfg.runName}</div>;
}

it("preserves saved statistics and settings during repeated initial effects", async () => {
  const saved = [{ id: "saved-run", date: "2026-12-23T00:00:00Z", model: "Saved model", type: "inference", tokens: 100, dur: 10, simulated: false }];
  localStorage.setItem("mylai.runs", JSON.stringify(saved));
  localStorage.setItem("mylai.cfg", JSON.stringify({ runName: "Saved project" }));
  render(<StrictMode><I18nProvider><AppProvider><SavedRuns /></AppProvider></I18nProvider></StrictMode>);
  await waitFor(() => expect(screen.getByText("1 saved runs · Saved project")).toBeInTheDocument());
  expect(JSON.parse(localStorage.getItem("mylai.runs") ?? "[]")).toEqual(saved);
  expect(JSON.parse(localStorage.getItem("mylai.cfg") ?? "{}")['runName']).toBe("Saved project");
});