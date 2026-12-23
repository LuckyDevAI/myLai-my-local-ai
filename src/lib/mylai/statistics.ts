/** Calendar-day summaries of saved runs. Never mix the active run into history. */
export type StatsPeriod = "today" | "7" | "30" | "all";
export interface StatsRun {
  date: string; model: string; type: "inference" | "train";
  tokens: number; dur: number; simulated: boolean;
}
export interface UsageTotals { tokens: number; seconds: number; inference: number; training: number }
export interface DailyUsage extends UsageTotals { day: string }
const empty = (): UsageTotals => ({ tokens: 0, seconds: 0, inference: 0, training: 0 });
const positive = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function summarizeUsage(runs: StatsRun[], period: StatsPeriod, includeSim: boolean, now: Date) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === "7" || period === "30") start.setDate(start.getDate() - (Number(period) - 1));
  const selected = runs.filter((run) => {
    const at = new Date(run.date).getTime();
    return Number.isFinite(at) && at <= now.getTime() && (period === "all" || at >= start.getTime()) && (includeSim || !run.simulated);
  });
  const totals = empty();
  const daily = new Map<string, DailyUsage>();
  const models = new Map<string, UsageTotals>();
  let inferenceTokens = 0;
  let inferenceSeconds = 0;
  const add = (target: UsageTotals, run: StatsRun) => {
    target.tokens += positive(run.tokens);
    target.seconds += positive(run.dur);
    if (run.type === "inference") target.inference++;
    else target.training++;
  };
  // Show zero-activity days too; calendar arithmetic also works across DST.
  if (period !== "all") {
    const cursor = new Date(start);
    while (cursor <= now) {
      const day = localDay(cursor);
      daily.set(day, { day, ...empty() });
      cursor.setDate(cursor.getDate() + 1);
    }
  }
  for (const run of selected) {
    const day = localDay(new Date(run.date));
    const bucket = daily.get(day) ?? { day, ...empty() };
    const model = models.get(run.model) ?? empty();
    add(totals, run); add(bucket, run); add(model, run);
    daily.set(day, bucket); models.set(run.model, model);
    if (run.type === "inference" && positive(run.dur) > 0) {
      inferenceTokens += positive(run.tokens);
      inferenceSeconds += positive(run.dur);
    }
  }
  return {
    totals,
    averageTps: inferenceSeconds > 0 ? inferenceTokens / inferenceSeconds : null,
    daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)),
    models: [...models].map(([model, usage]) => ({ model, ...usage })).sort((a, b) => b.tokens - a.tokens),
  };
}