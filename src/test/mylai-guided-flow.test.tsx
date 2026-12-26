/**
 * The guided path from documents to the before/after comparison, in the real interface, against the
 * REAL training service (python trainer/server.py) with stand-in workers instead of a GPU, and a
 * stand-in local engine. What is checked is the path and its rules, not the quality of a model.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "@/components/mylai/store";
import { GuidedView } from "@/components/mylai/views/GuidedView";
import { I18nProvider } from "@/lib/i18n";

const PYTHON = process.platform === "win32" ? "python" : "python3";
// Not run on Windows: the service itself has not been tried there yet (see roadmap.md).
const hasPython = process.platform !== "win32" && spawnSync(PYTHON, ["--version"]).status === 0;
const PORT = 8171;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = "guided-flow-key-0123456789abcdef";
const ENGINE = "http://127.0.0.1:8000/v1";
const realFetch = globalThis.fetch;
let server: ChildProcess | null = null;
const JOBS = mkdtempSync(join(tmpdir(), "mylai-guided-"));
let sent: { url: string; method: string; body: unknown; auth: string | null }[] = [];
let engineCalls = 0;

/** The engine is a stand-in (three numbered pairs per passage); everything else reaches the real service. */
const routedFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = String(input);
  if (url.startsWith(ENGINE)) {
    if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: "stand-in-model" }] }));
    const n = engineCalls++;
    const pairs = [1, 2, 3].map((k) => ({ question: `Domanda ${n}-${k}?`, answer: `Risposta ${n}-${k}.` }));
    const line = "data: " + JSON.stringify({ choices: [{ delta: { content: "```json\n" + JSON.stringify(pairs) + "\n```" } }] }) + "\n\ndata: [DONE]\n\n";
    return new Response(line, { headers: { "content-type": "text/event-stream" } });
  }
  const headers = (init.headers ?? {}) as Record<string, string>;
  sent.push({ url, method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null, auth: headers["authorization"] ?? null });
  const { signal: _signal, ...rest } = init;
  return realFetch(url, rest);
};

beforeAll(async () => {
  if (!hasPython) return;
  const tests = resolve(__dirname, "../../trainer/tests");
  server = spawn(PYTHON, [resolve(__dirname, "../../trainer/server.py"), "--port", String(PORT), "--jobs", JOBS, "--key-file", join(tmpdir(), "mylai-guided-unused.key")], {
    env: { ...process.env, MYLAI_TRAINER_KEY: KEY, MYLAI_TRAINER_WORKER: join(tests, "fake_worker.py"), MYLAI_TRAINER_COMPARE_WORKER: join(tests, "fake_compare_worker.py"), FAKE_STEP_SECONDS: "0.05" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let failure: string | null = null;
  const capture = (chunk: Buffer) => { output = (output + chunk.toString().replaceAll(KEY, "[redacted]")).slice(-8000); };
  server.stdout?.on("data", capture);
  server.stderr?.on("data", capture);
  server.on("error", (error) => { failure = error.message; });
  server.on("exit", (code, signal) => { failure = `exit=${code}, signal=${signal}`; });
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (failure !== null) throw new Error(`the training service failed to start: ${failure}\n${output}`);
    try {
      const response = await realFetch(BASE + "/health", { signal: AbortSignal.timeout(1000) });
      if (response.ok && output.includes(`myLai training service on ${BASE}`)) return;
    } catch { /* Retry only until the startup deadline; a request cannot hang the hook. */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  server.kill();
  throw new Error(`the training service did not become healthy within 25 seconds\n${output}`);
}, 30000);
afterAll(() => { server?.kill(); });

beforeEach(() => {
  sent = [];
  engineCalls = 0;
  localStorage.setItem("mylai.lang", "it");
  vi.stubGlobal("fetch", routedFetch);
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

function Harness() {
  const app = useApp();
  return (
    <>
      <button type="button" onClick={() => void app.startEngine()}>start engine ({app.cfg.mode})</button>
      <button type="button" onClick={() => void app.saveKey(KEY)}>save key ({app.tc.mode})</button>
      <output data-testid="engine">{app.running ? app.apiModel : "off"}</output>
      <GuidedView onConfigure={() => {}} />
    </>
  );
}

const paragraph = (i: number) => `Capitolo ${i}. ` + "Il manuale descrive lo stile delle risposte dell'ufficio. ".repeat(6).trim();
const DOC = Array.from({ length: 20 }, (_, i) => paragraph(i)).join("\n\n");
const goTo = (name: RegExp) => fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name }));

async function open(train: "sim" | "live") {
  localStorage.setItem("mylai.cfg", JSON.stringify({ mode: "live", liveBase: ENGINE }));
  localStorage.setItem("mylai.train", JSON.stringify({ mode: train, trainBase: BASE, steps: 10, model: "qwen3-0.6b" }));
  render(<I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "start engine (live)" }));
  await waitFor(() => expect(screen.getByTestId("engine").textContent).toBe("stand-in-model"));
  fireEvent.click(screen.getByRole("button", { name: `save key (${train})` }));
  fireEvent.change(screen.getByLabelText("Documenti per l'addestramento"), { target: { files: [new File([DOC], "manuale.txt", { type: "text/plain" })] } });
  await screen.findByText("manuale.txt");
  goTo(/Esempi/);
  expect(screen.getByText(/saranno scritte dal modello stand-in-model in esecuzione su questo computer, non da una persona/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Genera con il modello locale" }));
  await screen.findByText(/Passaggi letti: \d+ di \d+\./);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Ferma" })).toBeNull());
}

it.skipIf(!hasPython)("goes from a document to a real before/after comparison on questions kept out of training", async () => {
  await open("live");

  // Step 2: every example says who wrote it; the user edits one and deletes one before training.
  const made = engineCalls * 3;
  expect(made).toBeGreaterThanOrEqual(9);
  expect(screen.getAllByText("Scritto dal modello locale").length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText("Risposta dell'esempio 2"), { target: { value: "Risposta corretta a mano." } });
  expect(screen.getByText("Modificato da te")).toBeInTheDocument();
  const second = screen.getByLabelText<HTMLTextAreaElement>("Domanda dell'esempio 2").value;
  const third = screen.getByLabelText<HTMLTextAreaElement>("Domanda dell'esempio 3").value;
  fireEvent.click(screen.getByRole("button", { name: "Elimina l'esempio 3" }));
  expect(screen.queryByDisplayValue(third)).toBeNull();
  const held = screen.getAllByRole<HTMLInputElement>("checkbox").filter((c) => c.checked).length;
  expect(held).toBeGreaterThanOrEqual(2);

  // Step 3: the real service trains (stand-in worker) on everything except the held-out examples.
  goTo(/Addestra/);
  fireEvent.click(screen.getByRole("button", { name: "Avvia l'addestramento" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continua: prima e dopo" }, { timeout: 15000 }));
  const train = sent.find((c) => c.url === BASE + "/train");
  const samples = (train?.body as { samples: { prompt: string; completion: string }[] }).samples;
  expect(train?.auth).toBe("Bearer " + KEY);
  expect(samples).toHaveLength(made - 1 - held);
  expect(samples.find((s) => s.prompt === second)?.completion).toBe("Risposta corretta a mano.");
  expect(samples.some((s) => s.prompt === third)).toBe(false);

  // Step 4: a question that was trained on is refused; the rest go to the service, which answers twice.
  fireEvent.change(screen.getByLabelText("Altre domande, una per riga"), { target: { value: `${second}\nUna domanda nuova?` } });
  expect(screen.getByRole("alert").textContent).toContain(second);
  fireEvent.click(screen.getByRole("button", { name: "Avvia il confronto" }));
  await screen.findByText(/Risposte generate dal servizio di addestramento \(stand-in\)/, {}, { timeout: 15000 });
  await waitFor(() => expect(screen.getByRole("button", { name: "Ripeti il confronto" })).toBeInTheDocument(), { timeout: 15000 });
  const compare = sent.find((c) => c.url === BASE + "/compare");
  const asked = (compare?.body as { job: string; questions: string[] }).questions;
  expect(compare?.auth).toBe("Bearer " + KEY);
  expect(asked).toHaveLength(held + 1);
  expect(asked.at(-1)).toBe("Una domanda nuova?");
  const trained = new Set(samples.map((s) => s.prompt));
  expect(asked.some((q) => trained.has(q))).toBe(false); // nothing the model was trained on
  for (const question of asked) {
    expect(screen.getByText("STAND-IN base: " + question)).toBeInTheDocument();
    expect(screen.getByText("STAND-IN tuned (256): " + question)).toBeInTheDocument();
  }
  expect(screen.getAllByText("Prima: modello di base")).toHaveLength(asked.length);
  expect(screen.getAllByText("Dopo: modello addestrato")).toHaveLength(asked.length);
}, 60000);

it.skipIf(!hasPython)("shows no comparison at all after a simulation, and asks the service nothing", async () => {
  await open("sim");
  goTo(/Addestra/);
  expect(screen.getByText(/In simulazione nessun peso viene addestrato/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Avvia la simulazione" }));
  await screen.findByRole("button", { name: "Ferma" });
  goTo(/Prima e dopo/);
  expect(screen.getByRole("alert").textContent).toContain("questo run era una simulazione");
  expect(screen.getByRole("alert").textContent).toContain("GPU");
  expect(screen.queryByRole("button", { name: "Avvia il confronto" })).toBeNull();
  expect(screen.queryByText("Prima: modello di base")).toBeNull();
  expect(sent).toEqual([]); // neither /train nor /compare was called
}, 30000);

it("explains what is missing before any training, without a comparison button", async () => {
  localStorage.setItem("mylai.cfg", JSON.stringify({ mode: "sim" }));
  render(<I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>);
  await screen.findByRole("button", { name: "start engine (sim)" });
  expect(screen.getByText(/per citare dati e fatti precisi è più sicuro allegare i documenti nella Chat/)).toBeInTheDocument();
  goTo(/Esempi/);
  expect(screen.getByText(/Serve il motore locale in funzione con un modello vero/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Genera con il modello locale" })).toBeNull();
  goTo(/Addestra/);
  expect(screen.getByRole("alert").textContent).toContain("non scrive testo"); // the default model is an embedding model
  expect(screen.getByRole("button", { name: "Avvia la simulazione" })).toBeDisabled();
  goTo(/Prima e dopo/);
  expect(screen.getByRole("alert").textContent).toContain("Prima addestra il modello");
  expect(screen.queryByRole("button", { name: "Avvia il confronto" })).toBeNull();
});

it.skipIf(!hasPython)("erases what the job left on the real service only after a confirmation, with or without the adapter", async () => {
  await open("live");
  goTo(/Addestra/);
  // Local service: said plainly, without an alarm.
  expect(screen.getByText(/Il servizio è su questo computer: gli esempi non escono in rete\. Restano salvati in chiaro nella cartella del servizio/)).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Dati rimasti sul servizio di addestramento" })).toBeNull(); // nothing sent yet
  fireEvent.click(screen.getByRole("button", { name: "Avvia l'addestramento" }));
  await screen.findByRole("button", { name: "Continua: prima e dopo" }, { timeout: 15000 });
  const card = screen.getByRole("region", { name: "Dati rimasti sul servizio di addestramento" });
  const job = /job ([0-9a-f]{16})/.exec(card.textContent ?? "")?.[1];
  expect(job).toBeTruthy();
  const dir = join(JOBS, job!);
  expect(readFileSync(join(dir, "samples.jsonl"), "utf8")).toMatch(/Domanda \d+-\d\?/); // the examples, in clear text, on the service
  expect(card.textContent).toMatch(/salvati in chiaro nella cartella del servizio/);

  // Cancel: nothing is asked of the service.
  fireEvent.click(within(card).getByRole("button", { name: "Elimina i dati dal servizio" }));
  let dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toMatch(/Scegli se tenere l'adattatore addestrato/);
  fireEvent.click(within(dialog).getByRole("button", { name: "Annulla" }));
  expect(sent.some((c) => c.method === "DELETE")).toBe(false);
  expect(existsSync(join(dir, "samples.jsonl"))).toBe(true);

  // Delete the data, keep the adapter.
  fireEvent.click(within(card).getByRole("button", { name: "Elimina i dati dal servizio" }));
  dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Elimina i dati, tieni l'adattatore" }));
  await waitFor(() => expect(readdirSync(dir).sort()).toEqual(["adapter", "config.json", "progress.json"]));
  const kept = sent.find((c) => c.method === "DELETE");
  expect(kept).toMatchObject({ url: `${BASE}/train/${job}/data`, auth: "Bearer " + KEY });
  await within(card).findByText(/Sul servizio resta solo l'adattatore addestrato/);
  // The adapter is still there: the comparison is still offered.
  goTo(/Prima e dopo/);
  expect(screen.getByRole("button", { name: "Avvia il confronto" })).toBeEnabled();

  // Delete the adapter too: the folder goes, and the comparison says why it is no longer possible.
  fireEvent.click(screen.getByRole("button", { name: "Elimina anche l'adattatore" }));
  dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Elimina l'adattatore" }));
  await waitFor(() => expect(existsSync(dir)).toBe(false));
  expect(sent.filter((c) => c.method === "DELETE").at(-1)).toMatchObject({ url: `${BASE}/train/${job}`, auth: "Bearer " + KEY });
  await waitFor(() => expect(screen.queryByRole("region", { name: "Dati rimasti sul servizio di addestramento" })).toBeNull());
  expect(screen.getByRole("alert").textContent).toMatch(/hai eliminato l'adattatore addestrato dal servizio/);
  expect(screen.queryByRole("button", { name: "Avvia il confronto" })).toBeNull();
}, 60000);

it("warns, before training, that with a service on another computer the documents leave this one", async () => {
  localStorage.setItem("mylai.train", JSON.stringify({ mode: "live", trainBase: "https://gpu.example.com", steps: 10, model: "qwen3-0.6b" }));
  render(<I18nProvider><AppProvider><Harness /></AppProvider></I18nProvider>);
  goTo(/Addestra/);
  const warning = screen.getAllByRole("alert").find((el) => /su un altro computer/.test(el.textContent ?? ""));
  expect(warning?.textContent).toMatch(/gli esempi \(testo tratto dai tuoi documenti\) escono da questo computer/);
  expect(warning?.textContent).toMatch(/restano salvati in chiaro, leggibili da chi lo amministra, finché non li elimini/);
  expect(screen.queryByText(/gli esempi non escono in rete/)).toBeNull();
  // On this computer the same place says the opposite, and simulation says neither.
  fireEvent.change(screen.getByLabelText("Indirizzo del servizio di addestramento"), { target: { value: "http://127.0.0.1:8090" } });
  expect(screen.getByText(/Il servizio è su questo computer: gli esempi non escono in rete/)).toBeInTheDocument();
  expect(screen.queryByText(/su un altro computer/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Indirizzo del servizio di addestramento"), { target: { value: "http://192.168.1.20:8090" } });
  expect(screen.getAllByRole("alert").some((el) => /su un altro computer/.test(el.textContent ?? ""))).toBe(true);
});
