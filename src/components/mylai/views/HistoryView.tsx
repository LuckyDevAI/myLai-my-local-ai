import { useI18n } from "@/lib/i18n";
import { fmtInt, fmtTps } from "@/lib/mylai/format";
import { useApp, type RunRecord } from "../store";

export function RunsTable({ runs }: { runs: RunRecord[] }) {
  const { L, lang } = useI18n();
  if (!runs.length) return <div className="empty">{L("Nessun run completato.", "No finished runs.")}</div>;
  return (
    <div className="overflow-x-auto">
      <table className="tbl">
        <thead><tr><th>{L("Tipo", "Type")}</th><th>{L("Data", "Date")}</th><th>{L("Modello", "Model")}</th><th>{L("Metodo", "Method")}</th><th>{L("Durata", "Duration")}</th><th>Token</th><th>token/s</th><th>Loss</th></tr></thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td><span className="badge">{r.type === "train" ? L("Addestra", "Train") : L("Inferenza", "Inference")}</span>{r.simulated ? <span className="badge sim ms-1">{L("Simulazione", "Simulation")}</span> : null}{r.stopped ? <span className="badge ms-1">{L("Fermato", "Stopped")}</span> : null}</td>
              <td>{new Date(r.date).toLocaleString(lang)}</td><td>{r.model}</td><td>{r.method}</td><td>{r.dur.toFixed(0)} s</td><td>{fmtInt(r.tokens, lang)}</td>
              <td>{r.tps != null ? fmtTps(r.tps) : "—"}</td><td>{r.loss != null ? r.loss.toFixed(3) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function HistoryView() {
  const app = useApp();
  const { L } = useI18n();
  return (
    <>
      <div className="head flex items-start justify-between gap-3">
        <div><h1>{L("Cronologia", "History")}</h1><p>{L("Run di inferenza e di addestramento, salvati solo su questo computer.", "Inference and training runs, saved only on this computer.")}</p></div>
        {app.runs.length ? <button type="button" className="btn ghost" onClick={() => app.setRuns([])}>{L("Svuota", "Clear")}</button> : null}
      </div>
      <div className="card mt-5"><RunsTable runs={app.runs} /></div>
    </>
  );
}

export function LogsView() {
  const app = useApp();
  const { L, lang } = useI18n();
  return (
    <>
      <div className="head flex items-start justify-between gap-3">
        <div><h1>Log</h1><p>{L("Eventi del motore, dell'addestramento e della sessione.", "Events from the engine, training and this session.")}</p></div>
        {app.logs.length ? <button type="button" className="btn ghost" onClick={() => app.setLogs([])}>{L("Svuota", "Clear")}</button> : null}
      </div>
      <div className="card mt-5">
        <div className="console" style={{ maxHeight: "60vh" }}>
          {!app.logs.length ? <div>{L("Nessun evento.", "No events.")}</div> : null}
          {app.logs.map((l) => <div key={l.id} className={l.level}>[{new Date(l.at).toLocaleTimeString(lang)}] {l.text}</div>)}
        </div>
      </div>
    </>
  );
}
