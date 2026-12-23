import { describe, expect, it } from "vitest";
import { localDay, summarizeUsage, type StatsRun } from "@/lib/mylai/statistics";

const now = new Date(2026, 11, 23, 12);
const run = (daysAgo: number, override: Partial<StatsRun> = {}): StatsRun => ({ date: new Date(2026, 11, 23 - daysAgo, 10).toISOString(), model: "Model A", type: "inference", tokens: 100, dur: 10, simulated: false, ...override });

describe("Statistics", () => {
  it("counts today's saved runs only, excluding simulations by default", () => {
    const result = summarizeUsage([run(0), run(0, { simulated: true }), run(1)], "today", false, now);
    expect(result.totals).toEqual({ tokens: 100, seconds: 10, inference: 1, training: 0 });
    expect(result.daily).toHaveLength(1);
  });
  it("includes simulations only when requested", () => {
    expect(summarizeUsage([run(0), run(0, { simulated: true, type: "train" })], "today", true, now).totals).toEqual({ tokens: 200, seconds: 20, inference: 1, training: 1 });
  });
  it("uses seven calendar days with empty days and excludes older runs", () => {
    const result = summarizeUsage([run(0), run(6), run(7)], "7", false, now);
    expect(result.daily).toHaveLength(7);
    expect(result.daily[0]?.day).toBe("2026-12-17");
    expect(result.daily[1]?.tokens).toBe(0);
    expect(result.totals.inference).toBe(2);
  });
  it("uses 30 days and all saved history when selected", () => {
    expect(summarizeUsage([run(29), run(30)], "30", false, now).totals.inference).toBe(1);
    expect(summarizeUsage([run(29), run(30)], "all", false, now).totals.inference).toBe(2);
  });
  it("weights inference speed by duration and excludes training from speed", () => {
    const result = summarizeUsage([run(0), run(0, { tokens: 300, dur: 90 }), run(0, { type: "train", tokens: 9000, model: "Model B" })], "all", false, now);
    expect(result.averageTps).toBe(4);
    expect(result.models[0]?.model).toBe("Model B");
    expect(result.models[1]?.tokens).toBe(400);
  });
  it("handles invalid dates, future runs and non-finite numbers without corrupting totals", () => {
    const result = summarizeUsage([run(-1), run(0, { date: "invalid" }), run(0, { tokens: NaN, dur: -1 })], "all", true, now);
    expect(result.totals).toEqual({ tokens: 0, seconds: 0, inference: 1, training: 0 });
    expect(result.averageTps).toBeNull();
  });
  it("attributes runs by local day, not UTC day", () => {
    const date = new Date(2026, 11, 23, 0, 1);
    expect(localDay(date)).toBe("2026-12-23");
  });
});