/**
 * The real training service: POST /train, GET /train/{id}, POST /train/{id}/stop.
 * In the desktop app the request is made by the main process, which adds the encrypted token;
 * in a browser preview it is made here and the token lives only in memory.
 */
import { desktop } from "./desktop";
import { checkTrainerBase } from "./trainer-rules";

export interface TrainerJob { step: number; steps: number; loss: number | null; val_loss?: number | null; sps?: number; eta?: number; tokens?: number; vram?: number; elapsed?: number; state: "queued" | "running" | "done" | "stopped" | "error"; error?: string | null }

export class TrainerError extends Error {
  constructor(public code: "invalid-url" | "insecure-token" | "unreachable" | "http", public status = 0) {
    super(code);
  }
}

async function request(base: string, method: string, path: string, body?: unknown, token?: { memory: string | null }): Promise<unknown> {
  const checked = checkTrainerBase(base);
  if (!checked.ok) throw new TrainerError("invalid-url");
  const bridge = desktop();
  if (bridge) {
    let res;
    try {
      res = await bridge.trainer.request({ base, method, path, ...(body !== undefined ? { body } : {}), withToken: Boolean(token) });
    } catch (error) {
      const text = String(error);
      if (text.includes("insecure-token")) throw new TrainerError("insecure-token");
      throw new TrainerError("unreachable");
    }
    if (!res.ok) throw new TrainerError("http", res.status);
    return res.data;
  }
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token?.memory) {
    if (!checked.secure) throw new TrainerError("insecure-token");
    headers["x-hf-token"] = token.memory;
  }
  let res: Response;
  try {
    res = await fetch(checked.origin + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) });
  } catch {
    throw new TrainerError("unreachable");
  }
  if (!res.ok) throw new TrainerError("http", res.status);
  return res.json();
}

/** `token`: pass it only when one is set; `memory` is the browser-preview token (null in the desktop app). */
export async function startJob(base: string, config: Record<string, unknown>, samples: unknown[], token?: { memory: string | null }): Promise<string> {
  const data = (await request(base, "POST", "/train", { config, samples }, token)) as { id?: string };
  if (!data?.id || !/^[A-Za-z0-9_-]+$/.test(data.id)) throw new TrainerError("http", 500);
  return data.id;
}

export const getJob = async (base: string, id: string) => (await request(base, "GET", "/train/" + id)) as TrainerJob;

/** Ask the service to stop the job. The run counts as stopped only when the service says so. */
export const stopJob = async (base: string, id: string) => (await request(base, "POST", "/train/" + id + "/stop")) as TrainerJob;
