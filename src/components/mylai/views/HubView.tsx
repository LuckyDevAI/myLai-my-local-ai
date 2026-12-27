import { useNavigate, useSearch } from "@tanstack/react-router";
import { Code2, Cpu, HardDrive, Image, MemoryStick, MessageSquare, Mic, MonitorCog, RefreshCw } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { ENGINE_BASE } from "@/lib/mylai/catalog";
import staticCatalog from "@/lib/mylai/colibri-catalog.json";
import { fmtGB } from "@/lib/mylai/format";
import type { CatalogModel } from "@/lib/mylai/hardware";
import { categoryModels, MODEL_CATEGORIES } from "@/lib/mylai/model-categories";
import { modelReason, rankModels } from "@/lib/mylai/model-ranking";
import { useApp } from "../store";

const PYTHON_URL = "https://www.python.org/downloads/";

/** First start in the desktop app: Python, the engine files, the hardware measurement. */
export function SetupPanel() {
  const app = useApp();
  const { L } = useI18n();
  const { setup } = app;
  if (setup.phase === "ready") return null;
  if (setup.phase === "browser")
    return <div className="infobox">{L("Questa è l'anteprima dell'interfaccia. Il rilevamento dell'hardware, il motore e i download funzionano nell'app desktop di myLai.", "This is a preview of the interface. Hardware detection, the engine and downloads work in the myLai desktop app.")}</div>;
  const pct = setup.total ? Math.round((setup.done / setup.total) * 100) : null;
  const working: Partial<Record<typeof setup.phase, string>> = {
    checking: L("Controllo di Python e del motore…", "Checking Python and the engine…"),
    python: L("Aggiungo Python per myLai…", "Adding Python for myLai…"),
    engine: L("Scarico e verifico il motore colibri v2.4.0…", "Downloading and verifying the colibri v2.4.0 engine…"),
    hardware: L("Misuro l'hardware di questo computer…", "Measuring this computer's hardware…"),
  };
  return (
    <div className="card" role="status">
      <h3>{L("Preparazione di myLai", "Setting up myLai")}</h3>
      {working[setup.phase] ? (
        <>
          <p className="sub">{working[setup.phase]} {pct !== null ? `${pct}%` : ""}</p>
          <div className="progress"><div style={{ width: `${pct ?? 15}%` }} /></div>
        </>
      ) : null}
      {setup.phase === "need-python" ? (
        <>
          <p className="sub">{L("Python non è stato trovato su questo computer. Il motore ne ha bisogno per avviarsi e per misurare l'hardware. myLai può aggiungerne una copia privata, senza permessi di amministratore e senza toccare il sistema (circa 25-60 MB).", "Python was not found on this computer. The engine needs it to start and to measure the hardware. myLai can add a private copy, without administrator rights and without touching the system (about 25-60 MB).")}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => void app.installPython()}>{L("Aggiungi Python per myLai", "Add Python for myLai")}</button>
            <button type="button" className="btn ghost" onClick={() => void app.runSetup()}>{L("L'ho già installato: ricontrolla", "I installed it: check again")}</button>
            <button type="button" className="btn ghost" onClick={() => void app.bridge?.app.openExternal(PYTHON_URL)}>{L("Scarica dal sito ufficiale", "Download from the official site")}</button>
          </div>
        </>
      ) : null}
      {setup.phase === "unsupported" ? <p className="warnbox">{L("Per questo sistema non esiste ancora una versione pronta del motore colibri (per esempio i Mac con processore Intel).", "There is no prebuilt colibri engine for this system yet (for example Intel Macs).")}</p> : null}
      {setup.phase === "error" ? (
        <>
          <p className="warnbox mb-3">{L("La preparazione non è riuscita. Controlla la connessione a Internet e riprova.", "Setup did not finish. Check your Internet connection and try again.")} <span className="opacity-70">({setup.error})</span></p>
          <button type="button" className="btn" onClick={() => void app.runSetup()}>{L("Riprova", "Try again")}</button>
        </>
      ) : null}
    </div>
  );
}

export function HardwareStrip() {
  const app = useApp();
  const { L, lang } = useI18n();
  const hw = app.hwSummary;
  if (!hw) return null;
  const disk = hw.diskKind === "nvme" ? "NVMe" : hw.diskKind === "ssd" ? "SSD" : hw.diskKind === "hdd" ? "HDD" : L("tipo non rilevato", "kind not detected");
  return (
    <div className="card">
      <div className="hw">
        <span className="flex items-center gap-2"><Cpu size={16} aria-hidden="true" /><b>{hw.cpu}</b> <small>{hw.threads} thread</small></span>
        <span className="flex items-center gap-2"><MemoryStick size={16} aria-hidden="true" />RAM <b>{fmtGB(hw.ramGB)} GB</b> <small>{L("libera", "free")} {fmtGB(hw.ramFreeGB)} GB{hw.ramBandwidth ? ` · ${hw.ramBandwidth.toFixed(1)} GB/s` : ""}</small></span>
        <span className="flex items-center gap-2"><MonitorCog size={16} aria-hidden="true" />{hw.gpu ? <><b>{hw.gpu}</b> <small>{hw.gpuIntegrated ? L("integrata", "integrated") : `${fmtGB(hw.vramGB)} GB VRAM`}</small></> : <b>{L("Nessuna scheda grafica dedicata", "No dedicated graphics card")}</b>}</span>
        <span className="flex items-center gap-2"><HardDrive size={16} aria-hidden="true" />{L("Disco", "Disk")} <b>{fmtGB(hw.diskFreeGB)} GB</b> <small>{L("liberi", "free")} · {disk}</small></span>
        <button type="button" className="btn ghost ms-auto" disabled={app.measuring} onClick={() => void app.measure().catch(() => undefined)}>
          <RefreshCw size={15} aria-hidden="true" className={app.measuring ? "animate-spin" : ""} />{app.measuring ? L("Misuro…", "Measuring…") : L("Rimisura", "Measure again")}
        </button>
      </div>
      {app.hw ? <p className="mt-2 text-xs text-muted-foreground">{L("Misurato il", "Measured on")} {new Date(app.hw.measuredAt).toLocaleString(lang)} · {L("motore", "engine")} colibri {app.hw.engine_version ?? ""}</p> : null}
    </div>
  );
}

export function HubView() {
  const app = useApp();
  const { L } = useI18n();
  const navigate = useNavigate({ from: "/" });
  const search = useSearch({ from: "/" });
  const category = MODEL_CATEGORIES.find((value) => value === search.modelCategory) ?? "chat";
  const showAll = search.showAllModels === true;
  const measured = Boolean(app.hw);
  const models: CatalogModel[] = app.hw ? app.hw.models : (staticCatalog as CatalogModel[]);
  const all = categoryModels(models, category, false, true);
  const list = rankModels(categoryModels(models, category, measured, showAll), measured);
  const hidden = all.length - list.length;
  const categories = [
    { id: "chat", label: "Chat", icon: MessageSquare },
    { id: "image", label: L("Immagini", "Images"), icon: Image },
    { id: "audio", label: "Audio", icon: Mic },
    { id: "code", label: "Code", icon: Code2 },
  ] as const;

  const tierText = (m: CatalogModel) => {
    switch (m.estimate?.tier) {
      case "gpu": return L("Tutto sulla scheda grafica", "Entirely on the graphics card");
      case "hybrid": return L("Scheda grafica più RAM", "Graphics card plus RAM");
      case "ram": return L("Tutto in RAM", "Entirely in RAM");
      case "ssd": return L("In parte letto dal disco", "Partly read from the disk");
      default: return "";
    }
  };
  const whyNot = (m: CatalogModel) => {
    if (m.status === "needs-ram") return L(`Serve più RAM: almeno ${m.ram_min_gb} GB`, `Needs more RAM: at least ${m.ram_min_gb} GB`);
    if (m.status === "needs-disk") return L(`Spazio su disco insufficiente per ${fmtGB(m.download_gb)} GB`, `Not enough disk space for ${fmtGB(m.download_gb)} GB`);
    if (m.status === "unsupported") return L("Non disponibile per questo sistema", "Not available for this system");
    return "";
  };
  const use = (id: string) => {
    app.setCfg((c) => ({ ...c, mode: "live", liveBase: ENGINE_BASE, liveModel: id }));
    void navigate({ to: "/", search: { view: "inference" } });
  };

  return (
    <>
      <div className="head"><h1>{L("Hub dei modelli", "Model hub")}</h1><p>{measured ? L("Solo i modelli adatti a questo computer, con velocità stimata e spazio su disco.", "Only the models that suit this computer, with estimated speed and disk space.") : L("Il modello giusto per ogni macchina.", "The right model for each machine.")}</p></div>
      <div className="col mt-5">
        <SetupPanel />
        <HardwareStrip />
        {!measured ? <p className="text-xs text-muted-foreground">{L("Catalogo di colibri v2.4.0, non ancora verificato su questa macchina.", "colibri v2.4.0 catalog, not yet checked against this machine.")}</p> : null}
        {measured ? <p className="text-xs text-muted-foreground">{L("Ordine locale: prima i modelli adatti con margine, poi quelli con poco margine. A parità, precedono i consigliati da colibri e i più veloci secondo la stima. Nessun dato hardware viene inviato online.", "Local order: suitable models with headroom first, then tight fits. Ties favour colibri recommendations and higher estimated speed. No hardware data is sent online.")}</p> : null}
        <div className="tabs" role="tablist" aria-label={L("Categorie dei modelli", "Model categories")}>
          {categories.map(({ id, label, icon: Icon }, index) => (
            <button key={id} id={`model-tab-${id}`} type="button" role="tab" aria-selected={category === id} aria-controls="model-category-panel" tabIndex={category === id ? 0 : -1} className={category === id ? "on" : ""}
              onClick={() => void navigate({ search: (prev) => ({ ...prev, modelCategory: id }) })}
              onKeyDown={(event) => {
                const next = event.key === "ArrowRight" ? (index + 1) % categories.length : event.key === "ArrowLeft" ? (index + categories.length - 1) % categories.length : event.key === "Home" ? 0 : event.key === "End" ? categories.length - 1 : null;
                if (next === null) return;
                event.preventDefault();
                const target = categories[next];
                if (target) { event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#model-tab-${target.id}`)?.focus(); void navigate({ search: (prev) => ({ ...prev, modelCategory: target.id }) }); }
              }}>
              <span className="flex items-center gap-2"><Icon size={16} aria-hidden="true" />{label}<span className="badge">{categoryModels(models, id, measured, false).length}</span></span>
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{measured ? L("I numeri indicano i modelli adatti a questo computer.", "Counts show models suitable for this computer.") : L("I numeri indicano i modelli nel catalogo, non la compatibilità con questo computer.", "Counts show catalogue models, not compatibility with this computer.")}</p>
        <section id="model-category-panel" role="tabpanel" aria-labelledby={`model-tab-${category}`}>
        {category === "image" ? <p className="infobox mb-4">{L("Modelli testo → immagine, non per la Chat. La generazione di immagini non è ancora collegata in myLai. Licenza Qwen Research: solo uso non commerciale.", "Text-to-image models, not for Chat. Image generation is not yet connected in myLai. Qwen Research License: non-commercial use only.")}</p> : null}
        {category === "audio" && !all.length ? <div className="empty"><h3>{L("Nessun modello audio nel catalogo", "No audio models in the catalogue")}</h3><p>{L("colibri v2.4.0 non include modelli audio. La dettatura locale con faster-whisper è disponibile dal microfono nella Chat dell’app desktop; non genera audio.", "colibri v2.4.0 includes no audio models. Local faster-whisper dictation is available from the microphone in Chat in the desktop app; it does not generate audio.")}</p></div> : null}
        <div className="hub">
          {list.map((m) => {
            const isInstalled = app.installed.some((i) => i.id === m.id);
            const dl = app.modelDl?.id === m.id ? app.modelDl : null;
            const pct = dl && dl.total ? Math.round((dl.done / dl.total) * 100) : null;
            return (
              <article className="card" key={m.id}>
                <h3 className="justify-between"><span>{m.name}</span>
                  {m.recommended ? <span className="badge run">{L("Consigliato", "Recommended")}</span> : m.status === "tight" ? <span className="badge sim">{L("Poco margine", "Tight fit")}</span> : null}</h3>
                {m.kind === "text" && m.estimate ? <div className="mt-2 text-xl font-extrabold">~{m.estimate.tok_s} token/s <small className="text-xs font-normal text-muted-foreground">{L("stima", "estimate")} · {m.estimate.backend.toUpperCase()}</small></div> : null}
                <div className="spec">
                  {m.estimate ? <>{tierText(m)}<br /></> : null}
                  {L("Download", "Download")} {fmtGB(m.download_gb)} GB · RAM {L("minima", "minimum")} {m.ram_min_gb} GB, {L("ideale", "ideal")} {m.ram_good_gb} GB
                  {measured && !m.fits ? <><br /><span className="text-[var(--warn)]">{whyNot(m)}</span></> : null}
                </div>
                <p className="note text-muted-foreground" lang="en">{m.summary}</p>
                <p className="note">{L(...modelReason(m, app.hwSummary))}</p>
                {m.license_note ? <p className="warnbox mb-3" lang="en">{m.license_note}</p> : null}
                {dl ? (
                  <div className="space-y-2">
                    <div className="progress"><div style={{ width: `${pct ?? 5}%` }} /></div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground"><span>{pct !== null ? `${pct}% · ${fmtGB(dl.done / 1e9)} / ${fmtGB(dl.total / 1e9)} GB` : L("Preparazione…", "Preparing…")}</span>
                      <button type="button" className="linkbtn" onClick={app.cancelDownload}>{L("Ferma il download", "Stop download")}</button></div>
                  </div>
                ) : isInstalled ? (
                  <button type="button" className="btn full" disabled={m.kind !== "text"} onClick={() => use(m.id)}>{m.kind === "text" ? L("Usa questo modello", "Use this model") : L("Generazione non collegata", "Generation not connected")}</button>
                ) : (
                  <button type="button" className="btn ghost full" disabled={!app.bridge || app.setup.phase !== "ready" || Boolean(app.modelDl) || (measured && !m.fits)} onClick={() => void app.downloadModel(m.id)}>
                    {L("Scarica", "Download")} ({fmtGB(m.download_gb)} GB)
                  </button>
                )}
              </article>
            );
          })}
        </div>
        {measured && all.length > 0 && !list.length ? <div className="empty">{L("Nessun modello di questa categoria è adatto a questo computer. Controlla RAM e spazio su disco, poi premi Rimisura.", "No model in this category suits this computer. Check RAM and disk space, then press Measure again.")}</div> : null}
        {measured && (hidden > 0 || showAll) ? (
          <button type="button" className="btn ghost self-start" onClick={() => void navigate({ search: (prev) => ({ ...prev, showAllModels: !showAll }) })}>
            {showAll ? L("Mostra solo i modelli adatti", "Show only suitable models") : L(`Mostra anche i ${hidden} modelli non adatti`, `Also show the ${hidden} models that do not fit`)}
          </button>
        ) : null}
        </section>
      </div>
    </>
  );
}
