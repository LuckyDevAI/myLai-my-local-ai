import { describe, expect, it } from "vitest";
import catalog from "@/lib/mylai/colibri-catalog.json";
import type { CatalogModel, HardwareSummary } from "@/lib/mylai/hardware";
import { categoryModels } from "@/lib/mylai/model-categories";
import { modelReason, rankModels } from "@/lib/mylai/model-ranking";

const base = catalog[0]!;
const model = (id: string, patch: Partial<CatalogModel> = {}): CatalogModel => ({ ...base, id, fits: true, status: "good", recommended: false, ...patch });
const hw: HardwareSummary = { cpu: "Test CPU", threads: 8, ramGB: 16, ramFreeGB: 7, ramBandwidth: null, gpu: null, gpuIntegrated: false, vramGB: 0, diskFreeGB: 10, diskKind: "ssd", backend: "cpu" };
const estimate = (tok_s: number) => ({ tier: "ram" as const, tok_s, where: "RAM", backend: "cpu" });

describe("Local hardware model ranking", () => {
  it("puts suitable models before tight and unsuitable models regardless of speed or recommendation", () => {
    const models = [model("no", { fits: false, recommended: true, estimate: estimate(100) }), model("tight", { status: "tight", recommended: true }), model("good")];
    expect(rankModels(models, true).map((m) => m.id)).toEqual(["good", "tight", "no"]);
    expect(models.map((m) => m.id)).toEqual(["no", "tight", "good"]);
  });
  it("favours measured recommendations, then estimated speed, then smaller requirements for ties", () => {
    const models = [model("slow", { estimate: estimate(5) }), model("large", { estimate: estimate(20), ram_min_gb: 12 }), model("small", { estimate: estimate(20), ram_min_gb: 4 }), model("recommended", { recommended: true, estimate: estimate(1) })];
    expect(rankModels(models, true).map((m) => m.id)).toEqual(["recommended", "small", "large", "slow"]);
  });
  it("preserves catalogue order without hardware and does not claim suitability", () => {
    const models = [model("b"), model("a", { recommended: true })];
    expect(rankModels(models, false)).toEqual(models);
    expect(modelReason(models[0]!, null)).toEqual(["Hardware non ancora rilevato: compatibilità da verificare.", "Hardware not yet detected: compatibility needs checking."]);
  });
  it("keeps category and suitability filters intact", () => {
    const models = [model("coder", { name: "Coder" }), model("chat", { name: "Chat" }), model("other-coder", { name: "Coder", fits: false })];
    expect(rankModels(categoryModels(models, "code", true, false), true).map((m) => m.id)).toEqual(["coder"]);
    expect(rankModels(categoryModels(models, "code", true, true), true).map((m) => m.id)).toEqual(["coder", "other-coder"]);
  });
  it("explains real RAM and disk limits in both languages without treating minimum RAM as usage", () => {
    expect(modelReason(model("ram", { fits: false, status: "needs-ram", ram_min_gb: 24 }), hw)).toEqual(["RAM insufficiente: minimo 24.0 GB, rilevati 16.0 GB.", "Not enough RAM: minimum 24.0 GB, detected 16.0 GB."]);
    expect(modelReason(model("disk", { fits: false, status: "needs-disk", download_gb: 20 }), hw)).toEqual(["Disco insufficiente: download 20.0 GB, liberi 10.0 GB.", "Not enough disk space: 20.0 GB download, 10.0 GB free."]);
    expect(modelReason(model("os", { fits: false, status: "unsupported" }), hw)).toEqual(["Non disponibile per questo sistema.", "Not available for this system."]);
  });
  it("labels estimates and tight fits, and makes no speed claim for images or invalid estimates", () => {
    expect(modelReason(model("tight", { status: "tight", estimate: estimate(12) }), hw)[0]).toBe("Adatto, ma con poco margine secondo colibri. Modello in RAM, ~12 token/s stimati.");
    expect(modelReason(model("image", { kind: "image", ram_min_gb: 8, estimate: estimate(12) }), hw)[0]).toBe("Adatto secondo il rilevamento di colibri. RAM minima 8.0 GB su 16.0 GB rilevati.");
    expect(modelReason(model("bad", { estimate: estimate(NaN) }), hw)[1]).toBe("Suitable according to colibri's detection. Model in RAM.");
    const unknown = model("unknown");
    delete unknown.fits;
    expect(modelReason(unknown, hw)[0]).toBe("Compatibilità non confermata dal rilevamento locale.");
  });
});