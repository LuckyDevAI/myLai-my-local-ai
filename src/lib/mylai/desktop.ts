/** The bridge the desktop app exposes (electron/preload.cjs). Absent in a browser preview. */
import type { HardwareReport } from "./hardware";

export interface PythonInfo { cmd: string; version: string; source: "mylai" | "system" }
export interface EngineStatus { supported: boolean; platform: string; installed: boolean; version: string | null; cuda: boolean; pinnedVersion: string; dir: string }
export interface AppInfo { version: string; platform: string; arch: string; locale: string; packaged: boolean; autostartSupported: boolean; autostart: boolean; appRepo: { owner: string; repo: string } }
export interface ServeStatus { running: boolean; model: string | null; port: number; baseUrl: string; modelId?: string }
export interface TokenStatus { set: boolean; persisted: boolean; encryption: boolean }
export interface UpdateState { status: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error"; current: string; latest: string | null; url: string | null; canInstall: boolean; error: string | null; mode: "auto" | "manual"; selfUpdate: boolean; done?: number; total?: number }
export interface DesktopSettings { updateMode: "auto" | "manual"; modelsDir: string }
export interface Licenses { mylai: { license: string; notice: string }; colibri: { license: string; notice: string; thirdParty: string; modifications: string } }
export interface TrainerResponse { ok: boolean; status: number; data: unknown }
export type DesktopEvent = { scope: string; [key: string]: unknown };

export interface DesktopBridge {
  platform: string;
  app: { info(): Promise<AppInfo>; setAutostart(on: boolean): Promise<boolean>; openExternal(url: string): Promise<void>; licenses(): Promise<Licenses> };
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
