import { describe, expect, it } from "vitest";
import catalog from "@/lib/mylai/colibri-catalog.json";
import { categoryModels, modelCategory } from "@/lib/mylai/model-categories";

describe("Model hub categories", () => {
  it("separates chat, image and coding models without inventing audio models", () => {
    expect(categoryModels(catalog, "chat", false, false)).toHaveLength(24);
    expect(categoryModels(catalog, "image", false, false).map((model) => model.id)).toEqual(["qwen-image-2.1", "qwen-image-2.1-turbo"]);
    expect(categoryModels(catalog, "code", false, false).map((model) => model.id)).toEqual(["qwen3-coder", "qwen3-coder-q3", "qwen3-coder-30b"]);
    expect(categoryModels(catalog, "audio", false, false)).toEqual([]);
  });
  it("keeps the measured suitability filter within each category", () => {
    const measured = catalog.map((model) => ({ ...model, fits: model.id === "qwen3-coder-q3" }));
    expect(categoryModels(measured, "code", true, false).map((model) => model.id)).toEqual(["qwen3-coder-q3"]);
    expect(categoryModels(measured, "code", true, true)).toHaveLength(3);
    expect(categoryModels(measured, "chat", true, false)).toEqual([]);
  });
  it("does not classify unknown model kinds as chat", () => {
    const model = catalog[0]!;
    expect(modelCategory({ ...model, kind: "audio" })).toBe("audio");
    expect(modelCategory({ ...model, kind: "video" })).toBeNull();
  });
});