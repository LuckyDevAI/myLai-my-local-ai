import { useState } from "react";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useI18n } from "@/lib/i18n";
import { isRemoteTrainer } from "@/lib/mylai/trainer-rules";
import { useApp } from "./store";

/**
 * What the last job left on the training service, and the button that erases it. The examples
 * stay there in clear text until then: the page says so instead of leaving it implied.
 */
export function ServiceData() {
  const app = useApp();
  const { L } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<[string, string] | null>(null);
  const [done, setDone] = useState<[string, string] | null>(null);
  const job = app.serviceJob;
  if (!job) return done ? <div className="infobox" role="status">{L(...done)}</div> : null;
  const remote = isRemoteTrainer(job.base);

  const erase = async (keepAdapter: boolean) => {
    setBusy(true);
    setError(null);
    const result = await app.deleteServiceData(keepAdapter);
    setBusy(false);
    if (!result.ok) return setError(result.text);
    setOpen(false);
    const text: [string, string] = result.gone
      ? ["Il servizio non aveva più i file di questo job: non c'è nulla da eliminare.", "The service no longer had the files of this job: there is nothing to delete."]
      : result.adapterKept
        ? ["Dati eliminati dal servizio: esempi, log, checkpoint e confronti. L'adattatore è stato conservato.", "Data deleted from the service: examples, logs, checkpoints and comparisons. The adapter was kept."]
        : keepAdapter
          ? ["Dati eliminati dal servizio. Il job non aveva lasciato un adattatore, quindi non ne è stato conservato nessuno.", "Data deleted from the service. The job had left no adapter, so none was kept."]
          : ["Eliminato tutto dal servizio: esempi, log, checkpoint, confronti e adattatore.", "Everything deleted from the service: examples, logs, checkpoints, comparisons and adapter."];
    setDone(text);
    toast.success(L(...text));
  };

  return (
    <section className="card" aria-labelledby="svc-data">
      <h3 id="svc-data"><Trash2 size={17} aria-hidden="true" />{L("Dati rimasti sul servizio di addestramento", "Data left on the training service")}</h3>
      <div className="sub">{job.base} · job {job.id}</div>
      {job.data === "all" ? (
        <p className="text-sm">
          {L("Gli esempi inviati per questo addestramento sono salvati in chiaro nella cartella del servizio, insieme a log, checkpoint, adattatore e alle domande e risposte dei confronti. Restano lì finché non li elimini.", "The examples sent for this training are saved in clear text in the service's folder, with logs, checkpoints, the adapter and the questions and answers of the comparisons. They stay there until you delete them.")}
          {remote ? " " + L("Il servizio è su un altro computer: chi lo amministra può leggerli.", "The service is on another computer: whoever runs it can read them.") : ""}
        </p>
      ) : (
        <p className="text-sm">{L("Esempi, log, checkpoint e confronti sono stati eliminati. Sul servizio resta solo l'adattatore addestrato (un nuovo confronto vi salverebbe di nuovo le sue domande e risposte).", "Examples, logs, checkpoints and comparisons were deleted. Only the trained adapter is left on the service (a new comparison would save its questions and answers there again).")}</p>
      )}
      {done && job.data === "adapter" ? <p className="mt-2 text-xs text-muted-foreground" role="status">{L(...done)}</p> : null}
      <div className="mt-3">
        <button type="button" className="btn ghost" disabled={app.training || app.guided.cmp.state === "running"} onClick={() => { setError(null); setOpen(true); }}>
          <Trash2 size={15} aria-hidden="true" />{job.data === "all" ? L("Elimina i dati dal servizio", "Delete the data from the service") : L("Elimina anche l'adattatore", "Delete the adapter too")}
        </button>
        {app.training || app.guided.cmp.state === "running" ? <span className="ms-3 text-xs text-muted-foreground">{L("Disponibile quando il servizio ha finito o è stato fermato.", "Available once the service has finished or was stopped.")}</span> : null}
      </div>

      <AlertDialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{L("Eliminare i dati di questo addestramento dal servizio?", "Delete the data of this training from the service?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {job.data === "all"
                ? L("Verranno cancellati dal servizio gli esempi, i log, i checkpoint e le domande e risposte dei confronti. Scegli se tenere l'adattatore addestrato: senza, il confronto prima e dopo non si può più fare. Tieni presente che un adattatore può riprodurre frasi degli esempi su cui è stato addestrato. Non si può annullare.", "The examples, the logs, the checkpoints and the questions and answers of the comparisons will be erased from the service. Choose whether to keep the trained adapter: without it the before/after comparison can no longer be made. Bear in mind that an adapter can reproduce sentences of the examples it was trained on. This cannot be undone.")
                : L("Verrà cancellato dal servizio anche l'adattatore addestrato, con gli eventuali confronti fatti dopo: il confronto prima e dopo non si potrà più fare. Non si può annullare.", "The trained adapter will be erased from the service too, with any comparison made since: the before/after comparison can no longer be made. This cannot be undone.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? <div className="warnbox" role="alert">{L(...error)}</div> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{L("Annulla", "Cancel")}</AlertDialogCancel>
            {job.data === "all" ? <button type="button" className="btn ghost" disabled={busy} onClick={() => void erase(true)}>{L("Elimina i dati, tieni l'adattatore", "Delete the data, keep the adapter")}</button> : null}
            <button type="button" className="btn stop" disabled={busy} onClick={() => void erase(false)}>{job.data === "all" ? L("Elimina tutto, anche l'adattatore", "Delete everything, the adapter too") : L("Elimina l'adattatore", "Delete the adapter")}</button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
