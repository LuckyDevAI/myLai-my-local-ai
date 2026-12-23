import { useEffect, useState } from "react";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Activity, BarChart3 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { fmtGB, fmtInt, fmtTps } from "@/lib/mylai/format";
import { summarizeUsage, type DailyUsage, type StatsPeriod } from "@/lib/mylai/statistics";
import { useApp } from "../store";
import { Seg, Spark, Tile } from "../ui";

const route = getRouteApi("/");

function DailyChart({ days, metric, title }: { days: DailyUsage[]; metric: "tokens" | "runs"; title: string }) {
  const { lang } = useI18n();
  const value = (d: DailyUsage) => metric === "tokens" ? d.tokens : d.inference + d.training;
  const max = Math.max(1, ...days.map(value));
  return (
    <div className="card min-w-0">
      <h3>{title}</h3>
      <div className="mt-4 overflow-x-auto" role="img" aria-label={title}>
        <div className="flex h-44 items-end gap-2 border-b border-border" style={{ minWidth: days.length * 32 }}>
          {days.map((d) => (
            <div key={d.day} className="flex h-full min-w-6 flex-1 flex-col items-center justify-end gap-2" title={`${d.day}: ${fmtInt(value(d), lang)}`}>
              <div className="w-full max-w-10 rounded-t bg-[var(--acc)]" style={{ height: `${value(d) / max * 78}%`, minHeight: value(d) > 0 ? 2 : 0, opacity: metric === "runs" ? 0.6 : 1 }} />
              <span className="whitespace-nowrap text-[10px] text-muted-foreground">{d.day.slice(8)}/{d.day.slice(5, 7)}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{days[0]?.day} — {days[days.length - 1]?.day}</p>
    </div>
  );
}

export function StatisticsView() {
  const app = useApp();
  const { L, t, lang } = useI18n();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const period: StatsPeriod = search.period === "today" || search.period === "30" || search.period === "all" ? search.period : "7";
  const includeSim = search.includeSim ?? false;
  const [, refreshClock] = useState(0);
  const now = new Date();
  useEffect(() => {
    const timer = setInterval(() => refreshClock((tick) => tick + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  const usage = summarizeUsage(app.runs, period, includeSim, now);
  const sim = app.cfg.mode === "sim";
  const snap = app.running && sim ? app.snap : null;
  const active = app.running;
  const status = active ? L("In esecuzione", "Running") : app.starting ? L("Avvio in corso…", "Starting…") : L("Fermo", "Stopped");
  const model = active ? (sim ? app.simModel.name : app.apiModel) : "—";
  const speed = active ? (sim ? snap?.tps : app.liveStats.tps) : null;
  const tokens = active ? (sim ? snap?.tokens : app.liveStats.tokens) : null;
  const dash = "—";

  return (
    <div className="col">
      <div className="head"><h1>{t("nav.statistics")}</h1><p>{L("Monitor del motore e attività salvata su questo computer.", "Engine monitor and activity saved on this computer.")}</p></div>

      <section aria-labelledby="stats-monitor" className="col">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="stats-monitor" className="flex items-center gap-2 text-lg font-semibold"><Activity size={20} aria-hidden="true" />{L("Monitor in tempo reale", "Real-time monitor")}</h2>
          <span className={"badge" + (active ? " run" : "")}>{status}</span>
        </div>
        {sim && active ? <div className="warnbox">{L("Simulazione didattica: tutte le misure live sono stime, nessun modello reale è in esecuzione.", "Teaching simulation: all live measurements are estimates, no real model is running.")}</div> : null}
        {!active ? <div className="card flex flex-wrap items-center justify-between gap-3"><span className="text-sm text-muted-foreground">{L("Nessun motore attivo. Le statistiche storiche restano disponibili qui sotto.", "No active engine. Historical statistics remain available below.")}</span><Link to="/" search={{ view: "inference" }} className="btn ghost">{L("Apri Inferenza", "Open Inference")}</Link></div> : null}
        <div className="tiles">
          <Tile l={L("Modello attivo", "Active model")} v={<span className="break-words text-base">{model}</span>} s={active ? sim ? L("Simulazione", "Simulation") : L("Motore reale", "Real engine") : status} />
          <Tile l="token/s" v={speed ? fmtTps(speed) : dash} s={sim ? L("Stima del simulatore", "Simulator estimate") : L("Stimati dal testo ricevuto", "Estimated from received text")} />
          <Tile l={L("Token della sessione", "Session tokens")} v={tokens != null ? fmtInt(tokens, lang) : dash} s={L("Conteggio stimato", "Estimated count")} />
          <Tile l={L("Primo token (TTFT)", "First token (TTFT)")} v={active && !sim && app.liveStats.ttft ? `${Math.round(app.liveStats.ttft)} ms` : dash} s={L("Ultima risposta", "Last answer")} />
        </div>
        <div className="card"><h3>{L("Andamento della velocità", "Speed over time")} · token/s</h3>
          {active && app.hist.length > 0 ? <div className="mt-3" role="img" aria-label={L("Velocità in tempo reale", "Real-time speed")}><Spark data={app.hist} /></div> : <p className="mt-3 text-sm text-muted-foreground">{L("Il grafico si aggiorna durante la simulazione o mentre ricevi una risposta reale.", "The chart updates during simulation or while receiving a real answer.")}</p>}
          <p className="mt-2 text-xs text-muted-foreground">{L("Ultimi 160 campioni della sessione corrente. In modalità reale i token sono stimati dal testo, non dal contatore del modello.", "Last 160 samples of the current session. In real mode tokens are estimated from text, not from the model's counter.")}</p>
        </div>
        <div className="row2">
          <div className="card"><h3>{L("Memoria e hardware", "Memory and hardware")}</h3>
            {snap ? <><div className="pv"><span>VRAM · {L("stima", "estimate")}</span><b>{fmtGB(snap.vramUsed)} GB</b></div><div className="pv"><span>RAM · {L("stima", "estimate")}</span><b>{fmtGB(snap.ramUsed)} GB</b></div><div className="pv"><span>SSD · {L("letture stimate", "estimated reads")}</span><b>{fmtInt(snap.nvmeMBps, lang)} MB/s</b></div></> : <p className="mt-3 text-sm text-muted-foreground">{L("Il motore reale non espone l'utilizzo live di GPU, RAM e SSD: nessun valore viene inventato.", "The real engine does not expose live GPU, RAM and SSD usage: no values are invented.")}</p>}
            {app.hwSummary && app.hw ? <><div className="pv"><span>{L("RAM totale rilevata", "Detected total RAM")}</span><b>{fmtGB(app.hwSummary.ramGB)} GB</b></div><div className="pv"><span>{L("VRAM totale rilevata", "Detected total VRAM")}</span><b>{fmtGB(app.hwSummary.vramGB)} GB</b></div><div className="pv"><span>{L("Spazio libero rilevato", "Detected free disk space")}</span><b>{fmtGB(app.hwSummary.diskFreeGB)} GB</b></div><p className="mt-2 text-xs text-muted-foreground">{L("Ultima rilevazione, non utilizzo live:", "Last detection, not live usage:")} {new Date(app.hw.measuredAt).toLocaleString(lang)}</p></> : <p className="mt-3 text-xs text-muted-foreground">{L("Hardware non rilevato: disponibile nell'app desktop dall'Hub dei modelli.", "Hardware not detected: available in the desktop app from the Model hub.")}</p>}
          </div>
          <div className="card"><h3>{L("Addestramento in corso", "Current training")}</h3>
            {app.training ? <><span className={"badge mt-3" + (app.runMode === "sim" ? " sim" : " run")}>{app.runMode === "sim" ? L("Simulazione", "Simulation") : L("Servizio reale", "Real service")}</span><div className="pv"><span>{L("Modello", "Model")}</span><b>{app.tm.name}</b></div>{app.tSnap ? <><div className="pv"><span>Step</span><b>{fmtInt(app.tSnap.step, lang)} / {fmtInt(app.tSnap.steps, lang)}</b></div><div className="pv"><span>Loss</span><b>{app.tSnap.step > 0 ? app.tSnap.loss.toFixed(3) : dash}</b></div><div className="pv"><span>{L("Tempo residuo stimato", "Estimated time remaining")}</span><b>{Math.round(app.tSnap.eta)} s</b></div><progress className="mt-3 w-full accent-[var(--acc)]" aria-label={L("Avanzamento addestramento", "Training progress")} max={1} value={app.tSnap.progress} /></> : <p className="mt-3 text-sm">{L("In attesa delle misure del servizio…", "Waiting for service measurements…")}</p>}</> : <p className="mt-3 text-sm text-muted-foreground">{L("Nessun addestramento in corso.", "No training in progress.")}</p>}
            <Link to="/" search={{ view: "train" }} className="btn ghost mt-4">{L("Apri Addestra", "Open Train")}</Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="stats-history" className="col mt-5 border-t border-border pt-5">
        <h2 id="stats-history" className="flex items-center gap-2 text-lg font-semibold"><BarChart3 size={20} aria-hidden="true" />{L("Statistiche giornaliere e storiche", "Daily and historical statistics")}</h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Seg label={L("Periodo statistiche", "Statistics period")} value={period} options={[["today", L("Oggi", "Today")], ["7", L("7 giorni", "7 days")], ["30", L("30 giorni", "30 days")], ["all", L("Tutto", "All")]]} onChange={(value) => void navigate({ search: (prev) => ({ ...prev, period: value }) })} />
          <label className="chk"><input type="checkbox" checked={includeSim} onChange={(e) => void navigate({ search: (prev) => ({ ...prev, includeSim: e.target.checked }) })} />{L("Includi simulazioni", "Include simulations")}</label>
        </div>
        <p className="text-xs text-muted-foreground">{L("Solo run salvati alla conclusione o all'arresto, attribuiti al giorno di fine sul tuo computer. La cronologia conserva gli ultimi 100 run; svuotarla cancella anche queste statistiche. I token possono essere stimati.", "Only runs saved at completion or stop, assigned to the finishing day on your computer. History retains the last 100 runs; clearing it also clears these statistics. Tokens may be estimated.")} {includeSim ? L("Totali comprensivi di simulazioni.", "Totals include simulations.") : L("Simulazioni escluse.", "Simulations excluded.")}</p>
        <div className="tiles" data-testid="usage-totals">
          <Tile l={L("Token totali", "Total tokens")} v={fmtInt(usage.totals.tokens, lang)} />
          <Tile l={L("Run di inferenza", "Inference runs")} v={usage.totals.inference} />
          <Tile l={L("Run di addestramento", "Training runs")} v={usage.totals.training} />
          <Tile l={L("Tempo totale", "Total time")} v={`${(usage.totals.seconds / 3600).toFixed(2)} h`} s={`${fmtInt(usage.totals.seconds, lang)} s`} />
          <Tile l={L("Velocità media", "Average speed")} v={usage.averageTps == null ? dash : `${fmtTps(usage.averageTps)} token/s`} s={L("Token di inferenza / durata totale di inferenza, pause incluse", "Inference tokens / total inference duration, including idle time")} />
        </div>
        {usage.totals.inference + usage.totals.training === 0 ? <div className="empty">{L("Nessun run salvato per questi filtri. Completa un run o cambia periodo.", "No saved runs for these filters. Complete a run or change the period.")}</div> : null}
        {usage.daily.length > 0 ? <>
          <div className="row2"><DailyChart days={usage.daily} metric="tokens" title={L("Token per giorno", "Tokens per day")} /><DailyChart days={usage.daily} metric="runs" title={L("Run per giorno", "Runs per day")} /></div>
          <details className="card"><summary className="cursor-pointer text-sm font-semibold">{L("Dettaglio giornaliero", "Daily details")}</summary><div className="mt-3 overflow-x-auto"><table className="tbl"><thead><tr><th>{L("Giorno", "Day")}</th><th>Token</th><th>{L("Inferenza", "Inference")}</th><th>{L("Addestramento", "Training")}</th><th>{L("Durata", "Duration")}</th></tr></thead><tbody>{usage.daily.map((d) => <tr key={d.day}><td>{d.day}</td><td>{fmtInt(d.tokens, lang)}</td><td>{d.inference}</td><td>{d.training}</td><td>{fmtInt(d.seconds, lang)} s</td></tr>)}</tbody></table></div></details>
        </> : null}
        {usage.models.length > 0 ? <div className="card"><h3>{L("Utilizzo per modello", "Usage by model")}</h3><div className="mt-3 overflow-x-auto"><table className="tbl"><thead><tr><th>{L("Modello", "Model")}</th><th>Token</th><th>Run</th><th>{L("Durata", "Duration")}</th></tr></thead><tbody>{usage.models.map((m) => <tr key={m.model}><td>{m.model}</td><td>{fmtInt(m.tokens, lang)}</td><td>{m.inference + m.training}</td><td>{fmtInt(m.seconds, lang)} s</td></tr>)}</tbody></table></div></div> : null}
      </section>
    </div>
  );
}