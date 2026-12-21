/** The report of electron/py/mylai_probe.py: colibri's setup_hw.py, model_fit.py and setup_catalog.py. */
export interface ModelEstimate { tier: "gpu" | "hybrid" | "ram" | "ssd"; tok_s: number; where: string; backend: string }
export interface CatalogModel {
  id: string;
  name: string;
  family: string;
  repo: string;
  download_gb: number;
  ram_min_gb: number;
  ram_good_gb: number;
  kind: string;
  runs: string;
  summary: string;
  status?: "good" | "tight" | "needs-ram" | "needs-disk" | "unsupported";
  fits?: boolean;
  reason?: string;
  recommended?: boolean;
  license_note?: string;
  estimate?: ModelEstimate | null;
}
export interface MachineCard { name: string; vendor: string | null; kind: string; vram: number; gbs: number | null }
export interface HardwareReport {
  engine_version: string | null;
  measured: boolean;
  measuredAt: string;
  backend: "cuda" | "vulkan" | "cpu";
  hardware: {
    os?: { platform?: string; pretty_name?: string; machine?: string };
    cpu?: { name?: string; logical_cores?: number; physical_cores?: number };
    memory?: { total?: number; available?: number };
    disk?: { path?: string; free_bytes?: number } | null;
  };
  machine: { ram: number; ram_avail: number | null; ram_gbs: number | null; cpu_gbs: number | null; cards: MachineCard[]; integrated: string | null; disk: "nvme" | "ssd" | "hdd" | null; cpu: string | null; cores: number | null };
  models: CatalogModel[];
}

export interface HardwareSummary {
  cpu: string;
  threads: number;
  ramGB: number;
  ramFreeGB: number;
  ramBandwidth: number | null;
  gpu: string | null;
  gpuIntegrated: boolean;
  vramGB: number;
  diskFreeGB: number;
  diskKind: string | null;
  backend: string;
}

export function summarize(report: HardwareReport): HardwareSummary {
  const cards = report.machine.cards ?? [];
  const best = [...cards].sort((a, b) => b.vram - a.vram)[0];
  return {
    cpu: report.hardware.cpu?.name ?? report.machine.cpu ?? "CPU",
    threads: report.hardware.cpu?.logical_cores ?? report.machine.cores ?? 0,
    ramGB: (report.hardware.memory?.total ?? report.machine.ram ?? 0) / 1e9,
    ramFreeGB: (report.hardware.memory?.available ?? 0) / 1e9,
    ramBandwidth: report.machine.ram_gbs,
    gpu: best?.name ?? report.machine.integrated ?? null,
    gpuIntegrated: !best && Boolean(report.machine.integrated),
    vramGB: cards.reduce((sum, c) => sum + (c.vram || 0), 0) / 1e9,
    diskFreeGB: (report.hardware.disk?.free_bytes ?? 0) / 1e9,
    diskKind: report.machine.disk,
    backend: report.backend,
  };
}

export type TrainFit = "gpu" | "cpu" | "no" | "unknown";

/** Where a training run of `vramNeedGB` can live on this machine. */
export function trainFit(vramNeedGB: number, hw: HardwareSummary | null): TrainFit {
  if (!hw) return "unknown";
  if (hw.vramGB > 0 && vramNeedGB <= hw.vramGB * 0.9) return "gpu";
  if (vramNeedGB * 1.5 <= hw.ramGB * 0.8) return "cpu";
  return "no";
}
