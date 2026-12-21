import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Play, Square } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { BACKENDS, ENGINE_BASE, QUANTS, SIM_MODELS, type BackendId, type QuantId } from "@/lib/mylai/catalog";
import { fmtGB, fmtInt, fmtTps } from "@/lib/mylai/format";
import { planFor } from "@/lib/mylai/sim-engine";
import { useApp } from "../store";
import { ExpertMap, Field, Range, Seg, Sel, Spark, TIER_COLORS, Tile } from "../ui";

export function InferenceView() {
  const app = useApp();
  const { L, lang } = useI18n();
  const { cfg, set, running, snap } = app;
  const [tab, setTab] = useState<"config" | "run">("config");
  const [adv, setAdv] = useState(false);
  const sim = cfg.mode === "sim";
  const plan = useMemo(() => planFor(cfg, app.simModel), [cfg, app.simModel]);
  const start = async () => {
    if (await app.startEngine()) setTab("run");
  };
  const status = running ? L("In esecuzione", "Running") : app.starting ? L("Avvio in corso…", "Starting…") : L("Fermo", "Stopped");
  const liveName = app.managed ? cfg.liveModel || L("Nessun modello scelto", "No model chosen") : cfg.liveModel || L("Primo modello del motore", "The engine's first model");

  return (
    <>
      <div className="head"><h1>{L("Inferenza", "Inference")}</h1><p>{L("Prima la VRAM, poi la RAM, poi il disco: dove sta il modello decide la velocità, mai il risultato.", "VRAM first, then RAM, then disk: where the model lives decides the speed, never the result.")}</p></div>
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "config"} className={tab === "config" ? "on" : ""} onClick={() => setTab("config")}>{L("Configura", "Configure")}</button>
        <button type="button" role="tab" aria-selected={tab === "run"} className={tab === "run" ? "on" : ""} onClick={() => setTab("run")}>{L("Run attuale", "Current run")}</button>
        <span className={"badge ms-auto" + (running ? " run" : "")}>{status}</span>
      </div>

      {tab === "config" ? (
        <div className="wrap">
          <div className="col">
            <div className="card">
              <h3>{L("Motore", "Engine")}</h3><div className="sub">{L("Motore reale sul tuo computer, oppure simulazione didattica", "Real engine on your computer, or a teaching simulation")}</div>
              <Seg label={L("Modalità", "Mode")} value={cfg.mode} disabled={running} onChange={(v) => set("mode", v)} options={[["live", L("Motore reale", "Real engine")], ["sim", L("Simulazione", "Simulation")]]} />
              {!sim ? (
                <div className="row2 mt-4">
                  <Field label={L("Indirizzo del motore (API compatibile OpenAI)", "Engine address (OpenAI-compatible API)")}>
                    <input className="inp" value={cfg.liveBase} disabled={running} onChange={(e) => set("liveBase", e.target.value)} aria-label={L("Indirizzo del motore", "Engine address")} />
                  </Field>
                  {app.managed ? (
                    <Field label={L("Modello scaricato", "Downloaded model")}>
                      {app.installed.length ? <Sel label={L("Modello scaricato", "Downloaded model")} value={cfg.liveModel} disabled={running} onChange={(v) => set("liveModel", v)} options={app.installed.map((m) => [m.id, m.id])} placeholder={L("Scegli un modello", "Choose a model")} />
                        : <Link to="/" search={{ view: "hub" }} className="btn ghost full">{L("Scarica un modello dall'Hub", "Download a model from the Hub")}</Link>}
                    </Field>
                  ) : (
                    <Field label={L("ID del modello", "Model id")} hint={L("facoltativo", "optional")}>
                      <input className="inp" value={cfg.liveModel} disabled={running} onChange={(e) => set("liveModel", e.target.value)} aria-label={L("ID del modello", "Model id")} />
                    </Field>
                  )}
                </div>
              ) : (
                <div className="row3 mt-4">
                  <Field label={L("Modello (stime)", "Model (estimates)")}><Sel label={L("Modello", "Model")} value={cfg.model} onChange={(v) => set("model", v)} options={SIM_MODELS.map((m) => [m.id, `${m.name} · ${m.params}`])} /></Field>
                  <Field label="Backend"><Sel label="Backend" value={cfg.backend} onChange={(v) => set("backend", v as BackendId)} options={Object.entries(BACKENDS)} /></Field>
                  <Field label={L("Quantizzazione", "Quantization")}><Sel label={L("Quantizzazione", "Quantization")} value={cfg.quant} onChange={(v) => set("quant", v as QuantId)} options={Object.entries(QUANTS).map(([k, q]) => [k, q.label])} /></Field>
                </div>
              )}
              {!sim && !app.bridge && cfg.liveBase.replace(/\/+$/, "") === ENGINE_BASE ? <p className="mt-3 text-xs text-muted-foreground">{L("Nell'anteprima myLai non avvia il motore: si collega a un motore già in funzione a questo indirizzo.", "In the preview myLai does not start the engine: it connects to one already running at this address.")}</p> : null}
            </div>

            <div className="card">
              <h3>{L("Memoria", "Memory")}</h3><div className="sub">{sim ? L("Budget usati dal simulatore", "Budgets used by the simulator") : L("Il motore reale sceglie da solo dove tenere il modello; qui imposti il contesto", "The real engine decides where the model lives; here you set the context")}</div>
              {sim ? (
                <div className="row2">
                  <Range label={L("Budget VRAM", "VRAM budget")} value={cfg.vram} min={4} max={48} unit=" GB" onChange={(v) => set("vram", v)} />
                  <Range label={L("Budget RAM", "RAM budget")} value={cfg.ram} min={8} max={128} step={4} unit=" GB" onChange={(v) => set("ram", v)} />
                </div>
              ) : null}
              {sim && app.hwSummary ? <p className="mt-2 text-xs text-muted-foreground">{L("Valori iniziali presi dall'hardware misurato su questo computer.", "Starting values taken from the hardware measured on this computer.")}</p> : null}
              <div className="row3 mt-4">
                <Field label={L("Contesto", "Context")}><Sel label={L("Contesto", "Context")} value={String(cfg.ctx)} onChange={(v) => set("ctx", Number(v))} options={[4096, 8192, 16384, 32768, 65536, 131072].map((c) => [String(c), c.toLocaleString(lang)])} /></Field>
                {sim ? <Range label={L("Conversazioni in memoria", "Conversations kept")} value={cfg.kvSlots} min={1} max={16} onChange={(v) => set("kvSlots", v)} /> : null}
                {sim ? <Range label={L("Aggiornamento mappa", "Map refresh")} value={cfg.governor} min={250} max={2000} step={50} unit=" ms" onChange={(v) => set("governor", v)} /> : null}
              </div>
              {sim ? (
                <div className="mt-3 flex flex-wrap gap-5">
                  <label className="chk"><input type="checkbox" checked={cfg.prefetch} onChange={(e) => set("prefetch", e.target.checked)} />{L("Lettura anticipata", "Read ahead")}</label>
                  <label className="chk"><input type="checkbox" checked={cfg.mirror} onChange={(e) => set("mirror", e.target.checked)} />{L("Copia su un secondo SSD", "Mirror on a second SSD")}</label>
                  <label className="chk"><input type="checkbox" checked={cfg.direct} onChange={(e) => set("direct", e.target.checked)} />{L("Lettura diretta dal disco", "Direct disk reads")}</label>
                </div>
              ) : null}
            </div>

            <div className="card">
              <h3 className="justify-between">{L("Parametri", "Parameters")}
                {sim ? <Seg label={L("Livello", "Level")} value={adv ? "adv" : "simple"} onChange={(v) => setAdv(v === "adv")} options={[["simple", L("Semplice", "Simple")], ["adv", L("Avanzata", "Advanced")]]} /> : null}</h3>
              <div className="sub">{L("Generazione del testo", "Text generation")}</div>
              <div className="row3">
                <Field label={L("Nome del run", "Run name")}><input className="inp" value={cfg.runName} onChange={(e) => set("runName", e.target.value)} aria-label={L("Nome del run", "Run name")} /></Field>
                <Range label={L("Temperatura", "Temperature")} value={cfg.temp} min={0} max={1.5} step={0.05} onChange={(v) => set("temp", v)} />
                <Range label={L("Token massimi", "Max tokens")} value={cfg.maxTok} min={64} max={4096} step={64} onChange={(v) => set("maxTok", v)} />
              </div>
              {sim && adv ? (
                <div className="row2 mt-4">
                  <Range label={L("Concentrazione degli expert", "Expert concentration")} value={cfg.skew} min={1.2} max={3.5} step={0.1} onChange={(v) => set("skew", v)} />
                  <Range label={L("Sovrapposizione calcolo e letture", "Compute and read overlap")} value={cfg.overlap} min={0.1} max={1} step={0.05} onChange={(v) => set("overlap", v)} />
                  <Range label="PCIe" value={cfg.pcie} min={8} max={64} unit=" GB/s" onChange={(v) => set("pcie", v)} />
                  <Range label="SSD" value={cfg.nvme} min={1} max={14} step={0.5} unit=" GB/s" onChange={(v) => set("nvme", v)} />
                </div>
              ) : null}
              {running ? <p className="mt-3 text-xs text-[var(--warn)]">{L("Le modifiche si applicano al prossimo avvio.", "Changes apply at the next start.")}</p> : null}
            </div>
          </div>

          <div className="preview"><div className="card">
            <div className="mb-2 flex items-center justify-between"><span className="text-xs text-muted-foreground">{L("Anteprima del run", "Run preview")}</span><span className={"badge" + (running ? " run" : sim ? " sim" : "")}>{running ? status : sim ? L("Simulazione", "Simulation") : L("Pronto", "Ready")}</span></div>
            <div className="text-xs text-muted-foreground">{sim ? L("Simulatore", "Simulator") : L("Motore colibri", "colibri engine")}</div>
            <h2 className="mb-3 mt-1 text-lg font-bold">{sim ? app.simModel.name : liveName}</h2>
            {(sim
              ? [[L("Backend", "Backend"), cfg.backend.toUpperCase()], [L("Quantizzazione", "Quantization"), QUANTS[cfg.quant].label], [L("Pesi totali (stima)", "Total weights (estimate)"), fmtGB(plan.total) + " GB"], [L("Velocità stimata", "Estimated speed"), "~" + fmtTps(plan.tps) + " token/s"], ["VRAM / RAM / SSD", `${fmtInt(plan.hot, lang)} / ${fmtInt(plan.warm, lang)} / ${fmtInt(plan.cold, lang)}`], [L("Contesto", "Context"), cfg.ctx.toLocaleString(lang)]]
              : [[L("Indirizzo", "Address"), cfg.liveBase], [L("Contesto", "Context"), cfg.ctx.toLocaleString(lang)], [L("Temperatura", "Temperature"), String(cfg.temp)], [L("Token massimi", "Max tokens"), String(cfg.maxTok)]]
            ).map(([k, v]) => <div className="pv" key={k}><span>{k}</span><b>{v}</b></div>)}
            {sim && !plan.fits ? <div className="warnbox my-3">{L("La parte densa non entra tutta in VRAM: una parte va in RAM. Più lenta, ma corretta.", "The dense part does not fit entirely in VRAM: some goes to RAM. Slower, but correct.")}</div> : null}
            <div className="mt-4">
              {!running
                ? <button type="button" className="btn full" disabled={app.starting} onClick={() => void start()}><Play size={16} aria-hidden="true" />{app.starting ? L("Avvio in corso…", "Starting…") : sim ? L("Avvia la simulazione", "Start the simulation") : L("Avvia il motore", "Start the engine")}</button>
                : <button type="button" className="btn stop full" onClick={() => void app.stopEngine()}><Square size={15} aria-hidden="true" />{L("Ferma", "Stop")}</button>}
            </div>
          </div></div>
        </div>
      ) : null}

      {tab === "run" ? (
        <div className="col">
          {!running ? <div className="empty">{L("Nessun run attivo. Torna su Configura e avvia.", "No active run. Go back to Configure and start.")}</div> : null}
          {running && sim && snap && app.engRef.current ? (
            <>
              <div className="warnbox">{L("Simulazione didattica: i numeri sono stime, nessun modello è in esecuzione.", "Teaching simulation: the numbers are estimates, no model is running.")}</div>
              <div className="tiles">
                <Tile l="token/s" v={fmtTps(snap.tps)} s={L("media ", "average ") + fmtTps(snap.tokens / Math.max(1, snap.uptime))} />
                <Tile l="VRAM" v={fmtGB(snap.vramUsed) + " GB"} s={"budget " + cfg.vram + " GB"} />
                <Tile l="RAM" v={fmtGB(snap.ramUsed) + " GB"} s={"budget " + cfg.ram + " GB"} />
                <Tile l="SSD" v={fmtInt(snap.nvmeMBps, lang) + " MB/s"} s={"PCIe " + fmtInt(snap.pcieMBps, lang) + " MB/s"} />
                <Tile l={L("Colpi in VRAM", "VRAM hits")} v={(snap.gpuPct * 100).toFixed(0) + "%"} s={L("letture da SSD ", "SSD reads ") + (snap.coldPct * 100).toFixed(0) + "%"} />
                <Tile l="Token" v={fmtInt(snap.tokens, lang)} s={snap.uptime.toFixed(0) + " s"} />
              </div>
              <Spark data={app.hist} />
              <div className="card">
                <h3>{L("Mappa degli expert", "Expert map")} · {app.simModel.name}</h3><div className="sub">{L("Una cella per ogni expert di ogni livello; rosso = letto ora dal disco.", "One cell per expert per layer; red = just read from disk.")}</div>
                {app.engRef.current.N ? <ExpertMap eng={app.engRef.current} snap={snap} governor={cfg.governor} /> : <div className="empty">{L("Modello denso: non ha expert da distribuire.", "Dense model: it has no experts to place.")}</div>}
                <div className="legend">
                  <span><i style={{ background: TIER_COLORS.hot }} />VRAM ({fmtInt(snap.hot, lang)})</span>
                  <span><i style={{ background: TIER_COLORS.warm }} />RAM ({fmtInt(snap.warm, lang)})</span>
                  <span><i style={{ background: "var(--cold)", border: "1px solid var(--line)" }} />SSD ({fmtInt(snap.cold, lang)})</span>
                  <span><i style={{ background: TIER_COLORS.fault }} />{L("letto ora dal disco", "just read from disk")}</span>
                </div>
              </div>
            </>
          ) : null}
          {running && !sim ? (
            <>
              <div className="tiles">
                <Tile l={L("token/s (ultima risposta)", "token/s (last answer)")} v={app.liveStats.tps ? fmtTps(app.liveStats.tps) : "—"} s={L("misurati dalla risposta", "measured from the answer")} />
                <Tile l={L("Primo token", "First token")} v={app.liveStats.ttft ? Math.round(app.liveStats.ttft) + " ms" : "—"} />
                <Tile l={L("Token della sessione", "Session tokens")} v={fmtInt(app.liveStats.tokens, lang)} />
                <Tile l={L("Modello", "Model")} v={<span className="text-base">{app.apiModel}</span>} s={cfg.liveBase} />
              </div>
              <div className="card"><h3>Chat</h3><div className="sub">{L("Il motore è pronto: le risposte sono generate su questo computer.", "The engine is ready: answers are generated on this computer.")}</div>
                <Link to="/" search={{ view: "chat" }} className="btn">{L("Apri la chat", "Open the chat")}</Link></div>
            </>
          ) : null}
          <div className="card"><h3>{L("Ultimi eventi", "Latest events")}</h3>
            <div className="console mt-3">{app.logs.slice(0, 10).map((l) => <div key={l.id} className={l.level}>[{new Date(l.at).toLocaleTimeString(lang)}] {l.text}</div>)}{!app.logs.length ? <div>{L("Nessun evento.", "No events.")}</div> : null}</div></div>
        </div>
      ) : null}
    </>
  );
}
