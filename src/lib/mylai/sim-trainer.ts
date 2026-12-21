/** Training simulator: a plausible loss curve and timings. No weight is ever updated. */
import { trainVramGB, type TrainConfig, type TrainModel } from "./catalog";
import { newId } from "./ids";
import type { LogEvent } from "./sim-engine";

export interface TrainSnapshot { step: number; steps: number; loss: number; val: number | null; sps: number; eta: number; tokens: number; vram: number; done: boolean; progress: number; now: number }

export function plannedSteps(tc: TrainConfig, rows: number): number {
  if (!tc.useEpochs) return tc.steps;
  const trainN = Math.max(1, Math.floor(rows * tc.split));
  return Math.max(1, Math.ceil(trainN / tc.batch) * tc.epochs);
}

export class SimTrainer {
  readonly steps: number;
  readonly vram: number;
  events: LogEvent[] = [];
  private sps: number;
  private stepsPerSec: number;
  private l0: number;
  private floor: number;
  private stepF = 0;
  private step = 0;
  private loss: number;
  private val: number | null;
  private done = false;
  private now = 0;
  private evalEvery: number;

  constructor(private tc: TrainConfig, tm: TrainModel, rows: number, vramAvailableGB: number | null) {
    const trainN = Math.max(1, Math.floor(rows * tc.split));
    this.steps = plannedSteps(tc, rows);
    this.sps = tm.sps * (tm.defCtx / tc.ctx) * (tc.method === "qlora" ? 0.8 : 1) * (tc.gradCkpt ? 0.85 : 1.1);
    this.stepsPerSec = this.sps / tc.batch;
    this.l0 = tm.l0;
    this.floor = tm.floor + (tc.lr > 5e-4 && tm.kind === "llm" ? 0.25 : 0);
    this.vram = trainVramGB(tm, tc);
    this.loss = this.l0;
    this.val = tc.evalSplit ? this.l0 + 0.06 : null;
    this.evalEvery = Math.max(3, Math.round(this.steps / 5));
    this.log("info", "train.start", { project: tc.project, model: tm.name, method: tc.method.toUpperCase(), steps: this.steps, train: trainN, val: tc.evalSplit ? rows - trainN : 0 });
    if (vramAvailableGB !== null && vramAvailableGB > 0 && this.vram > vramAvailableGB) this.log("warn", "train.vram", { need: this.vram.toFixed(1), have: vramAvailableGB.toFixed(1) });
  }

  private log(level: LogEvent["level"], code: string, args: LogEvent["args"]) {
    this.events.push({ id: newId(), t: this.now, level, code, args });
  }

  tick(dt: number) {
    if (this.done) return;
    this.now += dt;
    this.stepF = Math.min(this.steps, this.stepF + this.stepsPerSec * dt);
    const s = Math.floor(this.stepF);
    if (s === this.step) return;
    this.step = s;
    this.loss = this.floor + (this.l0 - this.floor) * Math.exp((-3.2 * s) / this.steps) + (Math.random() - 0.5) * 0.04;
    if (this.tc.evalSplit && (s % this.evalEvery === 0 || s === this.steps)) {
      this.val = this.loss + 0.05 + Math.random() * 0.04;
      this.log("info", "train.eval", { step: s, loss: this.loss.toFixed(3), val: this.val.toFixed(3) });
    }
    if (s === this.steps) {
      this.done = true;
      this.log("info", "train.simDone", { project: this.tc.project });
    }
  }

  snapshot(): TrainSnapshot {
    const eta = this.stepsPerSec > 0 ? (this.steps - this.stepF) / this.stepsPerSec : 0;
    return { step: this.step, steps: this.steps, loss: this.loss, val: this.val, sps: this.sps, eta, tokens: this.step * this.tc.batch * this.tc.ctx, vram: this.vram, done: this.done, progress: this.stepF / this.steps, now: this.now };
  }
}
