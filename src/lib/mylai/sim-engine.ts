/**
 * Inference simulator: experts live hot (VRAM), warm (RAM) or cold (SSD).
 * It teaches how placement changes speed; it computes no real model.
 */
import { QUANTS, type InferConfig, type SimModel } from "./catalog";
import { clamp } from "./format";
import { newId } from "./ids";

export interface LogEvent { id: string; t: number; level: "info" | "warn" | "err"; code: string; args: Record<string, string | number> }

export interface Plan { expertMB: number; dense: number; kv: number; dV: number; hot: number; warm: number; cold: number; N: number; total: number; tps: number; fits: boolean; nvmeMBs: number }

export function planFor(cfg: InferConfig, m: SimModel): Plan {
  const q = QUANTS[cfg.quant];
  const expertMB = m.expertMBfp8 * q.bytes;
  const dense = m.denseGBfp8 * q.bytes;
  const kv = ((m.kv128 * cfg.ctx) / 131072) * cfg.kvSlots;
  const dV = Math.min(dense, Math.max(0, cfg.vram - kv - 0.4));
  const hot = m.experts ? Math.floor((Math.max(0, cfg.vram - dV - kv - 0.3) * 1024) / expertMB) : 0;
  const warm = m.experts ? Math.floor((Math.max(0, cfg.ram - (dense - dV) - 2) * 1024) / expertMB) : 0;
  const N = m.layers * m.experts;
  const nvmeMBs = cfg.nvme * 1024 * (cfg.mirror ? 1.75 : 1) * (cfg.direct ? 1.15 : 1);
  const ref = m.ref[cfg.backend] * q.speed;
  let tps: number;
  if (!m.experts) tps = ref * (dense > cfg.ram + cfg.vram ? 0.15 : 1);
  else {
    const cov = clamp(Math.pow(clamp((hot + warm) / N, 0, 1), 1 / cfg.skew), 0, 1);
    const hotCov = clamp(Math.pow(clamp(hot / N, 0, 1), 1 / cfg.skew), 0, 1);
    const cost = m.layers * m.topk * (((1 - cov) * expertMB) / nvmeMBs + (Math.max(0, cov - hotCov) * expertMB) / (cfg.pcie * 1024)) * cfg.overlap;
    tps = 1 / (1 / ref + cost);
  }
  return { expertMB, dense, kv, dV, hot: Math.min(hot, N), warm: Math.min(warm, Math.max(0, N - hot)), cold: Math.max(0, N - hot - warm), N, total: dense + (N * expertMB) / 1024, tps, fits: dense + kv <= cfg.vram, nvmeMBs };
}

function shuffle(a: number[]): number[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const x = a[i]!;
    a[i] = a[j]!;
    a[j] = x;
  }
  return a;
}

export interface EngineSnapshot { tps: number; tokens: number; uptime: number; hot: number; warm: number; cold: number; vramUsed: number; ramUsed: number; gpuPct: number; ramPct: number; coldPct: number; nvmeMBps: number; pcieMBps: number; totalGB: number; N: number }

export class SimEngine {
  readonly m: SimModel;
  readonly E: number;
  readonly L: number;
  readonly N: number;
  readonly tier: Uint8Array;
  readonly lastFault: Float64Array;
  now = 0;
  tpsEMA: number;
  tokens = 0;
  events: LogEvent[] = [];
  private ref: Uint8Array;
  private posG: Int32Array;
  private posR: Int32Array;
  private g: number[] = [];
  private r: number[] = [];
  private hG = { i: 0 };
  private hR = { i: 0 };
  private ranks: number[][];
  private expertMB: number;
  private kv: number;
  private denseVRAM: number;
  private denseRAM: number;
  private hotCap: number;
  private warmCap: number;
  private nvmeMBs: number;
  private pcieMBs: number;
  private baseTok: number;
  private overlap: number;
  private skew: number;
  private prefetch: boolean;
  private totalGB: number;
  private driftT = 0;
  private warnT = -99;
  private accesses = 0;
  private gpuHits = 0;
  private ramHits = 0;
  private faults = 0;
  private nvmeWin = 0;
  private pcieWin = 0;
  private nvmeMBps = 0;
  private pcieMBps = 0;

  constructor(cfg: InferConfig, m: SimModel) {
    this.m = m;
    this.E = m.experts;
    this.L = m.layers;
    this.N = this.E * this.L;
    const p = planFor(cfg, m);
    this.expertMB = p.expertMB;
    this.kv = p.kv;
    this.denseVRAM = p.dV;
    this.denseRAM = p.dense - p.dV;
    this.hotCap = p.hot;
    this.warmCap = p.warm;
    this.nvmeMBs = p.nvmeMBs;
    this.pcieMBs = cfg.pcie * 1024;
    this.baseTok = 1 / (m.ref[cfg.backend] * QUANTS[cfg.quant].speed);
    this.overlap = cfg.overlap;
    this.skew = cfg.skew;
    this.prefetch = cfg.prefetch;
    this.totalGB = p.total;
    this.tier = new Uint8Array(this.N).fill(2);
    this.ref = new Uint8Array(this.N);
    this.lastFault = new Float64Array(this.N).fill(-1e9);
    this.posG = new Int32Array(this.N).fill(-1);
    this.posR = new Int32Array(this.N).fill(-1);
    this.ranks = Array.from({ length: this.L }, () => shuffle([...Array(this.E).keys()]));
    for (let rr = 0; rr < this.E; rr++)
      for (let l = 0; l < this.L; l++) {
        const id = l * this.E + this.ranks[l]![rr]!;
        if (this.g.length < this.hotCap) {
          this.tier[id] = 0;
          this.posG[id] = this.g.length;
          this.g.push(id);
        } else if (this.r.length < this.warmCap) {
          this.tier[id] = 1;
          this.posR[id] = this.r.length;
          this.r.push(id);
        }
      }
    this.tpsEMA = p.tps;
    if (m.experts) this.log("info", "sim.plan", { hot: p.hot, warm: p.warm, cold: p.cold });
    else this.log("info", "sim.dense", {});
    if (this.denseRAM > 0) this.log("warn", "sim.trunkRam", { gb: this.denseRAM.toFixed(1) });
  }

  private log(level: LogEvent["level"], code: string, args: LogEvent["args"]) {
    this.events.push({ id: newId(), t: this.now, level, code, args });
  }

  private remove(list: number[], pos: Int32Array, id: number, hand: { i: number }) {
    const i = pos[id]!;
    if (i < 0) return;
    const last = list.pop()!;
    if (i < list.length) {
      list[i] = last;
      pos[last] = i;
    }
    pos[id] = -1;
    if (hand.i >= list.length) hand.i = 0;
  }

  private clock(list: number[], pos: Int32Array, hand: { i: number }): number {
    if (!list.length) return -1;
    for (let n = 0; n < list.length * 2 + 2; n++) {
      const h = hand.i % list.length;
      const id = list[h]!;
      if (this.ref[id]) {
        this.ref[id] = 0;
        hand.i = (h + 1) % list.length;
        continue;
      }
      const last = list.pop()!;
      if (h < list.length) {
        list[h] = last;
        pos[last] = h;
      }
      pos[id] = -1;
      hand.i = list.length ? h % list.length : 0;
      return id;
    }
    return -1;
  }

  private insertR(id: number) {
    if (this.warmCap <= 0) {
      this.tier[id] = 2;
      return;
    }
    if (this.r.length >= this.warmCap) {
      const v = this.clock(this.r, this.posR, this.hR);
      if (v >= 0) this.tier[v] = 2;
    }
    this.tier[id] = 1;
    this.posR[id] = this.r.length;
    this.r.push(id);
  }

  private insertG(id: number) {
    if (this.hotCap <= 0) {
      this.insertR(id);
      return;
    }
    if (this.g.length >= this.hotCap) {
      const v = this.clock(this.g, this.posG, this.hG);
      if (v >= 0) this.insertR(v);
    }
    this.tier[id] = 0;
    this.ref[id] = 1;
    this.posG[id] = this.g.length;
    this.g.push(id);
  }

  private access(id: number): number {
    const t = this.tier[id];
    this.accesses++;
    if (t === 0) {
      this.ref[id] = 1;
      this.gpuHits++;
      return 0;
    }
    if (t === 1) {
      this.ramHits++;
      this.remove(this.r, this.posR, id, this.hR);
      this.insertG(id);
      this.pcieWin += this.expertMB;
      return this.expertMB / this.pcieMBs;
    }
    this.faults++;
    this.nvmeWin += this.expertMB;
    this.lastFault[id] = this.now;
    this.insertG(id);
    if (this.prefetch && Math.random() < 0.6) {
      const l = (id / this.E) | 0;
      for (let rr = 0; rr < 3; rr++) {
        const pid = l * this.E + this.ranks[l]![rr]!;
        if (this.tier[pid] === 2) {
          this.insertR(pid);
          this.nvmeWin += this.expertMB;
        }
      }
    }
    return this.expertMB / this.nvmeMBs + 0.0002;
  }

  tick(dt: number) {
    this.now += dt;
    if (!this.N) {
      this.tpsEMA = (1 / this.baseTok) * (this.denseRAM > 0 ? 0.5 : 1);
      this.tokens += Math.max(1, Math.round(this.tpsEMA * dt));
      return;
    }
    this.driftT += dt;
    if (this.driftT > 2.5) {
      this.driftT = 0;
      for (let n = 0; n < 6; n++) {
        const l = (Math.random() * this.L) | 0;
        const from = Math.min(this.E - 1, 15 + ((Math.random() * Math.max(1, this.E - 15)) | 0));
        const to = (Math.random() * 6) | 0;
        const rank = this.ranks[l]!;
        const [x] = rank.splice(from, 1);
        if (x !== undefined) rank.splice(to, 0, x);
      }
    }
    const n = Math.max(1, Math.round(this.tpsEMA * dt));
    let cost = 0;
    const f0 = this.faults;
    for (let t = 0; t < n; t++)
      for (let l = 0; l < this.L; l++) {
        const seen = new Set<number>();
        for (let k = 0; k < this.m.topk; k++) {
          let rr: number;
          let tries = 0;
          do rr = Math.min(this.E - 1, Math.floor(this.E * Math.pow(Math.random(), this.skew)));
          while (seen.has(rr) && ++tries < 12);
          seen.add(rr);
          cost += this.access(l * this.E + this.ranks[l]![rr]!);
        }
      }
    this.tpsEMA += (1 / (this.baseTok + (cost / n) * this.overlap) - this.tpsEMA) * 0.25;
    this.tokens += n;
    this.nvmeMBps = this.nvmeWin / dt;
    this.pcieMBps = this.pcieWin / dt;
    this.nvmeWin = 0;
    this.pcieWin = 0;
    const faultRate = (this.faults - f0) / (n * this.L * this.m.topk);
    if (faultRate > 0.35 && this.now - this.warnT > 6) {
      this.warnT = this.now;
      this.log("warn", "sim.faults", { pct: (faultRate * 100).toFixed(0) });
    }
  }

  snapshot(): EngineSnapshot {
    const a = Math.max(1, this.accesses);
    return {
      tps: this.tpsEMA, tokens: this.tokens, uptime: this.now, hot: this.g.length, warm: this.r.length, cold: this.N - this.g.length - this.r.length,
      vramUsed: this.denseVRAM + this.kv + (this.g.length * this.expertMB) / 1024, ramUsed: this.denseRAM + 2 + (this.r.length * this.expertMB) / 1024,
      gpuPct: this.N ? this.gpuHits / a : 1, ramPct: this.N ? this.ramHits / a : 0, coldPct: this.N ? this.faults / a : 0,
      nvmeMBps: this.nvmeMBps, pcieMBps: this.pcieMBps, totalGB: this.totalGB, N: this.N,
    };
  }
}
