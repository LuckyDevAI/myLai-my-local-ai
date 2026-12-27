/**
 * The application state: settings, the desktop engine, inference, chat, training, history and logs.
 * Sections: persistence · desktop setup · inference · chat · dataset · training.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { DEFAULT_INFER, DEFAULT_TRAIN, ENGINE_BASE, QUANTS, SIM_MODELS, TRAIN_MODELS, type InferConfig, type TrainConfig } from "@/lib/mylai/catalog";
import { DatasetError, parseDatasetText, type Dataset } from "@/lib/mylai/dataset";
import { desktop, errorCode, type AppInfo, type DesktopSettings, type EngineStatus, type PythonInfo, type TokenStatus, type UpdateState } from "@/lib/mylai/desktop";
import { clamp, fmtInt } from "@/lib/mylai/format";
import { summarize, type HardwareReport, type HardwareSummary } from "@/lib/mylai/hardware";
import { newId } from "@/lib/mylai/ids";
import { buildPrompt, estimateTokens, newNonce, nothingLeft, type ChatBubble, type ChatDoc } from "@/lib/mylai/chat-context";
import { chatRecords, projectRecords, titleFrom } from "@/lib/mylai/conversations";
import { useConversations } from "./use-conversations";
import { listModels, streamChat, type ChatMessage } from "@/lib/mylai/live";
import { MAX_CALLS_PER_ROUND, MAX_TOOL_ROUNDS, RESULT_CHARS, parseToolArguments, toolCatalog, toolResultMessage, type McpServerView, type ToolStep } from "@/lib/mylai/mcp-tools";
import { SimEngine, type EngineSnapshot, type LogEvent } from "@/lib/mylai/sim-engine";
import { SimTrainer, type TrainSnapshot } from "@/lib/mylai/sim-trainer";
import { TrainerError, deleteJob, getJob, startJob, stopJob } from "@/lib/mylai/trainer-client";
import { canSendKey, canSendToken } from "@/lib/mylai/trainer-rules";
import { trainerErrorText } from "@/lib/mylai/trainer-errors";
import { useGuided, type DoneJob } from "./use-guided";
import { THEME_IDS, type ThemeId } from "@/lib/mylai/themes";

// ---------------------------------------------------------------- types
export { THEME_IDS, type ThemeId } from "@/lib/mylai/themes";
export interface LogLine { id: string; at: number; level: "info" | "warn" | "err"; text: string }
export interface RunRecord { id: string; type: "inference" | "train"; date: string; model: string; method: string; dur: number; tokens: number; tps: number | null; loss: number | null; steps?: number; simulated: boolean; stopped?: boolean }
export type { ChatBubble } from "@/lib/mylai/chat-context";
export type SetupPhase = "browser" | "checking" | "need-python" | "python" | "engine" | "hardware" | "ready" | "unsupported" | "error";
export interface SetupState { phase: SetupPhase; done: number; total: number; error: string | null }
export interface ModelDownload { id: string; phase: string; done: number; total: number }

// ---------------------------------------------------------------- persistence
function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? ({ ...fallback, ...JSON.parse(raw) } as T) : fallback;
  } catch {
    return fallback;
  }
}
function loadRuns(): RunRecord[] {
  try {
    const list = JSON.parse(localStorage.getItem("mylai.runs") ?? "[]") as Partial<RunRecord>[];
    const seen = new Set<string>();
    return (Array.isArray(list) ? list : []).map((r) => {
      // Rows saved by an older version had numeric ids that restarted from 1: give them a unique one.
      const id = typeof r.id === "string" && !seen.has(r.id) ? r.id : newId();
      seen.add(id);
      return { ...r, id } as RunRecord;
    });
  } catch {
    return [];
  }
}

function useStore() {
  const { L, lang } = useI18n();
  const Lref = useRef(L);
  Lref.current = L;
  const bridge = desktop();

  const [theme, setThemeState] = useState<ThemeId>("dark");
  const [cfg, setCfg] = useState<InferConfig>(DEFAULT_INFER);
  const [tc, setTc] = useState<TrainConfig>(DEFAULT_TRAIN);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem("mylai.theme") as ThemeId | null;
    if (saved && THEME_IDS.includes(saved)) setThemeState(saved);
    setCfg(load("mylai.cfg", DEFAULT_INFER));
    setTc(load("mylai.train", DEFAULT_TRAIN));
    setRuns(loadRuns());
    if (!localStorage.getItem("mylai.tutorialDone")) setTutorialOpen(true);
    setLoaded(true);
  }, []);
  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
  }, [theme]);
  useEffect(() => {
    if (loaded) localStorage.setItem("mylai.cfg", JSON.stringify(cfg));
  }, [cfg, loaded]);
  useEffect(() => {
    if (loaded) localStorage.setItem("mylai.train", JSON.stringify(tc));
  }, [tc, loaded]);
  useEffect(() => {
    if (loaded) localStorage.setItem("mylai.runs", JSON.stringify(runs));
  }, [runs, loaded]);

  const setTheme = useCallback((next: ThemeId) => {
    localStorage.setItem("mylai.theme", next);
    setThemeState(next);
  }, []);
  const closeTutorial = useCallback(() => {
    localStorage.setItem("mylai.tutorialDone", "1");
    setTutorialOpen(false);
  }, []);
  const set = useCallback(<K extends keyof InferConfig>(key: K, value: InferConfig[K]) => setCfg((c) => ({ ...c, [key]: value })), []);
  const setT = useCallback(<K extends keyof TrainConfig>(key: K, value: TrainConfig[K]) => setTc((c) => ({ ...c, [key]: value })), []);
  const pushLog = useCallback((level: LogLine["level"], text: string) => setLogs((list) => [{ id: newId(), at: Date.now(), level, text }, ...list].slice(0, 400)), []);
  const addRun = useCallback((run: Omit<RunRecord, "id" | "date">) => setRuns((list) => [{ ...run, id: newId(), date: new Date().toISOString() }, ...list].slice(0, 100)), []);

  const eventText = useCallback((e: LogEvent): string => {
    const T = Lref.current;
    const a = e.args;
    switch (e.code) {
      case "sim.plan": return T(`Piano: ${a["hot"]} expert in VRAM, ${a["warm"]} in RAM, ${a["cold"]} su SSD`, `Plan: ${a["hot"]} experts in VRAM, ${a["warm"]} in RAM, ${a["cold"]} on SSD`);
      case "sim.dense": return T("Modello denso: nessun expert instradato, tutto il modello è residente.", "Dense model: no routed experts, the whole model is resident.");
      case "sim.trunkRam": return T(`Parte densa parzialmente in RAM (${a["gb"]} GB): la VRAM non basta.`, `Dense part partly in RAM (${a["gb"]} GB): not enough VRAM.`);
      case "sim.faults": return T(`Letture da SSD al ${a["pct"]}%: aumenta RAM o VRAM, o scegli una quantizzazione più piccola.`, `SSD reads at ${a["pct"]}%: add RAM or VRAM, or choose a smaller quantization.`);
      case "train.start": return T(`Run "${a["project"]}": ${a["model"]}, ${a["method"]}, ${a["steps"]} step, ${a["train"]} campioni di addestramento e ${a["val"]} di valutazione`, `Run "${a["project"]}": ${a["model"]}, ${a["method"]}, ${a["steps"]} steps, ${a["train"]} training and ${a["val"]} evaluation samples`);
      case "train.vram": return T(`VRAM stimata ${a["need"]} GB, disponibili ${a["have"]} GB: prova QLoRA o un batch più piccolo.`, `Estimated VRAM ${a["need"]} GB, available ${a["have"]} GB: try QLoRA or a smaller batch.`);
      case "train.eval": return T(`Valutazione allo step ${a["step"]}: loss ${a["loss"]}, validazione ${a["val"]}`, `Evaluation at step ${a["step"]}: loss ${a["loss"]}, validation ${a["val"]}`);
      case "train.simDone": return T(`Simulazione completata per "${a["project"]}". Nessun peso è stato addestrato.`, `Simulation finished for "${a["project"]}". No weights were trained.`);
      default: return e.code;
    }
  }, []);
  const pushEvents = useCallback((events: LogEvent[]) => {
    if (!events.length) return;
    setLogs((list) => [...events.map((e) => ({ id: e.id, at: Date.now(), level: e.level, text: eventText(e) })).reverse(), ...list].slice(0, 400));
  }, [eventText]);

  // ---------------------------------------------------------------- desktop setup
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [dsettings, setDsettings] = useState<DesktopSettings | null>(null);
  const [python, setPython] = useState<PythonInfo | null>(null);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [hw, setHw] = useState<HardwareReport | null>(null);
  const [setup, setSetup] = useState<SetupState>({ phase: bridge ? "checking" : "browser", done: 0, total: 0, error: null });
  const [installed, setInstalled] = useState<{ id: string; dir: string }[]>([]);
  const [modelDl, setModelDl] = useState<ModelDownload | null>(null);
  const [tokenStatus, setTokenStatus] = useState<TokenStatus | null>(null);
  const [memoryToken, setMemoryToken] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<TokenStatus | null>(null);
  const [memoryKey, setMemoryKey] = useState<string | null>(null);
  const [updates, setUpdates] = useState<UpdateState | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const hwSummary: HardwareSummary | null = useMemo(() => (hw ? summarize(hw) : null), [hw]);

  const applyBudgets = useCallback((report: HardwareReport) => {
    const s = summarize(report);
    setCfg((c) => ({ ...c, vram: clamp(Math.round(s.vramGB) || 4, 4, 48), ram: clamp(Math.round(s.ramGB / 4) * 4, 8, 128), backend: report.backend, budgetsFromHardware: true }));
  }, []);

  const measure = useCallback(async (quick = false) => {
    if (!bridge) return;
    setMeasuring(true);
    try {
      const report = await bridge.hardware.probe({ quick });
      setHw(report);
      applyBudgets(report);
      pushLog("info", Lref.current("Hardware misurato su questo computer.", "Hardware measured on this computer."));
      return report;
    } finally {
      setMeasuring(false);
    }
  }, [bridge, applyBudgets, pushLog]);

  /** First start: Python, then the engine files, then the hardware measurement. */
  const runSetup = useCallback(async () => {
    if (!bridge) return;
    try {
      setSetup({ phase: "checking", done: 0, total: 0, error: null });
      const py = await bridge.python.detect();
      setPython(py);
      if (!py) {
        setSetup({ phase: "need-python", done: 0, total: 0, error: null });
        return;
      }
      let st = await bridge.engine.status();
      setEngine(st);
      if (!st.supported) {
        setSetup({ phase: "unsupported", done: 0, total: 0, error: null });
        return;
      }
      if (!st.installed) {
        setSetup({ phase: "engine", done: 0, total: 0, error: null });
        st = await bridge.engine.install();
        setEngine(st);
      }
      setInstalled(await bridge.models.installed());
      const cached = await bridge.hardware.cached();
      if (cached) setHw(cached);
      else {
        setSetup({ phase: "hardware", done: 0, total: 0, error: null });
        await measure();
      }
      setSetup({ phase: "ready", done: 0, total: 0, error: null });
    } catch (error) {
      setSetup({ phase: "error", done: 0, total: 0, error: errorCode(error) });
    }
  }, [bridge, measure]);

  const installPython = useCallback(async () => {
    if (!bridge) return;
    try {
      setSetup({ phase: "python", done: 0, total: 0, error: null });
      setPython(await bridge.python.install());
      await runSetup();
    } catch (error) {
      setSetup({ phase: "error", done: 0, total: 0, error: errorCode(error) });
    }
  }, [bridge, runSetup]);

  const startedRef = useRef(false);
  useEffect(() => {
    if (!bridge || startedRef.current) return;
    startedRef.current = true;
    void bridge.app.info().then(setAppInfo);
    void bridge.settings.get().then(setDsettings);
    void bridge.token.status().then(setTokenStatus);
    void bridge.trainerKey?.status().then(setKeyStatus);
    void bridge.updates.get().then(setUpdates);
    void bridge.win.isMaximized().then(setMaximized);
    void runSetup();
    return bridge.onEvent((e) => {
      if (e.scope === "python" || e.scope === "engine-install") setSetup((s) => ({ ...s, done: Number(e["done"]) || 0, total: Number(e["total"]) || 0 }));
      else if (e.scope === "model") setModelDl({ id: String(e["modelId"]), phase: String(e["phase"]), done: Number(e["done"]) || 0, total: Number(e["total"]) || 0 });
      else if (e.scope === "engine-log") pushLog("info", String(e["line"]));
      else if (e.scope === "engine" && e["running"] === false) engineStopped.current();
      else if (e.scope === "app-update") setUpdates((u) => ({ ...(u ?? ({ mode: "manual", selfUpdate: false } as UpdateState)), ...(e as unknown as UpdateState) }));
      else if (e.scope === "window") setMaximized(Boolean(e["maximized"]));
    });
  }, [bridge, runSetup, pushLog]);

  const downloadModel = useCallback(async (id: string) => {
    if (!bridge) return;
    setModelDl({ id, phase: "starting", done: 0, total: 0 });
    try {
      const result = await bridge.models.install(id);
      setInstalled(result.models);
      toast.success(Lref.current("Modello scaricato.", "Model downloaded."));
    } catch (error) {
      if (errorCode(error) !== "cancelled") toast.error(Lref.current("Download non riuscito. Riprova: riprende da dove si era fermato.", "Download failed. Try again: it resumes where it stopped."));
      pushLog("err", errorCode(error));
    } finally {
      setModelDl(null);
    }
  }, [bridge, pushLog]);
  const cancelDownload = useCallback(() => void bridge?.models.cancelInstall(), [bridge]);

  const tokenSet = bridge ? Boolean(tokenStatus?.set) : Boolean(memoryToken);
  const saveToken = useCallback(async (value: string) => {
    if (bridge) setTokenStatus(await bridge.token.set(value));
    else setMemoryToken(value.trim() || null);
  }, [bridge]);
  const clearToken = useCallback(async () => {
    if (bridge) setTokenStatus(await bridge.token.clear());
    else setMemoryToken(null);
  }, [bridge]);

  // The training service key: encrypted by the desktop app; only in memory in a browser preview.
  const keySet = bridge ? Boolean(keyStatus?.set) : Boolean(memoryKey);
  const saveKey = useCallback(async (value: string) => {
    if (bridge) setKeyStatus(await bridge.trainerKey.set(value));
    else setMemoryKey(value.trim() || null);
  }, [bridge]);
  const clearKey = useCallback(async () => {
    if (bridge) setKeyStatus(await bridge.trainerKey.clear());
    else setMemoryKey(null);
  }, [bridge]);

  // ---------------------------------------------------------------- inference
  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [snap, setSnap] = useState<EngineSnapshot | null>(null);
  const [hist, setHist] = useState<number[]>([]);
  const [apiModel, setApiModel] = useState("");
  const [liveStats, setLiveStats] = useState({ tps: 0, ttft: 0, tokens: 0 });
  const engRef = useRef<SimEngine | null>(null);
  const startTs = useRef(0);
  const liveStatsRef = useRef(liveStats);
  liveStatsRef.current = liveStats;
  const simModel = SIM_MODELS.find((m) => m.id === cfg.model) ?? SIM_MODELS[0]!;
  /** The engine myLai itself manages (desktop, default address). */
  const managed = Boolean(bridge) && cfg.mode === "live" && cfg.liveBase.replace(/\/+$/, "") === ENGINE_BASE;

  useEffect(() => {
    if (!running || cfg.mode !== "sim") return;
    const id = setInterval(() => {
      const e = engRef.current;
      if (!e) return;
      e.tick(0.25);
      setSnap(e.snapshot());
      setHist((h) => [...h, e.tpsEMA].slice(-160));
      pushEvents(e.events.splice(0));
    }, 250);
    return () => clearInterval(id);
  }, [running, cfg.mode, pushEvents]);

  // MCP servers the user added (desktop only). Their tools are offered to the model in the chat.
  const [mcpServers, setMcpServers] = useState<McpServerView[]>([]);
  const [mcpEncryption, setMcpEncryption] = useState(true);
  const mcpRef = useRef<McpServerView[]>([]);
  mcpRef.current = mcpServers;
  const refreshMcp = useCallback(async () => {
    if (!bridge?.mcp) return;
    try {
      const state = await bridge.mcp.list();
      setMcpServers(state.servers);
      setMcpEncryption(state.encryption);
    } catch {
      /* the page shows the last known list */
    }
  }, [bridge]);
  useEffect(() => {
    if (!bridge?.mcp) return;
    void refreshMcp();
    return bridge.onEvent((event) => {
      if (event.scope === "mcp") void refreshMcp();
    });
  }, [bridge, refreshMcp]);
  // The confirmations the desktop app shows follow the language of the interface.
  useEffect(() => {
    void bridge?.app.setLanguage?.(lang);
  }, [bridge, lang]);
  /** Tools the model can ask for: only with a real engine, only from servers that are running. */
  const chatTools = useMemo(() => toolCatalog(bridge?.mcp && cfg.mode === "live" ? mcpServers : []), [bridge, cfg.mode, mcpServers]);
  const chatToolsRef = useRef(chatTools);
  chatToolsRef.current = chatTools;
  /** The context left for the conversation once the tool descriptions are counted. */
  const chatCtx = Math.max(256, cfg.ctx - (chatTools.specs.length ? estimateTokens(JSON.stringify(chatTools.specs)) : 0));

  // Conversations are saved on this computer only. `activeId` null = a new chat not started yet.
  const chats = useConversations();
  const conversations = useMemo(() => chatRecords(chats.convs), [chats.convs]);
  const projects = useMemo(() => projectRecords(chats.convs), [chats.convs]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const projectRef = useRef<string | null>(null);
  projectRef.current = activeProjectId;
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;
  /** The conversation the model is answering in (it may not be the one on screen). */
  const [busyConvId, setBusyConvId] = useState<string | null>(null);
  const msgs = useMemo(() => chats.convs.find((c) => c.id === activeId)?.messages ?? [], [chats.convs, activeId]);
  const busyConvRef = useRef<string | null>(null);
  busyConvRef.current = busyConvId;
  const [busy, setBusy] = useState(false);
  // Read at once by sendChat, so two quick sends cannot both pass before the next render.
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  const chatTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stopChat = useCallback(() => {
    if (chatTimer.current) clearInterval(chatTimer.current);
    chatTimer.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    // A tool confirmation still open is closed and counts as refused.
    void bridge?.mcp?.cancelPending();
    setBusy(false);
    setBusyConvId(null);
    chats.flush();
  }, [chats.flush, bridge]);

  const engineStopped = useRef(() => {});
  engineStopped.current = () => {
    if (running && cfg.mode === "live" && managed) {
      setRunning(false);
      stopChat();
      pushLog("warn", L("Il motore si è fermato.", "The engine stopped."));
    }
  };

  const startEngine = useCallback(async (): Promise<boolean> => {
    const T = Lref.current;
    if (cfg.mode === "sim") {
      engRef.current = new SimEngine(cfg, simModel);
      setSnap(engRef.current.snapshot());
      setHist([]);
      startTs.current = Date.now();
      setRunning(true);
      pushLog("info", T(`Simulazione avviata: ${simModel.name}, ${QUANTS[cfg.quant].label}`, `Simulation started: ${simModel.name}, ${QUANTS[cfg.quant].label}`));
      return true;
    }
    setStarting(true);
    try {
      let model = cfg.liveModel;
      if (managed && bridge) {
        if (!installed.some((m) => m.id === cfg.liveModel)) {
          toast.error(T("Scegli prima un modello scaricato.", "Choose a downloaded model first."));
          return false;
        }
        const status = await bridge.serve.start({ modelId: cfg.liveModel, ctx: cfg.ctx });
        model = status.modelId ?? cfg.liveModel;
      } else {
        const ids = await listModels(cfg.liveBase);
        model = ids.includes(cfg.liveModel) ? cfg.liveModel : (ids[0] ?? cfg.liveModel);
      }
      setApiModel(model);
      startTs.current = Date.now();
      setLiveStats({ tps: 0, ttft: 0, tokens: 0 });
      setHist([]);
      setRunning(true);
      pushLog("info", T(`Motore pronto su ${cfg.liveBase} (${model})`, `Engine ready on ${cfg.liveBase} (${model})`));
      return true;
    } catch (error) {
      const code = errorCode(error);
      toast.error(code === "python-missing" ? T("Python non trovato: completa la preparazione nell'Hub dei modelli.", "Python not found: finish the setup in the Model hub.") : T("Motore non raggiungibile.", "Engine not reachable."));
      pushLog("err", T("Avvio del motore non riuscito: ", "Engine start failed: ") + code);
      return false;
    } finally {
      setStarting(false);
    }
  }, [cfg, simModel, managed, bridge, installed, pushLog]);

  const stopEngine = useCallback(async () => {
    stopChat();
    const dur = (Date.now() - startTs.current) / 1000;
    if (cfg.mode === "sim" && engRef.current) {
      const s = engRef.current.snapshot();
      addRun({ type: "inference", model: simModel.name, method: cfg.backend.toUpperCase(), dur, tokens: s.tokens, tps: s.tokens / Math.max(1, dur), loss: null, simulated: true });
    } else if (cfg.mode === "live") {
      const tokens = liveStatsRef.current.tokens;
      addRun({ type: "inference", model: apiModel || cfg.liveModel, method: "Live", dur, tokens, tps: liveStatsRef.current.tps || null, loss: null, simulated: false });
      if (managed && bridge) await bridge.serve.stop();
    }
    setRunning(false);
    pushLog("info", Lref.current("Motore fermato.", "Engine stopped."));
  }, [cfg, simModel, apiModel, managed, bridge, addRun, pushLog, stopChat]);

  // ---------------------------------------------------------------- chat
  /** Returns true only when the message was accepted and added to the chat: the caller clears
   *  its field only then, so text typed while the model is answering is never lost.
   *  The reply is written to the conversation it was asked in, whichever one is on screen. */
  const sendChat = useCallback((text: string, docs: ChatDoc[] = []): boolean => {
    const prompt = text.trim();
    const T = Lref.current;
    if ((!prompt && !docs.length) || busy || busyRef.current) return false;
    if (!running) {
      toast(T("Avvia prima il motore dalla pagina Inferenza.", "Start the engine first from the Inference page."));
      return false;
    }
    if (cfg.mode === "sim" && !engRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    const current = chats.ref.current.find((c) => c.id === activeRef.current);
    const question: ChatBubble = { id: newId(), role: "user", content: prompt, ...(docs.length ? { docs } : {}) };
    const history = [...(current?.messages ?? []), question];
    // What the model receives this turn, and what does not fit: shown under the message, never cut silently.
    const catalog = chatToolsRef.current;
    const plan = buildPrompt({ history, contextTokens: chatCtx, replyTokens: cfg.maxTok, nonce: newNonce(), tools: catalog.specs.length > 0 });
    if (!nothingLeft(plan.left)) question.left = plan.left;
    const answerId = newId();
    const answer: ChatBubble = { id: answerId, role: "assistant", content: "" };
    const now = Date.now();
    const convId = current?.id ?? newId();
    if (current) chats.update(convId, (c) => ({ ...c, updatedAt: now, messages: [...c.messages, question, answer] }), true);
    else {
      chats.add({ id: convId, title: titleFrom(prompt, docs[0]?.name), titleEdited: false, createdAt: now, updatedAt: now, messages: [question, answer], ...(projectRef.current && chats.ref.current.some((c) => c.kind === "project" && c.id === projectRef.current) ? { projectId: projectRef.current } : {}) });
      setActiveId(convId);
    }
    setBusyConvId(convId);
    const patch = (change: (m: ChatBubble) => ChatBubble, save = false) => chats.update(convId, (c) => ({ ...c, updatedAt: Date.now(), messages: c.messages.map((m) => (m.id === answerId ? change(m) : m)) }), save);
    const append = (chunk: string) => patch((m) => ({ ...m, content: m.content + chunk }));
    const finish = (stats?: ChatBubble["stats"]) => {
      patch((m) => (stats ? { ...m, stats } : m), true);
      setBusyConvId(null);
    };
    if (cfg.mode === "sim") {
      const s = engRef.current!.snapshot();
      const reply = T(
        `Questa è una risposta simulata: nessun modello ha letto «${prompt.slice(0, 80)}». Con ${simModel.name} il piano tiene ${fmtInt(s.hot, lang)} expert in VRAM, ${fmtInt(s.warm, lang)} in RAM e ${fmtInt(s.cold, lang)} su SSD, a circa ${s.tps.toFixed(1)} token al secondo. Per risposte vere scegli la modalità Motore reale nella pagina Inferenza.`,
        `This is a simulated answer: no model read "${prompt.slice(0, 80)}". With ${simModel.name} the plan keeps ${fmtInt(s.hot, lang)} experts in VRAM, ${fmtInt(s.warm, lang)} in RAM and ${fmtInt(s.cold, lang)} on SSD, at about ${s.tps.toFixed(1)} tokens per second. For real answers choose the Real engine mode on the Inference page.`,
      );
      const words = reply.split(" ");
      const maxW = Math.min(words.length, Math.round(cfg.maxTok * 0.75));
      const delay = clamp(1000 / (s.tps * 0.75), 12, 2000);
      const ttft = 60;
      let i = 0;
      const t0 = performance.now();
      chatTimer.current = setInterval(() => {
        if (i >= maxW) {
          if (chatTimer.current) clearInterval(chatTimer.current);
          chatTimer.current = null;
          setBusy(false);
          finish({ ttft, tps: maxW / 0.75 / Math.max(0.1, (performance.now() - t0) / 1000), sim: true });
          return;
        }
        append((i ? " " : "") + (words[i++] ?? ""));
      }, delay);
      return true;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const t0 = performance.now();
    let first = 0;
    let chars = 0;
    const previousTokens = liveStatsRef.current.tokens;
    let lastSample = t0;
    const report = () => {
      const elapsed = (performance.now() - (first || t0)) / 1000;
      const tps = chars / 3.5 / Math.max(0.1, elapsed);
      setLiveStats({ tps, ttft: first ? first - t0 : 0, tokens: previousTokens + chars / 3.5 });
      setHist((h) => [...h, tps].slice(-160));
    };
    // One MCP tool request: shown in the conversation, run only if the user agrees in the desktop app's own window.
    const toolNonce = newNonce();
    const runTool = async (name: string, rawArgs: string): Promise<string> => {
      const route = catalog.byName.get(name);
      const stepId = newId();
      const step: ToolStep = { id: stepId, server: route?.server ?? "?", tool: route?.tool ?? name, args: rawArgs, status: "waiting" };
      patch((m) => ({ ...m, tools: [...(m.tools ?? []), step] }), true);
      const setStep = (change: Partial<ToolStep>) => patch((m) => ({ ...m, tools: (m.tools ?? []).map((t) => (t.id === stepId ? { ...t, ...change } : t)) }), true);
      const parsed = parseToolArguments(rawArgs);
      if (!route || !parsed.ok || !bridge?.mcp) {
        setStep({ status: "invalid" });
        return toolResultMessage(route ? "Error: the arguments are not a JSON object. Nothing was run." : "Error: there is no tool with this name. Nothing was run.", toolNonce);
      }
      try {
        const result = await bridge.mcp.call({ id: route.serverId, tool: route.tool, args: parsed.value });
        const shown = result.text.slice(0, RESULT_CHARS);
        const cut = result.total > shown.length ? { shown: shown.length, total: result.total } : undefined;
        setStep({ status: result.ok ? "done" : "failed", result: shown, ...(cut ? { cut } : {}) });
        return toolResultMessage(shown, toolNonce, cut);
      } catch (error) {
        const code = errorCode(error);
        const denied = code === "mcp-denied";
        setStep({ status: denied ? "denied" : "failed", error: code });
        return toolResultMessage(denied ? "The user did not allow this tool call. Nothing was run. Do not ask again unless the user requests it." : "Error: the tool call failed (" + code + ").", toolNonce);
      }
    };
    void (async () => {
    try {
      const messages: ChatMessage[] = [...plan.messages];
      for (let round = 0; ; round++) {
        let roundText = "";
        const out = await streamChat({ base: cfg.liveBase, model: apiModel, messages, temperature: cfg.temp, maxTokens: cfg.maxTok, signal: controller.signal, ...(catalog.specs.length ? { tools: catalog.specs } : {}), onToken: (d) => {
          if (!first) first = performance.now();
          chars += d.length;
          roundText += d;
          append(d);
          if (performance.now() - lastSample >= 250) {
            report();
            lastSample = performance.now();
          }
        } });
        // A tool request is followed only when tools were offered in this very request.
        if (!out.toolCalls.length || !catalog.specs.length || controller.signal.aborted) break;
        if (round >= MAX_TOOL_ROUNDS) {
          append((roundText ? "\n\n" : "") + T(`Mi fermo qui: il modello ha chiesto strumenti per ${MAX_TOOL_ROUNDS} volte di seguito.`, `Stopping here: the model asked for tools ${MAX_TOOL_ROUNDS} times in a row.`));
          break;
        }
        const calls = out.toolCalls.slice(0, MAX_CALLS_PER_ROUND);
        messages.push({ role: "assistant", content: roundText, tool_calls: calls });
        for (const call of calls) {
          // Each request is asked on its own: an earlier answer never covers a later one.
          const content = controller.signal.aborted ? toolResultMessage("The user stopped the answer. Nothing was run.", toolNonce) : await runTool(call.function.name, call.function.arguments);
          messages.push({ role: "tool", tool_call_id: call.id, content });
        }
        if (controller.signal.aborted) break;
        if (roundText) append("\n\n");
      }
      const dur = (performance.now() - t0) / 1000;
      const tps = chars / 3.5 / Math.max(0.1, dur - (first ? first - t0 : 0) / 1000);
      report();
      finish({ ttft: Math.round(first ? first - t0 : 0), tps, sim: false });
    } catch (error) {
      if (chars) report();
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        append("\n" + T("Il motore non ha risposto.", "The engine did not answer."));
        pushLog("err", String(error));
      }
      finish();
    }
    abortRef.current = null;
    setBusy(false);
    })();
    return true;
  }, [busy, running, cfg, chatCtx, bridge, simModel, apiModel, lang, pushLog, chats.ref, chats.add, chats.update]);
  /** A new, empty chat on screen. A reply still being written continues in its own conversation. */
  const newChat = useCallback(() => setActiveId(null), []);
  const openChat = useCallback((id: string) => {
    const c = chats.ref.current.find((c) => c.id === id && c.kind !== "project");
    if (!c) return;
    setActiveId(id);
    setActiveProjectId(chats.ref.current.some((p) => p.kind === "project" && p.id === c.projectId) ? c.projectId ?? null : null);
  }, [chats.ref]);
  const renameChat = useCallback((id: string, title: string) => {
    const next = title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (next) chats.update(id, (c) => ({ ...c, title: next, titleEdited: true }), true);
  }, [chats.update]);
  const deleteChat = useCallback((id: string) => {
    if (busyConvRef.current === id) stopChat();
    chats.remove(id);
    if (activeRef.current === id) setActiveId(null);
  }, [chats.remove, stopChat]);
  const deleteAllChats = useCallback(() => {
    stopChat();
    for (const c of chatRecords(chats.ref.current)) chats.remove(c.id);
    setActiveId(null);
  }, [chats.ref, chats.remove, stopChat]);
  const createProject = useCallback((title: string) => {
    const name = title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!name || !chats.ready) return;
    const id = newId();
    const now = Date.now();
    chats.add({ id, title: name, titleEdited: true, createdAt: now, updatedAt: now, messages: [], kind: "project" });
    setActiveProjectId(id);
    setActiveId(null);
  }, [chats.ready, chats.add]);
  const moveChat = useCallback((id: string, projectId: string | null) => {
    if (projectId && !chats.ref.current.some((p) => p.kind === "project" && p.id === projectId)) return;
    chats.update(id, (c) => {
      const { projectId: old, ...rest } = c;
      return { ...rest, ...(projectId ? { projectId } : {}) };
    }, true);
    if (activeRef.current === id) setActiveProjectId(projectId);
  }, [chats.ref, chats.update]);
  const deleteProject = useCallback((id: string) => {
    if (!chats.ref.current.some((p) => p.kind === "project" && p.id === id)) return;
    // Chats are kept even if a write fails or the app closes between these operations.
    for (const c of chatRecords(chats.ref.current)) if (c.projectId === id) moveChat(c.id, null);
    chats.remove(id);
    if (projectRef.current === id) setActiveProjectId(null);
  }, [chats.ref, chats.remove, moveChat]);

  // ---------------------------------------------------------------- dataset
  const [ds, setDs] = useState<Dataset | null>(null);
  const [dsErr, setDsErr] = useState("");
  const loadDataset = useCallback(async (file: File | undefined, semi = tc.semi) => {
    if (!file) return;
    const T = Lref.current;
    setDsErr("");
    try {
      const d = parseDatasetText(file.name, await file.text(), file.size, semi);
      setDs(d);
      setTc((c) => ({ ...c, textCol: d.columns.includes("text") ? "text" : (d.columns[0] ?? ""), completionCol: d.columns.includes("completion") ? "completion" : "" }));
      pushLog("info", T(`Dataset "${d.name}": ${d.rows.length} righe, colonne: ${d.columns.join(", ")}`, `Dataset "${d.name}": ${d.rows.length} rows, columns: ${d.columns.join(", ")}`));
    } catch (error) {
      setDs(null);
      const code = error instanceof DatasetError ? error.code : "invalid";
      setDsErr(code === "unsupported" ? T("Formato non supportato. Usa CSV, JSONL, JSON, TXT o MD.", "Unsupported format. Use CSV, JSONL, JSON, TXT or MD.") : code === "empty" ? T("Il file non contiene righe.", "The file has no rows.") : T("Il file non è leggibile: controlla il formato e il delimitatore.", "The file cannot be read: check its format and delimiter."));
    }
  }, [tc.semi, pushLog]);

  // ---------------------------------------------------------------- training
  const [training, setTraining] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [tSnap, setTSnap] = useState<TrainSnapshot | null>(null);
  const [tHist, setTHist] = useState<{ l: number; v: number | null }[]>([]);
  const [tState, setTState] = useState<"idle" | "running" | "done" | "stopped" | "error">("idle");
  const [runMode, setRunMode] = useState<"sim" | "live">("sim");
  const trRef = useRef<SimTrainer | null>(null);
  const jobRef = useRef<{ id: string; base: string; key: string | null } | null>(null);
  /** The last job the service trained to the end: the only thing a before/after comparison may use. */
  const [doneJob, setDoneJob] = useState<DoneJob | null>(null);
  /** The last job sent to the training service: its examples are on that service until they are deleted. `data`: what is still there. */
  const [adapterDeleted, setAdapterDeleted] = useState(false);
  const [serviceJob, setServiceJob] = useState<(DoneJob & { data: "all" | "adapter" }) | null>(null);
  /** Whether the current or last run was started by the guided path (its examples) or from Configure (a dataset file). */
  const [guidedRun, setGuidedRun] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tStart = useRef(0);
  const tm = TRAIN_MODELS.find((m) => m.id === tc.model) ?? TRAIN_MODELS[0]!;

  const finalizeTrain = useCallback((s: TrainSnapshot, how: "done" | "stopped" | "error", simulated: boolean) => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    jobRef.current = null;
    setTraining(false);
    setStopping(false);
    setTState(how);
    const T = Lref.current;
    if (how !== "error") addRun({ type: "train", model: tm.name, method: tc.method === "qlora" ? "QLoRA" : "LoRA", dur: (Date.now() - tStart.current) / 1000, tokens: s.tokens, tps: null, loss: s.step > 0 ? s.loss : null, steps: s.step, simulated, stopped: how === "stopped" });
    if (how === "done") toast.success(simulated ? T("Simulazione completata.", "Simulation finished.") : T("Addestramento completato.", "Training finished."));
    if (how === "stopped") pushLog("warn", simulated ? T("Simulazione fermata.", "Simulation stopped.") : T("Il servizio ha confermato: addestramento fermato.", "The service confirmed: training stopped."));
  }, [addRun, pushLog, tm.name, tc.method]);

  useEffect(() => {
    if (!training || runMode !== "sim") return;
    const id = setInterval(() => {
      const t = trRef.current;
      if (!t) return;
      t.tick(0.25);
      const s = t.snapshot();
      setTSnap(s);
      setTHist((h) => [...h, { l: s.loss, v: s.val }].slice(-240));
      pushEvents(t.events.splice(0));
      if (s.done) finalizeTrain(s, "done", true);
    }, 250);
    return () => clearInterval(id);
  }, [training, runMode, pushEvents, finalizeTrain]);

  /** `override.samples`: the examples of the guided path, used instead of the dataset file. */
  const startTrain = useCallback(async (override?: { samples: unknown[] }): Promise<boolean> => {
    const T = Lref.current;
    const given = Array.isArray(override?.samples) ? override.samples : null;
    if ((!ds && !given) || training) return false;
    tStart.current = Date.now();
    setTHist([]);
    setRunMode(tc.mode);
    setDoneJob(null);
    setAdapterDeleted(false);
    setGuidedRun(Boolean(given));
    if (tc.mode === "sim") {
      trRef.current = new SimTrainer(tc, tm, given ? given.length : (ds?.rows.length ?? 0), hwSummary ? hwSummary.vramGB : null);
      setTSnap(trRef.current.snapshot());
      setTState("running");
      setTraining(true);
      return true;
    }
    if (keySet && !canSendKey(tc.trainBase)) {
      toast.error(T(...trainerErrorText("insecure-key", tc.trainBase)));
      return false;
    }
    if (tokenSet && !canSendToken(tc.trainBase)) {
      toast.error(T("Il token non può viaggiare su una connessione non cifrata. Usa un indirizzo https o il servizio su questo computer.", "The token cannot travel over an unencrypted connection. Use an https address or the service on this computer."));
      return false;
    }
    try {
      const samples = given ?? (ds?.rows ?? []).map((r) => (tc.completionCol ? { prompt: String(r[tc.textCol] ?? ""), completion: String(r[tc.completionCol] ?? "") } : { text: String(r[tc.textCol] ?? "") }));
      const { mode: _mode, trainBase: _base, ...rest } = tc;
      const config = { ...rest, base_model: tm.hf, task: tm.task, target_modules: tm.targets };
      const id = await startJob(tc.trainBase, config, samples, { key: memoryKey, ...(tokenSet ? { token: { memory: memoryToken } } : {}) });
      jobRef.current = { id, base: tc.trainBase, key: memoryKey };
      setServiceJob({ id, base: tc.trainBase, key: memoryKey, data: "all" });
      setTSnap(null);
      setTState("running");
      setTraining(true);
      pushLog("info", T(`Servizio di addestramento: job ${id} avviato su ${tc.trainBase}`, `Training service: job ${id} started on ${tc.trainBase}`));
      pollRef.current = setInterval(() => {
        const job = jobRef.current;
        if (!job) return;
        getJob(job.base, job.id, job.key).then((s) => {
          const snapNow: TrainSnapshot = { step: s.step, steps: s.steps, loss: s.loss ?? 0, val: s.val_loss ?? null, sps: s.sps ?? 0, eta: s.eta ?? 0, tokens: s.tokens ?? 0, vram: s.vram ?? 0, done: s.state === "done", progress: s.step / Math.max(1, s.steps), now: s.elapsed ?? 0 };
          setTSnap(snapNow);
          if (s.loss !== null && s.step > 0) setTHist((h) => (h.length && h.length >= s.step ? h : [...h, { l: s.loss ?? 0, v: s.val_loss ?? null }].slice(-240)));
          if (s.state === "done") setDoneJob({ id: job.id, base: job.base, key: job.key });
          if (s.state === "done" || s.state === "stopped") finalizeTrain(snapNow, s.state, false);
          else if (s.state === "error") {
            pushLog("err", T("Il servizio ha segnalato un errore: ", "The service reported an error: ") + (s.error ?? ""));
            finalizeTrain(snapNow, "error", false);
            toast.error(T("Addestramento interrotto da un errore del servizio.", "Training interrupted by a service error."));
          }
        }).catch((error: unknown) => {
          const code = error instanceof TrainerError ? error.code : "unreachable";
          pushLog("err", code === "unauthorized" || code === "forbidden" ? T(...trainerErrorText(code, job.base)) : T("Il servizio di addestramento non risponde.", "The training service is not answering."));
        });
      }, 1000);
      return true;
    } catch (error) {
      const code = error instanceof TrainerError ? error.code : "unreachable";
      const text = T(...trainerErrorText(code, tc.trainBase, error instanceof TrainerError ? error.status : 0));
      toast.error(text);
      pushLog("err", text);
      return false;
    }
  }, [ds, training, tc, tm, hwSummary, tokenSet, memoryToken, keySet, memoryKey, pushLog, finalizeTrain]);

  /** Sim: stops at once. Real service: asks it to stop the job and waits for its confirmation. */
  const stopTrain = useCallback(async () => {
    const T = Lref.current;
    if (runMode === "sim") {
      const s = trRef.current?.snapshot();
      if (s) finalizeTrain(s, "stopped", true);
      else setTraining(false);
      return;
    }
    const job = jobRef.current;
    if (!job) return;
    setStopping(true);
    try {
      await stopJob(job.base, job.id, job.key);
      pushLog("info", T("Richiesta di arresto inviata al servizio.", "Stop request sent to the service."));
    } catch (error) {
      setStopping(false);
      const code = error instanceof TrainerError ? error.code : "unreachable";
      const refused = code === "unauthorized" || code === "forbidden" || code === "insecure-key";
      toast.error((refused ? T(...trainerErrorText(code, job.base)) + " " : "") + T("Il servizio non ha ricevuto la richiesta di arresto: il job è ancora in corso.", "The service did not receive the stop request: the job is still running."));
    }
  }, [runMode, finalizeTrain, pushLog]);

  /**
   * Erase from the training service what the last job left there (examples, logs, checkpoints, comparisons),
   * with or without the adapter. Returns the outcome; nothing is assumed deleted unless the service says so.
   */
  const deleteServiceData = useCallback(async (keepAdapter: boolean): Promise<{ ok: true; adapterKept: boolean; gone: boolean } | { ok: false; text: [string, string] }> => {
    const job = serviceJob;
    if (!job || training) return { ok: false, text: ["Non c'è un job da eliminare, oppure è ancora in corso: fermalo prima.", "There is no job to delete, or it is still running: stop it first."] };
    const finish = (adapterKept: boolean, gone: boolean) => {
      setServiceJob(adapterKept ? { ...job, data: "adapter" } : null);
      // Without the adapter there is nothing left to compare.
      if (!adapterKept) {
        setDoneJob((current) => (current?.id === job.id ? null : current));
        setAdapterDeleted(true);
      }
      pushLog("info", Lref.current(`Servizio di addestramento: dati del job ${job.id} eliminati${adapterKept ? ", adattatore conservato" : ", adattatore compreso"}.`, `Training service: data of job ${job.id} deleted${adapterKept ? ", adapter kept" : ", adapter included"}.`));
      return { ok: true as const, adapterKept, gone };
    };
    try {
      const { adapterKept } = await deleteJob(job.base, job.id, keepAdapter, job.key);
      return finish(adapterKept, false);
    } catch (error) {
      const code = error instanceof TrainerError ? error.code : "unreachable";
      // The service no longer has the folder (already deleted, or its temporary folder was cleared).
      if (code === "not-found") return finish(false, true);
      if (code === "busy") return { ok: false, text: ["Il servizio sta ancora lavorando su questo job (addestramento o confronto): fermalo, poi riprova. Non è stato eliminato nulla.", "The service is still working on this job (training or comparison): stop it, then try again. Nothing was deleted."] };
      const [it, en] = trainerErrorText(code, job.base, error instanceof TrainerError ? error.status : 0);
      return { ok: false, text: [it + " Non è stato eliminato nulla.", en + " Nothing was deleted."] };
    }
  }, [serviceJob, training, pushLog]);

  const pickTrainModel = useCallback((id: string) => {
    const m = TRAIN_MODELS.find((x) => x.id === id);
    if (m) setTc((c) => ({ ...c, model: id, batch: m.defBatch, ctx: m.defCtx, lr: m.defLr }));
  }, []);

  const guided = useGuided({
    L: Lref,
    engine: running && cfg.mode === "live" && apiModel ? { base: cfg.liveBase, model: apiModel } : null,
    trainMode: tc.mode, trainBase: tc.trainBase, trainModel: tm.name, training, tState, doneJob, adapterDeleted, guidedRun, memoryKey, tokenSet, memoryToken, startTrain, pushLog,
  });

  return {
    guided, doneJob, serviceJob, deleteServiceData,
    bridge, theme, setTheme, cfg, setCfg, set, tc, setTc, setT, runs, setRuns, logs, setLogs, pushLog, tutorialOpen, setTutorialOpen, closeTutorial, helpOpen, setHelpOpen,
    appInfo, dsettings, setDsettings, python, engine, setEngine, hw, hwSummary, setup, runSetup, installPython, measure, measuring, installed, modelDl, downloadModel, cancelDownload,
    tokenSet, tokenStatus, saveToken, clearToken, keySet, keyStatus, saveKey, clearKey, updates, setUpdates, maximized, setAppInfo,
    running, starting, snap, hist, engRef, simModel, managed, apiModel, liveStats, startEngine, stopEngine,
    mcpServers, mcpEncryption, refreshMcp, chatTools, chatCtx,
    msgs, busy, sendChat, stopChat, newChat, conversations, projects, activeProjectId, setActiveProjectId, createProject, renameProject: renameChat, deleteProject, moveChat, chatsReady: chats.ready, chatProtection: chats.protection, chatSaveFailed: chats.saveFailed, deletePlainChats: chats.deletePlain, useNewChatKey: chats.useNewKey, deleteUnreadableChats: chats.deleteUnreadable, retryChats: chats.reload, activeId, busyConvId, openChat, renameChat, deleteChat, deleteAllChats,
    ds, setDs, dsErr, loadDataset,
    training, stopping, tSnap, tHist, tState, runMode, tm, startTrain, stopTrain, pickTrainModel,
  };
}

type Store = ReturnType<typeof useStore>;
const Ctx = createContext<Store | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const store = useStore();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useApp(): Store {
  const store = useContext(Ctx);
  if (!store) throw new Error("useApp outside AppProvider");
  return store;
}
