import { useState } from "react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { APP_REPO, APP_VERSION } from "@/lib/mylai/app-config";
import { errorCode } from "@/lib/mylai/desktop";
import { useApp } from "../store";
import { Seg } from "../ui";

export function SettingsView() {
  const app = useApp();
  const { L } = useI18n();
  const b = app.bridge;
  const [engineUpdate, setEngineUpdate] = useState<{ latest: string; available: boolean } | null>(null);
  const [busy, setBusy] = useState("");
  const u = app.updates;
  const repo = app.appInfo?.appRepo ?? APP_REPO;
  const releases = `https://github.com/${repo.owner}/${repo.repo}/releases`;
  const guard = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (error) {
      toast.error(L("Operazione non riuscita. Controlla la connessione e riprova.", "The operation failed. Check your connection and try again."));
      app.pushLog("err", errorCode(error));
    }
    setBusy("");
  };
  const updateText = () => {
    if (!u) return "";
    switch (u.status) {
      case "checking": return L("Controllo in corso…", "Checking…");
      case "current": return L("myLai è aggiornata.", "myLai is up to date.");
      case "available": return L(`È disponibile la versione ${u.latest}.`, `Version ${u.latest} is available.`);
      case "downloading": return L("Download dell'aggiornamento in corso…", "Downloading the update…") + (u.total ? ` ${Math.round(((u.done ?? 0) / u.total) * 100)}%` : "");
      case "ready": return L(`La versione ${u.latest} è pronta: verrà installata al riavvio.`, `Version ${u.latest} is ready: it will be installed at restart.`);
      case "error": return L("Controllo non riuscito. Riprova più tardi.", "The check failed. Try again later.");
      default: return L("Non ancora controllato.", "Not checked yet.");
    }
  };

  return (
    <>
      <div className="head"><h1>{L("Impostazioni", "Settings")}</h1><p>{L("Aggiornamenti, motore, Python e cartella dei modelli.", "Updates, engine, Python and the models folder.")}</p></div>
      <div className="col mt-5">
        {!b ? <div className="infobox">{L("Queste impostazioni agiscono nell'app desktop di myLai. Nell'anteprima sono mostrate per riferimento.", "These settings act in the myLai desktop app. In the preview they are shown for reference.")}</div> : null}

        <section className="card" aria-labelledby="set-app">
          <h3 id="set-app">{L("Aggiornamenti di myLai", "myLai updates")}</h3>
          <div className="sub">{L("Versione installata", "Installed version")}: v{app.appInfo?.version ?? APP_VERSION}. {L("Gli aggiornamenti arrivano solo dalla pagina delle release del progetto.", "Updates come only from the project's release page.")}</div>
          <Seg label={L("Modalità di aggiornamento", "Update mode")} value={app.dsettings?.updateMode ?? "manual"} disabled={!b}
            onChange={(mode) => void b?.settings.set({ updateMode: mode }).then((s) => app.setDsettings((d) => (d ? { ...d, updateMode: s.updateMode } : d)))}
            options={[["auto", L("Automatici", "Automatic")], ["manual", L("Li scarico io", "I download them")]]} />
          <p className="mt-3 text-sm">{b ? updateText() : ""}</p>
          {u && !u.selfUpdate && b ? <p className="mt-1 text-xs text-muted-foreground">{L("Su questo sistema l'aggiornamento si scarica dalla pagina delle release (le versioni non sono ancora firmate).", "On this system the update is downloaded from the release page (builds are not signed yet).")}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn ghost" disabled={!b || busy === "app"} onClick={() => void guard("app", async () => { app.setUpdates(await b!.updates.check()); })}>{L("Controlla ora", "Check now")}</button>
            {u?.status === "available" ? <button type="button" className="btn" onClick={() => void b?.updates.download()}>{u.selfUpdate ? L("Scarica l'aggiornamento", "Download the update") : L("Apri la pagina di download", "Open the download page")}</button> : null}
            {u?.status === "ready" ? <button type="button" className="btn" onClick={() => void b?.updates.install()}>{L("Riavvia e installa", "Restart and install")}</button> : null}
            <button type="button" className="btn ghost" onClick={() => (b ? void b.app.openExternal(releases) : window.open(releases, "_blank", "noopener"))}>{L("Tutte le versioni", "All versions")}</button>
          </div>
        </section>

        <section className="card" aria-labelledby="set-engine">
          <h3 id="set-engine">{L("Motore colibri", "colibri engine")}</h3>
          <div className="sub">{L("Si aggiorna separatamente da myLai. Ogni file scaricato viene verificato con il suo SHA-256.", "It is updated separately from myLai. Every downloaded file is verified against its SHA-256.")}</div>
          <div className="pv"><span>{L("Versione installata", "Installed version")}</span><b>{app.engine?.installed ? app.engine.version : L("Non installato", "Not installed")}</b></div>
          <div className="pv"><span>{L("Versione fornita con myLai", "Version shipped with myLai")}</span><b>{app.engine?.pinnedVersion ?? "2.4.0"}</b></div>
          {app.engine?.installed ? <div className="pv"><span>{L("Supporto NVIDIA (CUDA)", "NVIDIA support (CUDA)")}</span><b>{app.engine.cuda ? L("Installato", "Installed") : L("Non installato", "Not installed")}</b></div> : null}
          {engineUpdate ? <p className="mt-3 text-sm">{engineUpdate.available ? L(`È disponibile colibri ${engineUpdate.latest}.`, `colibri ${engineUpdate.latest} is available.`) : L("Il motore è aggiornato.", "The engine is up to date.")}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn ghost" disabled={!b || busy === "engine"} onClick={() => void guard("engine", async () => { setEngineUpdate(await b!.engine.checkUpdate()); })}>{L("Controlla aggiornamenti del motore", "Check engine updates")}</button>
            {engineUpdate?.available ? <button type="button" className="btn" disabled={busy === "engine-up" || app.running} onClick={() => void guard("engine-up", async () => { app.setEngine(await b!.engine.update()); setEngineUpdate(null); toast.success(L("Motore aggiornato.", "Engine updated.")); })}>{L("Aggiorna il motore", "Update the engine")}</button> : null}
            {b?.platform === "win32" && app.hw?.backend === "cuda" && app.engine?.installed && !app.engine.cuda ? <button type="button" className="btn ghost" disabled={busy === "cuda" || app.running} onClick={() => void guard("cuda", async () => { app.setEngine(await b.engine.install({ cuda: true })); })}>{L("Aggiungi il supporto NVIDIA (circa 90 MB)", "Add NVIDIA support (about 90 MB)")}</button> : null}
          </div>
        </section>

        <section className="card" aria-labelledby="set-py">
          <h3 id="set-py">Python</h3>
          <div className="sub">{L("Serve al motore per avviarsi e misurare l'hardware.", "The engine needs it to start and to measure the hardware.")}</div>
          <div className="pv"><span>{L("Stato", "Status")}</span><b>{app.python ? `Python ${app.python.version} · ${app.python.source === "mylai" ? L("copia privata di myLai", "myLai's private copy") : L("del sistema", "from the system")}` : b ? L("Non trovato", "Not found") : "—"}</b></div>
          {b && !app.python ? <button type="button" className="btn mt-3" onClick={() => void app.installPython()}>{L("Aggiungi Python per myLai", "Add Python for myLai")}</button> : null}
        </section>

        <section className="card" aria-labelledby="set-models">
          <h3 id="set-models">{L("Cartella dei modelli", "Models folder")}</h3>
          <div className="sub">{L("Dove vengono salvati i modelli scaricati. Scegli un disco veloce con molto spazio.", "Where downloaded models are saved. Choose a fast disk with plenty of space.")}</div>
          <div className="pv"><span>{L("Percorso", "Path")}</span><b>{app.dsettings?.modelsDir ?? "—"}</b></div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn ghost" disabled={!b || app.running} onClick={() => void b?.settings.chooseModelsDir().then((dir) => { if (dir) { app.setDsettings((d) => (d ? { ...d, modelsDir: dir } : d)); void app.runSetup().then(() => app.measure()); } })}>{L("Cambia cartella", "Change folder")}</button>
            <button type="button" className="btn ghost" disabled={!b || app.measuring || app.setup.phase !== "ready"} onClick={() => void app.measure().catch(() => undefined)}>{app.measuring ? L("Misuro…", "Measuring…") : L("Rimisura l'hardware", "Measure the hardware again")}</button>
          </div>
        </section>
      </div>
    </>
  );
}
