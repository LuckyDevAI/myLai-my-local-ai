/**
 * Figures used only by the two simulators (inference and training). They are estimates for
 * teaching the idea, not measurements: the real catalog and real speeds come from the engine
 * (see hardware.ts). Nothing here describes the user's machine.
 */
export interface SimModel {
  id: string; name: string; params: string; active: string; layers: number; experts: number; topk: number;
  expertMBfp8: number; denseGBfp8: number; kv128: number; ref: Record<BackendId, number>; download: number; ramMin: number;
}
export type BackendId = "vulkan" | "cuda" | "cpu";
export type QuantId = "fp8" | "q5" | "q4" | "iq2";

export const SIM_MODELS: SimModel[] = [
  { id: "qwen36-35b", name: "Qwen3.6-35B-A3B", params: "35B", active: "3B", layers: 48, experts: 128, topk: 8, expertMBfp8: 5.2, denseGBfp8: 3, kv128: 3, ref: { cuda: 105, vulkan: 93, cpu: 14 }, download: 23, ramMin: 10 },
  { id: "qwen4-35b", name: "Qwen4-35B-A3B", params: "35B", active: "3B", layers: 40, experts: 256, topk: 8, expertMBfp8: 3.2, denseGBfp8: 2, kv128: 2.5, ref: { cuda: 90, vulkan: 63, cpu: 11 }, download: 37, ramMin: 10 },
  { id: "glm-5.3", name: "GLM-5.3", params: "744B", active: "~40B", layers: 92, experts: 160, topk: 8, expertMBfp8: 47, denseGBfp8: 20, kv128: 12, ref: { cuda: 1.2, vulkan: 0.65, cpu: 0.1 }, download: 419, ramMin: 16 },
  { id: "kimi-k3", name: "Kimi K3", params: "2.8T", active: "~32B", layers: 61, experts: 384, topk: 8, expertMBfp8: 115, denseGBfp8: 30, kv128: 8, ref: { cuda: 0.5, vulkan: 0.35, cpu: 0.11 }, download: 1560, ramMin: 32 },
  { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", params: "284B", active: "~13B", layers: 61, experts: 256, topk: 8, expertMBfp8: 16, denseGBfp8: 10, kv128: 4, ref: { cuda: 10, vulkan: 6.5, cpu: 1.2 }, download: 167, ramMin: 16 },
  { id: "flint", name: "Flint", params: "40B", active: "2.5B", layers: 48, experts: 128, topk: 8, expertMBfp8: 6, denseGBfp8: 3, kv128: 3, ref: { cuda: 89, vulkan: 76, cpu: 14 }, download: 25, ramMin: 8 },
  { id: "qwen38-27b", name: "Qwen3.8-27B (dense)", params: "27B", active: "27B", layers: 64, experts: 0, topk: 0, expertMBfp8: 0, denseGBfp8: 27, kv128: 4, ref: { cuda: 48, vulkan: 22, cpu: 6.5 }, download: 18, ramMin: 20 },
  { id: "bonsai-9b", name: "Ternary-Bonsai-2-9B", params: "9B", active: "9B", layers: 36, experts: 0, topk: 0, expertMBfp8: 0, denseGBfp8: 4.5, kv128: 2, ref: { cuda: 103, vulkan: 58, cpu: 22 }, download: 2.6, ramMin: 4 },
  { id: "olmoe", name: "OLMoE-1B-7B", params: "7B", active: "1B", layers: 16, experts: 64, topk: 8, expertMBfp8: 5.9, denseGBfp8: 1.5, kv128: 2, ref: { cuda: 355, vulkan: 299, cpu: 47 }, download: 14, ramMin: 8 },
];

export const QUANTS: Record<QuantId, { label: string; bytes: number; speed: number }> = {
  fp8: { label: "FP8", bytes: 1, speed: 0.8 },
  q5: { label: "Q5_K_M", bytes: 0.65, speed: 0.95 },
  q4: { label: "UD-Q4_K_XL", bytes: 0.5, speed: 1 },
  iq2: { label: "UD-IQ2_XXS", bytes: 0.28, speed: 1.15 },
};
export const BACKENDS: Record<BackendId, string> = { vulkan: "Vulkan (AMD / Intel / NVIDIA)", cuda: "CUDA (NVIDIA)", cpu: "CPU" };

export interface InferConfig {
  model: string; quant: QuantId; backend: BackendId; vram: number; ram: number; ctx: number; kvSlots: number;
  prefetch: boolean; governor: number; mirror: boolean; direct: boolean; skew: number; overlap: number; pcie: number; nvme: number;
  temp: number; maxTok: number; mode: "sim" | "live"; liveBase: string; liveModel: string; runName: string; budgetsFromHardware: boolean;
}
export const ENGINE_BASE = "http://127.0.0.1:8000/v1";
export const DEFAULT_INFER: InferConfig = {
  model: "qwen36-35b", quant: "q4", backend: "vulkan", vram: 8, ram: 16, ctx: 8192, kvSlots: 1, prefetch: true, governor: 1500,
  mirror: false, direct: false, skew: 2.2, overlap: 0.35, pcie: 25, nvme: 3.5, temp: 0.7, maxTok: 512, mode: "live",
  liveBase: ENGINE_BASE, liveModel: "", runName: "mylai-run", budgetsFromHardware: false,
};

export interface TrainModel {
  id: string; name: string; hf: string; kind: "embedding" | "llm"; params: string; sps: number; defBatch: number; defCtx: number; defLr: number;
  l0: number; floor: number; vramBase: number; vramTok: number; targets: string[]; task: string;
}
const LLM_TARGETS = ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"];
export const TRAIN_MODELS: TrainModel[] = [
  { id: "minilm", name: "all-MiniLM-L6-v2", hf: "sentence-transformers/all-MiniLM-L6-v2", kind: "embedding", params: "22M", sps: 520, defBatch: 256, defCtx: 512, defLr: 1e-3, l0: 0.95, floor: 0.14, vramBase: 0.6, vramTok: 0.000018, targets: ["query", "key", "value", "dense"], task: "FEATURE_EXTRACTION" },
  { id: "bge-small", name: "bge-small-en-v1.5", hf: "BAAI/bge-small-en-v1.5", kind: "embedding", params: "33M", sps: 430, defBatch: 256, defCtx: 512, defLr: 1e-3, l0: 1.05, floor: 0.16, vramBase: 0.8, vramTok: 0.00002, targets: ["query", "key", "value"], task: "FEATURE_EXTRACTION" },
  { id: "qwen3-0.6b", name: "Qwen3-0.6B", hf: "Qwen/Qwen3-0.6B", kind: "llm", params: "0.6B", sps: 14, defBatch: 8, defCtx: 2048, defLr: 2e-4, l0: 2.9, floor: 0.42, vramBase: 1.4, vramTok: 0.00022, targets: LLM_TARGETS, task: "CAUSAL_LM" },
  { id: "qwen3-1.7b", name: "Qwen3-1.7B", hf: "Qwen/Qwen3-1.7B", kind: "llm", params: "1.7B", sps: 6, defBatch: 4, defCtx: 2048, defLr: 2e-4, l0: 2.7, floor: 0.5, vramBase: 3.4, vramTok: 0.0003, targets: LLM_TARGETS, task: "CAUSAL_LM" },
  { id: "qwen3-4b", name: "Qwen3-4B", hf: "Qwen/Qwen3-4B", kind: "llm", params: "4B", sps: 2.6, defBatch: 2, defCtx: 2048, defLr: 2e-4, l0: 2.6, floor: 0.55, vramBase: 7.5, vramTok: 0.0005, targets: LLM_TARGETS, task: "CAUSAL_LM" },
  { id: "qwen3-8b", name: "Qwen3-8B", hf: "Qwen/Qwen3-8B", kind: "llm", params: "8B", sps: 1.3, defBatch: 2, defCtx: 2048, defLr: 2e-4, l0: 2.5, floor: 0.6, vramBase: 14, vramTok: 0.0008, targets: LLM_TARGETS, task: "CAUSAL_LM" },
];

export type TrainMethod = "lora" | "qlora";
export interface TrainConfig {
  model: string; method: TrainMethod; project: string; steps: number; useEpochs: boolean; epochs: number; ctx: number; batch: number; lr: number;
  split: number; evalSplit: boolean; textCol: string; completionCol: string; semi: boolean; r: number; alpha: number; dropout: number; warmup: number;
  scheduler: string; optimizer: string; fp16: boolean; gradCkpt: boolean; mode: "sim" | "live"; trainBase: string;
}
/** The token is deliberately not part of the configuration: it is never saved with it. */
export const DEFAULT_TRAIN: TrainConfig = {
  model: "minilm", method: "lora", project: "customer-support-lora", steps: 30, useEpochs: false, epochs: 2, ctx: 512, batch: 256, lr: 1e-3,
  split: 0.9, evalSplit: true, textCol: "", completionCol: "", semi: false, r: 16, alpha: 16, dropout: 0.05, warmup: 5,
  scheduler: "cosine", optimizer: "adamw_8bit", fp16: true, gradCkpt: true, mode: "sim", trainBase: "http://127.0.0.1:8090",
};

/** Estimated VRAM (GB) a training run needs. */
export function trainVramGB(tm: TrainModel, tc: Pick<TrainConfig, "method" | "batch" | "ctx" | "gradCkpt">): number {
  return tm.vramBase * (tc.method === "qlora" ? 0.55 : 1) + tc.batch * tc.ctx * tm.vramTok * (tc.gradCkpt ? 0.6 : 1);
}
