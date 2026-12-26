/** The bridge the desktop app exposes (electron/preload.cjs). Absent in a browser preview. */
import type { HardwareReport } from "./hardware";
import type { McpCallResult, McpDefinition, McpServerView } from "./mcp-tools";

export interface PythonInfo { cmd: string; version: string; source: "mylai" | "system" }
export interface EngineStatus { supported: boolean; platform: string; installed: boolean; version: string | null; cuda: boolean; pinnedVersion: string; dir: string }
export interface AppInfo { version: string; platform: string; arch: string; locale: string; packaged: boolean; autostartSupported: boolean; autostart: boolean; appRepo: { owner: string; repo: string } }
export interface ServeStatus { running: boolean; model: string | null; port: number; baseUrl: string; modelId?: string }
export interface TokenStatus { set: boolean; persisted: boolean; encryption: boolean }
export interface UpdateState { status: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error"; current: string; latest: string | null; url: string | null; canInstall: boolean; error: string | null; mode: "auto" | "manual"; selfUpdate: boolean; done?: number; total?: number }
export interface DesktopSettings { updateMode: "auto" | "manual"; modelsDir: string }
export interface Licenses { mylai: { license: string; notice: string }; colibri: { license: string; notice: string; thirdParty: string; modifications: string } }
export interface TrainerResponse { ok: boolean; status: number; data: unknown }
export interface AgentsStatus {
  engine: { ok: boolean; local: boolean; model: string | null; anthropic: boolean };
  claude: { installed: boolean; path: string | null; block: string | null };
  cline: { installed: boolean; file: string; exists: boolean; supported: boolean; connected: boolean; model: string | null; backup: boolean; restore: { existed: boolean; savedAt: string | null } | null };
  terminal: boolean;
}
/** How saved chats are protected. `files`: encrypted chat files on disk, readable or not. */
export interface ChatProtection { mode: "encrypted" | "unavailable" | "locked"; reason: "no-keychain" | "basic-text" | "key-unreadable" | null; files: number }
export type DesktopEvent = { scope: string; [key: string]: unknown };

export interface DesktopBridge {
  platform: string;
  app: { setLanguage(lang: string): Promise<void>; info(): Promise<AppInfo>; setAutostart(on: boolean): Promise<boolean>; openExternal(url: string): Promise<void>; licenses(): Promise<Licenses> };
  win: { minimize(): Promise<void>; toggleMaximize(): Promise<boolean>; close(): Promise<void>; isMaximized(): Promise<boolean> };
  settings: { get(): Promise<DesktopSettings>; set(patch: Partial<DesktopSettings>): Promise<DesktopSettings>; chooseModelsDir(): Promise<string | null> };
  python: { detect(): Promise<PythonInfo | null>; install(): Promise<PythonInfo> };
  engine: { status(): Promise<EngineStatus>; install(options?: { cuda?: boolean }): Promise<EngineStatus>; checkUpdate(): Promise<{ current: string | null; latest: string; available: boolean; url: string }>; update(): Promise<EngineStatus> };
  hardware: { cached(): Promise<HardwareReport | null>; probe(options?: { quick?: boolean }): Promise<HardwareReport> };
  models: { installed(): Promise<{ id: string; dir: string }[]>; install(id: string): Promise<{ modelId: string; models: { id: string; dir: string }[] }>; cancelInstall(): Promise<boolean> };
  serve: { status(): Promise<ServeStatus>; start(options: { modelId: string; ctx?: number }): Promise<ServeStatus>; stop(): Promise<boolean>; logs(): Promise<string[]> };
  token: { status(): Promise<TokenStatus>; set(token: string): Promise<TokenStatus>; clear(): Promise<TokenStatus> };
  /** The training service key: kept encrypted by the desktop app, never readable from the interface. */
  trainerKey: { status(): Promise<TokenStatus>; set(key: string): Promise<TokenStatus>; clear(): Promise<TokenStatus> };
  trainer: { request(request: { base: string; method: string; path: string; body?: unknown; withToken?: boolean }): Promise<TrainerResponse> };
  voice: { status(): Promise<{ ready: boolean; busy: boolean; model: string }>; install(): Promise<{ ready: boolean; busy: boolean; model: string }>; transcribe(audio: ArrayBuffer): Promise<{ text: string; language: string }>; cancel(): Promise<void> };
  /** Coding agents. The interface passes only the engine address; programs, files and confirmations belong to the desktop app. */
  agents: {
    status(input: { base: string }): Promise<AgentsStatus>;
    launchClaude(input: { base: string }): Promise<{ launched: boolean; dir?: string; model?: string }>;
    connectCline(input: { base: string }): Promise<{ changed: boolean; model?: string }>;
    restoreCline(): Promise<{ restored: boolean }>;
    launchCline(input: { base: string }): Promise<{ launched: boolean; dir?: string }>;
  };
  /** MCP servers. `start` and `call` succeed only after the user agreed in a window the interface cannot answer. */
  mcp: {
    list(): Promise<{ servers: McpServerView[]; encryption: boolean }>;
    save(definition: McpDefinition): Promise<McpServerView>;
    remove(id: string): Promise<boolean>;
    start(id: string): Promise<McpServerView>;
    stop(id: string): Promise<boolean>;
    call(request: { id: string; tool: string; args: Record<string, unknown> }): Promise<McpCallResult>;
    cancelPending(): Promise<void>;
  };
  /** Saved chats: encrypted by the desktop app with a key kept by the system keychain. The key never reaches the interface. */
  chats: {
    status(): Promise<ChatProtection>;
    list(): Promise<ChatProtection & { conversations: unknown[]; unreadable: number }>;
    put(conversation: unknown): Promise<boolean>;
    remove(ids: string[]): Promise<number>;
    purgeLegacy(): Promise<boolean>;
    /** Both ask the user in a window of the desktop app. -1: the user said no. */
    removeUnreadable(): Promise<number>;
    resetKey(): Promise<ChatProtection>;
  };
  updates: { get(): Promise<UpdateState>; check(): Promise<UpdateState>; download(): Promise<UpdateState>; install(): Promise<void> };
  onEvent(listener: (event: DesktopEvent) => void): () => void;
}

declare global {
  interface Window {
    mylai?: DesktopBridge;
  }
}

export const desktop = (): DesktopBridge | null => (typeof window !== "undefined" && window.mylai ? window.mylai : null);

/** Electron wraps errors as "Error invoking remote method '...': Error: code". Keep the code. */
export const errorCode = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
};
