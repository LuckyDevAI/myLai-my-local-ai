import { fmtGB } from "./format";
import type { CatalogModel, HardwareSummary } from "./hardware";

// Trust colibri's measured fit, not a new memory-usage or performance model.
function fitRank(model: CatalogModel): number {
  if (model.fits !== true) return 2;
  return model.status === "tight" ? 1 : 0;
}

function speed(model: CatalogModel): number {
  const value = model.estimate?.tok_s;
  return model.kind === "text" && value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Suitable with margin first, then tight fits, then unsuitable; deterministic ties. */
export function rankModels(models: CatalogModel[], measured: boolean): CatalogModel[] {
  if (!measured) return [...models];
  return [...models].sort((a, b) =>
    fitRank(a) - fitRank(b) ||
    Number(b.recommended === true) - Number(a.recommended === true) ||
    speed(b) - speed(a) ||
    a.ram_min_gb - b.ram_min_gb ||
    a.download_gb - b.download_gb ||
    a.id.localeCompare(b.id, "en"));
}

/** Requirements are not actual usage; token rates are estimates, never benchmarks. */
export function modelReason(model: CatalogModel, hardware: HardwareSummary | null): [string, string] {
  if (!hardware) return ["Hardware non ancora rilevato: compatibilità da verificare.", "Hardware not yet detected: compatibility needs checking."];
  if (model.status === "unsupported") return ["Non disponibile per questo sistema.", "Not available for this system."];
  if (model.status === "needs-ram") return [
    `RAM insufficiente: minimo ${fmtGB(model.ram_min_gb)} GB, rilevati ${fmtGB(hardware.ramGB)} GB.`,
    `Not enough RAM: minimum ${fmtGB(model.ram_min_gb)} GB, detected ${fmtGB(hardware.ramGB)} GB.`,
  ];
  if (model.status === "needs-disk") return [
    `Disco insufficiente: download ${fmtGB(model.download_gb)} GB, liberi ${fmtGB(hardware.diskFreeGB)} GB.`,
    `Not enough disk space: ${fmtGB(model.download_gb)} GB download, ${fmtGB(hardware.diskFreeGB)} GB free.`,
  ];
  if (model.fits !== true) return ["Compatibilità non confermata dal rilevamento locale.", "Compatibility not confirmed by local detection."];
  const prefix: [string, string] = model.status === "tight"
    ? ["Adatto, ma con poco margine secondo colibri.", "Suitable, but with little headroom according to colibri."]
    : model.recommended
      ? ["Consigliato da colibri per questo hardware.", "Recommended by colibri for this hardware."]
      : ["Adatto secondo il rilevamento di colibri.", "Suitable according to colibri's detection."];
  const placement: Record<string, [string, string]> = {
    gpu: ["Modello sulla GPU", "Model on the GPU"],
    hybrid: ["Modello tra GPU e RAM", "Model split between GPU and RAM"],
    ram: ["Modello in RAM", "Model in RAM"],
    ssd: ["Modello in parte letto dal disco", "Model partly read from disk"],
  };
  const tier = model.kind === "text" ? placement[model.estimate?.tier ?? ""] : undefined;
  if (tier) return [
    `${prefix[0]} ${tier[0]}${speed(model) ? `, ~${speed(model)} token/s stimati` : ""}.`,
    `${prefix[1]} ${tier[1]}${speed(model) ? `, ~${speed(model)} estimated tokens/s` : ""}.`,
  ];
  return [
    `${prefix[0]} RAM minima ${fmtGB(model.ram_min_gb)} GB su ${fmtGB(hardware.ramGB)} GB rilevati.`,
    `${prefix[1]} Minimum RAM ${fmtGB(model.ram_min_gb)} GB out of ${fmtGB(hardware.ramGB)} GB detected.`,
  ];
}