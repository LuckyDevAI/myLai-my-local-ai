/**
 * State of the guided path "Train your model" (documents -> examples -> training -> before/after).
 * It lives in the store so it survives a change of page. Documents are read on this computer;
 * examples are written by the local engine only when the user asks, and are marked as such;
 * the comparison is asked to the training service and is never produced here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DOC_ACCEPT, DocumentError, documentErrorText, extractDocument } from "@/lib/mylai/documents";
import { GUIDED_LIMITS, chooseHoldout, compareBlock, comparisonQuestions, generationMessages, newExample, parseGenerated, passagesOf, spread, trainedPrompts, trainingSamples, type Example, type GuidedDoc, type Question } from "@/lib/mylai/guided";
import { newId } from "@/lib/mylai/ids";
import { streamChat } from "@/lib/mylai/live";
import { TrainerError, getCompare, startCompare, stopCompare, type CompareResult } from "@/lib/mylai/trainer-client";
import { trainerErrorText } from "@/lib/mylai/trainer-errors";

type L2 = (it: string, en: string) => string;
export interface DoneJob { id: string; base: string; key: string | null }
export interface GuidedRun { mode: "sim" | "live"; trained: string[]; samples: number; model: string }
export interface CompareState { state: "idle" | "running" | "done" | "stopped" | "error"; total: number; device: string | null; results: CompareResult[]; questions: Question[]; error: string; model: string }
const NO_COMPARE: CompareState = { state: "idle", total: 0, device: null, results: [], questions: [], error: "", model: "" };

export interface GuidedDeps {
  L: { current: L2 };
  /** The local engine, only when it is a real one that answers (never the simulated engine). */
  engine: { base: string; model: string } | null;
  trainMode: "sim" | "live";
  trainBase: string;
  trainModel: string;
  training: boolean;
  tState: "idle" | "running" | "done" | "stopped" | "error";
  doneJob: DoneJob | null;
  /** True when the user erased the trained adapter of the last job from the service. */
  adapterDeleted: boolean;
  /** False when the last run was started from Configure with a dataset file: then it is not this path's run. */
  guidedRun: boolean;
  memoryKey: string | null;
  tokenSet: boolean;
  memoryToken: string | null;
  startTrain: (override: { samples: unknown[] }) => Promise<boolean>;
  pushLog: (level: "info" | "warn" | "err", text: string) => void;
}

export function useGuided(deps: GuidedDeps) {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const [docs, setDocs] = useState<GuidedDoc[]>([]);
  const [docErrors, setDocErrors] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [examples, setExamples] = useState<Example[]>([]);
  const [gen, setGen] = useState({ running: false, done: 0, total: 0, failed: 0 });
  const [typed, setTyped] = useState("");
  const [run, setRun] = useState<GuidedRun | null>(null);
  const [cmp, setCmp] = useState<CompareState>(NO_COMPARE);
  const genAbort = useRef<AbortController | null>(null);
  const cmpRef = useRef<{ id: string; base: string; key: string | null } | null>(null);
  const cmpPoll = useRef<ReturnType<typeof setInterval> | null>(null);
  const examplesRef = useRef(examples);
  examplesRef.current = examples;

  const passages = useMemo(() => passagesOf(docs), [docs]);

  const addFiles = useCallback(async (files: File[]) => {
    const T = depsRef.current.L.current;
    setReading(true);
    const errors: string[] = [];
    const added: GuidedDoc[] = [];
    for (const file of files) {
      try {
        const doc = await extractDocument(file);
        added.push({ id: newId(), name: doc.name, text: doc.text, ...(doc.pages ? { pages: doc.pages } : {}) });
      } catch (error) {
        errors.push(error instanceof DocumentError ? T(...documentErrorText(error)) : T(`«${file.name}»: il file non è leggibile.`, `"${file.name}": the file cannot be read.`));
      }
    }
    setDocs((current) => {
      const room = Math.max(0, GUIDED_LIMITS.docs - current.length);
      if (added.length > room) errors.push(T(`Puoi usare al massimo ${GUIDED_LIMITS.docs} documenti: ${added.length - room} non aggiunti.`, `You can use at most ${GUIDED_LIMITS.docs} documents: ${added.length - room} not added.`));
      return [...current, ...added.slice(0, room)];
    });
    setDocErrors(errors);
    setReading(false);
  }, []);
  const removeDoc = useCallback((id: string) => setDocs((d) => d.filter((x) => x.id !== id)), []);

  const append = useCallback((more: Example[]) => setExamples((current) => [...current, ...more].slice(0, GUIDED_LIMITS.examples)), []);

  /** Ask the local engine for question-and-answer pairs, one passage at a time. Every result is marked "model". */
  const generate = useCallback(async (count: number) => {
    const { engine, L, pushLog } = depsRef.current;
    const T = L.current;
    if (!engine || genAbort.current) return;
    const chosen = spread(passagesOf(docs), Math.max(1, Math.min(count, GUIDED_LIMITS.passages)));
    if (!chosen.length) return;
    const controller = new AbortController();
    genAbort.current = controller;
    setGen({ running: true, done: 0, total: chosen.length, failed: 0 });
    let failed = 0;
    let made = 0;
    try {
      for (let i = 0; i < chosen.length && !controller.signal.aborted; i++) {
        const passage = chosen[i]!;
        let answer = "";
        try {
          await streamChat({ base: engine.base, model: engine.model, messages: generationMessages(passage, GUIDED_LIMITS.perPassage), temperature: 0.3, maxTokens: 900, signal: controller.signal, onToken: (t) => { answer += t; } });
        } catch {
          if (controller.signal.aborted) break;
        }
        const pairs = parseGenerated(answer);
        if (pairs.length) {
          made += pairs.length;
          append(pairs.map((p) => newExample("qa", "model", passage.source, p.prompt, p.completion)));
        } else failed++;
        setGen({ running: true, done: i + 1, total: chosen.length, failed });
      }
    } finally {
      genAbort.current = null;
      setGen((g) => ({ ...g, running: false }));
      setExamples((current) => (current.some((e) => e.holdout) ? current : chooseHoldout(current)));
      pushLog("info", T(`Percorso guidato: ${made} esempi scritti dal modello locale ${engine.model}, ${failed} passaggi senza esempi utilizzabili.`, `Guided path: ${made} examples written by the local model ${engine.model}, ${failed} passages without usable examples.`));
    }
  }, [docs, append]);
  const stopGenerate = useCallback(() => genAbort.current?.abort(), []);

  const addPassages = useCallback(() => append(passagesOf(docs).map((p) => newExample("text", "passage", p.source, p.text))), [docs, append]);
  const addManual = useCallback(() => append([newExample("qa", "manual", "", "", "")]), [append]);
  const updateExample = useCallback((id: string, patch: Partial<Pick<Example, "prompt" | "completion" | "holdout">>) => setExamples((current) => current.map((e) => (e.id === id ? { ...e, ...patch, ...("prompt" in patch || "completion" in patch ? { edited: true } : {}) } : e))), []);
  const removeExample = useCallback((id: string) => setExamples((current) => current.filter((e) => e.id !== id)), []);
  const clearExamples = useCallback(() => setExamples([]), []);
  const autoHoldout = useCallback(() => setExamples((current) => chooseHoldout(current)), []);

  const stopPolling = () => {
    if (cmpPoll.current) clearInterval(cmpPoll.current);
    cmpPoll.current = null;
  };

  /** Step 3: train on every usable example that is not held out. Remembers exactly what was sent. */
  const train = useCallback(async () => {
    const d = depsRef.current;
    const samples = trainingSamples(examplesRef.current);
    if (samples.length < GUIDED_LIMITS.minTraining || d.training) return false;
    const next: GuidedRun = { mode: d.trainMode, trained: trainedPrompts(examplesRef.current), samples: samples.length, model: d.trainModel };
    stopPolling();
    cmpRef.current = null;
    setCmp(NO_COMPARE);
    const ok = await d.startTrain({ samples });
    if (ok) setRun(next);
    return ok;
  }, []);

  const runState = run && deps.guidedRun ? { mode: run.mode, state: deps.tState, jobId: deps.doneJob?.id ?? null, adapterDeleted: deps.adapterDeleted } : null;
  const block = compareBlock(runState);
  const typedLines = useMemo(() => typed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), [typed]);
  const plan = useMemo(() => comparisonQuestions(examples, typedLines, run?.trained ?? trainedPrompts(examples)), [examples, typedLines, run]);

  /** Step 4: the service answers each question with the base model and with the trained adapter. */
  const compare = useCallback(async () => {
    const d = depsRef.current;
    const T = d.L.current;
    const job = d.doneJob;
    if (block !== null || !job || !run || !d.guidedRun || cmpRef.current || !plan.questions.length) return;
    const questions = plan.questions;
    setCmp({ ...NO_COMPARE, state: "running", total: questions.length, questions, model: run.model });
    const fail = (error: unknown) => {
      const code = error instanceof TrainerError ? error.code : "unreachable";
      const text = T(...trainerErrorText(code, job.base, error instanceof TrainerError ? error.status : 0));
      stopPolling();
      cmpRef.current = null;
      setCmp((c) => ({ ...c, state: "error", error: text }));
      d.pushLog("err", text);
    };
    try {
      const id = await startCompare(job.base, job.id, questions.map((q) => q.question), GUIDED_LIMITS.answerTokens, { key: job.key, ...(d.tokenSet ? { token: { memory: d.memoryToken } } : {}) });
      cmpRef.current = { id, base: job.base, key: job.key };
      d.pushLog("info", T(`Confronto prima e dopo: ${questions.length} domande inviate al servizio di addestramento.`, `Before/after comparison: ${questions.length} questions sent to the training service.`));
      let misses = 0;
      cmpPoll.current = setInterval(() => {
        const current = cmpRef.current;
        if (!current) return;
        getCompare(current.base, current.id, current.key).then((s) => {
          if (cmpRef.current !== current) return;
          misses = 0;
          setCmp((c) => ({ ...c, state: s.state, device: s.device ?? null, results: s.results, error: s.state === "error" ? T("Il servizio ha segnalato un errore: ", "The service reported an error: ") + (s.error ?? "") : "" }));
          if (s.state !== "running") {
            stopPolling();
            cmpRef.current = null;
            if (s.state === "done") toast.success(T("Confronto completato.", "Comparison finished."));
          }
        }).catch((error: unknown) => {
          if (cmpRef.current !== current) return;
          const code = error instanceof TrainerError ? error.code : "unreachable";
          if (code !== "unreachable" || ++misses >= 5) fail(error);
        });
      }, 1000);
    } catch (error) {
      fail(error);
    }
  }, [block, run, plan]);

  const stopComparing = useCallback(async () => {
    const current = cmpRef.current;
    const d = depsRef.current;
    if (!current) return;
    try {
      const s = await stopCompare(current.base, current.id, current.key);
      if (cmpRef.current !== current) return;
      stopPolling();
      cmpRef.current = null;
      setCmp((c) => ({ ...c, state: s.state, results: s.results, device: s.device ?? c.device }));
    } catch {
      toast.error(d.L.current("Il servizio non ha ricevuto la richiesta di arresto: il confronto è ancora in corso.", "The service did not receive the stop request: the comparison is still running."));
    }
  }, []);

  useEffect(() => () => { genAbort.current?.abort(); stopPolling(); }, []);

  return {
    accept: DOC_ACCEPT, docs, docErrors, reading, addFiles, removeDoc, passages,
    examples, gen, generate, stopGenerate, addPassages, addManual, updateExample, removeExample, clearExamples, autoHoldout,
    typed, setTyped, plan, run, block, train, cmp, compare, stopComparing,
  };
}
