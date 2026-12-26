/**
 * The real training service: POST /train, GET /train/{id}, POST /train/{id}/stop, the
 * before/after comparison POST /compare, GET /compare/{id}, POST /compare/{id}/stop, and the
 * deletion of what a job left there: DELETE /train/{id}, DELETE /train/{id}/data, DELETE /compare/{id}.
 * Every call carries the service key (Authorization: Bearer). In the desktop app the request is
 * made by the main process, which adds the encrypted key and token; in a browser preview it is
 * made here and both live only in memory. Neither travels over plain http to another machine.
 */
import { desktop } from "./desktop";
import { checkTrainerBase } from "./trainer-rules";

export interface TrainerJob { step: number; steps: number; loss: number | null; val_loss?: number | null; sps?: number; eta?: number; tokens?: number; vram?: number; elapsed?: number; state: "queued" | "running" | "done" | "stopped" | "error"; error?: string | null }

export interface CompareResult { question: string; base: string; tuned: string }
export interface CompareJob { id: string; state: "running" | "done" | "stopped" | "error"; done: number; total: number; device?: string | null; results: CompareResult[]; error?: string | null }

export type TrainerErrorCode = "invalid-url" | "insecure-token" | "insecure-key" | "unreachable" | "unauthorized" | "forbidden" | "not-found" | "busy" | "http";

export class TrainerError extends Error {
  constructor(public code: TrainerErrorCode, public status = 0) {
    super(code);
  }
}

/** `key`: the browser-preview service key (null in the desktop app, where the main process holds it).
 *  `token`: pass it only when a Hugging Face token is set; `memory` is the browser-preview token. */
export interface TrainerSecrets { key?: string | null; token?: { memory: string | null } }

const httpError = (status: number) => new TrainerError(status === 401 ? "unauthorized" : status === 403 ? "forbidden" : status === 404 ? "not-found" : status === 409 ? "busy" : "http", status);

async function request(base: string, method: string, path: string, body: unknown, secrets: TrainerSecrets = {}): Promise<unknown> {
  const checked = checkTrainerBase(base);
  if (!checked.ok) throw new TrainerError("invalid-url");
  const bridge = desktop();
  if (bridge) {
    let res;
    try {
      res = await bridge.trainer.request({ base, method, path, ...(body !== undefined ? { body } : {}), withToken: Boolean(secrets.token) });
    } catch (error) {
      const text = String(error);
      if (text.includes("insecure-key")) throw new TrainerError("insecure-key");
      if (text.includes("insecure-token")) throw new TrainerError("insecure-token");
      throw new TrainerError("unreachable");
    }
    if (!res.ok) throw httpError(res.status);
    return res.data;
  }
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (secrets.key) {
    if (!checked.secure) throw new TrainerError("insecure-key");
    headers["authorization"] = "Bearer " + secrets.key;
  }
  if (secrets.token?.memory) {
    if (!checked.secure) throw new TrainerError("insecure-token");
    headers["x-hf-token"] = secrets.token.memory;
  }
  let res: Response;
  try {
    res = await fetch(checked.origin + path, { method, headers, redirect: "error", ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) });
  } catch {
    throw new TrainerError("unreachable");
  }
  if (!res.ok) throw httpError(res.status);
  return res.json();
}

export async function startJob(base: string, config: Record<string, unknown>, samples: unknown[], secrets?: TrainerSecrets): Promise<string> {
  const data = (await request(base, "POST", "/train", { config, samples }, secrets)) as { id?: string };
  if (!data?.id || !/^[A-Za-z0-9_-]+$/.test(data.id)) throw new TrainerError("http", 500);
  return data.id;
}

export const getJob = async (base: string, id: string, key?: string | null) => (await request(base, "GET", "/train/" + id, undefined, { key: key ?? null })) as TrainerJob;

/** Ask the service to stop the job. The run counts as stopped only when the service says so. */
export const stopJob = async (base: string, id: string, key?: string | null) => (await request(base, "POST", "/train/" + id + "/stop", undefined, { key: key ?? null })) as TrainerJob;

const textOr = (value: unknown) => (typeof value === "string" ? value : "");

/** What the service returned, reduced to texts: nothing else from the answer is trusted or shown. */
function readCompare(data: unknown): CompareJob {
  const d = (data ?? {}) as Record<string, unknown>;
  const state = d["state"];
  if (state !== "running" && state !== "done" && state !== "stopped" && state !== "error") throw new TrainerError("http", 500);
  const results = (Array.isArray(d["results"]) ? d["results"] : []).filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null).map((r) => ({ question: textOr(r["question"]), base: textOr(r["base"]), tuned: textOr(r["tuned"]) }));
  return { id: textOr(d["id"]), state, done: results.length, total: Number(d["total"]) || results.length, device: textOr(d["device"]) || null, results, error: textOr(d["error"]) || null };
}

/** Ask the service to answer the questions with the base model and with the adapter trained by `job`. */
export async function startCompare(base: string, job: string, questions: string[], maxTokens: number, secrets?: TrainerSecrets): Promise<string> {
  const data = (await request(base, "POST", "/compare", { job, questions, max_tokens: maxTokens }, secrets)) as { id?: string };
  if (!data?.id || !/^[A-Za-z0-9_-]+$/.test(data.id)) throw new TrainerError("http", 500);
  return data.id;
}

export const getCompare = async (base: string, id: string, key?: string | null) => readCompare(await request(base, "GET", "/compare/" + id, undefined, { key: key ?? null }));

export const stopCompare = async (base: string, id: string, key?: string | null) => readCompare(await request(base, "POST", "/compare/" + id + "/stop", undefined, { key: key ?? null }));

const safeId = (id: string) => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new TrainerError("http", 400);
  return id;
};

/**
 * Erase from the service what a job left there: the examples, the logs, the checkpoints and its
 * comparisons; and the adapter too unless `keepAdapter`. Returns whether an adapter was kept
 * (a job that did not finish has none). The service refuses while the job is running.
 */
export async function deleteJob(base: string, id: string, keepAdapter: boolean, key?: string | null): Promise<{ adapterKept: boolean }> {
  const data = (await request(base, "DELETE", "/train/" + safeId(id) + (keepAdapter ? "/data" : ""), undefined, { key: key ?? null })) as { deleted?: unknown; adapter_kept?: unknown } | null;
  if (data?.deleted !== true) throw new TrainerError("http", 500);
  return { adapterKept: data.adapter_kept === true };
}

/** Erase one comparison (its questions and answers) from the service. */
export async function deleteCompare(base: string, id: string, key?: string | null): Promise<void> {
  const data = (await request(base, "DELETE", "/compare/" + safeId(id), undefined, { key: key ?? null })) as { deleted?: unknown } | null;
  if (data?.deleted !== true) throw new TrainerError("http", 500);
}
