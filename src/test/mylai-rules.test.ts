import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LANG_CODES, directionFor, matchLanguage, orderedLanguages } from "@/lib/i18n/languages";
import { DEFAULT_TRAIN, TRAIN_MODELS, trainVramGB } from "@/lib/mylai/catalog";
import { csvToRecords, parseCsv } from "@/lib/mylai/csv";
import { parseDatasetText } from "@/lib/mylai/dataset";
import { trainFit, type HardwareSummary } from "@/lib/mylai/hardware";
import { newId } from "@/lib/mylai/ids";
import { canSendToken, checkTrainerBase } from "@/lib/mylai/trainer-rules";
import { fromYaml, toYaml } from "@/lib/mylai/yaml";

describe("CSV reading", () => {
  it("keeps commas, quotes and line breaks that are inside quoted fields", () => {
    const text = 'prompt,completion\r\n"Hello, world","She said ""hi"""\n"line one\nline two",plain\n';
    expect(parseCsv(text)).toEqual([
      ["prompt", "completion"],
      ["Hello, world", 'She said "hi"'],
      ["line one\nline two", "plain"],
    ]);
  });
  it("reads semicolon files and does not split on the commas inside them", () => {
    const { columns, rows } = csvToRecords('a;b\n"1;5";2,5\n', ";");
    expect(columns).toEqual(["a", "b"]);
    expect(rows).toEqual([{ a: "1;5", b: "2,5" }]);
  });
  it("keeps empty fields and ignores blank lines", () => {
    expect(parseCsv("a,b,c\n1,,3\n\n,,\n")).toEqual([["a", "b", "c"], ["1", "", "3"], ["", "", ""]]);
  });
  it("loads a CSV dataset with a multi-line answer as one row", () => {
    const ds = parseDatasetText("d.csv", 'text,completion\n"q, 1","a\nb"\n', 30, false);
    expect(ds.rows).toHaveLength(1);
    expect(ds.rows[0]).toEqual({ text: "q, 1", completion: "a\nb" });
  });
});

describe("History ids", () => {
  it("never repeat, also across restarts (no counter that starts again from 1)", () => {
    const ids = new Set(Array.from({ length: 5000 }, () => newId()));
    expect(ids.size).toBe(5000);
    expect([...ids].every((id) => id.length >= 16 && !/^\d+$/.test(id))).toBe(true);
  });
});

describe("Hugging Face token", () => {
  it("may travel only over https or to this same computer", () => {
    expect(canSendToken("https://trainer.example.com")).toBe(true);
    expect(canSendToken("http://127.0.0.1:8090")).toBe(true);
    expect(canSendToken("http://localhost:8090/")).toBe(true);
    expect(canSendToken("http://192.168.1.20:8090")).toBe(false);
    expect(canSendToken("http://trainer.example.com")).toBe(false);
    expect(checkTrainerBase("ftp://x").ok).toBe(false);
    expect(checkTrainerBase("not a url").ok).toBe(false);
  });
  it("is not part of the saved training configuration", () => {
    expect(Object.keys(DEFAULT_TRAIN).some((k) => /token/i.test(k))).toBe(false);
    expect(toYaml({ ...DEFAULT_TRAIN })).not.toMatch(/token:/i);
  });
});

describe("Training models suited to the machine", () => {
  const hw = (vramGB: number, ramGB: number): HardwareSummary => ({ cpu: "x", threads: 8, ramGB, ramFreeGB: ramGB, ramBandwidth: null, gpu: vramGB ? "gpu" : null, gpuIntegrated: false, vramGB, diskFreeGB: 100, diskKind: "ssd", backend: "cpu" });
  const need = (id: string) => {
    const m = TRAIN_MODELS.find((x) => x.id === id)!;
    return trainVramGB(m, { method: "lora", batch: m.defBatch, ctx: m.defCtx, gradCkpt: true });
  };
  it("uses the graphics card when the run fits its memory", () => {
    expect(trainFit(need("qwen3-0.6b"), hw(8, 16))).toBe("gpu");
  });
  it("leaves out a model that fits neither the card nor the RAM", () => {
    expect(trainFit(need("qwen3-8b"), hw(8, 16))).toBe("no");
  });
  it("falls back to the CPU when there is no card but enough RAM", () => {
    expect(trainFit(need("minilm"), hw(0, 16))).toBe("cpu");
  });
  it("does not judge before the hardware is measured", () => {
    expect(trainFit(need("qwen3-8b"), null)).toBe("unknown");
  });
});

describe("Training configuration file", () => {
  it("survives a save and a load", () => {
    expect(fromYaml(toYaml({ ...DEFAULT_TRAIN }, "comment"))).toEqual({ ...DEFAULT_TRAIN });
  });
});

describe("50 languages", () => {
  const dir = path.resolve(__dirname, "../lib/i18n/core");
  const read = (code: string) => JSON.parse(readFileSync(path.join(dir, `${code}.json`), "utf8")) as Record<string, string>;
  const en = read("en");
  it("has exactly the 50 catalog languages, each with every menu, tutorial and help text", () => {
    expect(LANG_CODES).toHaveLength(50);
    expect(readdirSync(dir).map((f) => f.replace(".json", "")).sort()).toEqual([...LANG_CODES].sort());
    for (const code of LANG_CODES) {
      const dict = read(code);
      expect(Object.keys(dict).sort(), code).toEqual(Object.keys(en).sort());
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim().length, `${code}:${key}`).toBeGreaterThan(0);
        if (key === "tutorial.step") expect(value, code).toMatch(/\{n\}.*\{total\}|\{total\}.*\{n\}/);
      }
    }
  });
  it("is really translated: a language other than English differs from English", () => {
    for (const code of LANG_CODES.filter((c) => c !== "en")) {
      const dict = read(code);
      const same = Object.keys(en).filter((k) => dict[k] === en[k]).length;
      expect(same, code).toBeLessThan(Object.keys(en).length * 0.25);
    }
  });
  it("puts the system language first and knows right-to-left scripts", () => {
    expect(matchLanguage("it-IT")).toBe("it");
    expect(orderedLanguages("it")[0]?.[0]).toBe("it");
    expect(matchLanguage("xx-YY")).toBeNull();
    expect(directionFor("ar")).toBe("rtl");
    expect(directionFor("it")).toBe("ltr");
  });
});
