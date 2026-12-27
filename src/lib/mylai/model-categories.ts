import type { CatalogModel } from "./hardware";

export const MODEL_CATEGORIES = ["chat", "image", "audio", "code"] as const;
export type ModelCategory = (typeof MODEL_CATEGORIES)[number];

export function modelCategory(model: CatalogModel): ModelCategory | null {
  if (model.kind === "image") return "image";
  if (model.kind === "audio") return "audio";
  if (model.kind !== "text") return null;
  return /coder/i.test(model.id) || /coder/i.test(model.name) ? "code" : "chat";
}

export function categoryModels(models: CatalogModel[], category: ModelCategory, measured: boolean, showAll: boolean): CatalogModel[] {
  return models.filter((model) => modelCategory(model) === category && (!measured || showAll || model.fits === true));
}