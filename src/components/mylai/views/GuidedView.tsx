import { useRef, useState } from "react";
import { Download, FileUp, GitCompareArrows, Play, Plus, Sparkles, Square, Trash2, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { TRAIN_MODELS } from "@/lib/mylai/catalog";
import { downloadText, fmtInt } from "@/lib/mylai/format";
import { GUIDED_LIMITS, compareBlockText, examplesToJsonl, isUsable, trainingSamples, type Example } from "@/lib/mylai/guided";
import { canSendKey, canSendToken, isRemoteTrainer } from "@/lib/mylai/trainer-rules";
import { ServiceData } from "../ServiceData";
import { useApp } from "../store";
import { Seg, Sel } from "../ui";

type Step = 1 | 2 | 3 | 4;
const PAGE = 20;

export function GuidedView({ onConfigure }: { onConfigure: () => void }) {
  const app = useApp();
  const { L, lang } = useI18n();
  const g = app.guided;
  const { tc, tm, training, tSnap } = app;
  const [step, setStep] = useState<Step>(1);
  const [drag, setDrag] = useState(false);
  const [count, setCount] = useState("10");
  const [shown, setShown] = useState(PAGE);
  const fileRef = useRef<HTMLInputElement>(null);
  const sim = tc.mode === "sim";
  const engine = app.running && app.cfg.mode === "live" && app.apiModel ? app.apiModel : "";
  const usable = g.examples.filter(isUsable);
  const forTraining = trainingSamples(g.examples).length;
  const heldOut = usable.filter((e) => e.holdout).length;
  const byModel = g.examples.filter((e) => e.origin === "model").length;
  const secretBlocked = !sim && ((app.keySet && !canSendKey(tc.trainBase)) || (app.tokenSet && !canSendToken(tc.trainBase)));
  // Question-and-answer training and the comparison need a model that writes text.
  const writers = TRAIN_MODELS.filter((m) => m.task === "CAUSAL_LM");
  const notWriter = tm.task !== "CAUSAL_LM";
  const guidedTraining = training && app.guided.run !== null && g.block === "running";
  const steps: [Step, string, string][] = [
    [1, L("Documenti", "Documents"), g.docs.length ? L(`${g.docs.length} scelti`, `${g.docs.length} chosen`) : L("Scegli i file", "Choose the files")],
    [2, L("Esempi", "Examples"), usable.length ? L(`${usable.length} da controllare`, `${usable.length} to check`) : L("Crea e controlla", "Create and check")],
    [3, L("Addestra", "Train"), sim ? L("Simulazione", "Simulation") : L("Servizio reale", "Real service")],
    [4, L("Prima e dopo", "Before and after"), g.cmp.state === "done" ? L("Confronto pronto", "Comparison ready") : L("Confronto vero", "Real comparison")],
  ];
  const originText = (e: Example) => (e.origin === "model" ? L("Scritto dal modello locale", "Written by the local model") : e.origin === "manual" ? L("Scritto da te", "Written by you") : L("Copiato dal documento", "Copied from the document"));

  return (
    <div className="col">
      <div className="infobox">
        {L("L'addestramento insegna al modello uno stile e un formato di risposta (tono, struttura, lessico). Non è un modo affidabile per fargli ricordare i fatti dei tuoi documenti: per citare dati e fatti precisi è più sicuro allegare i documenti nella Chat.", "Training teaches the model a style and an answer format (tone, structure, vocabulary). It is not a reliable way to make it remember the facts in your documents: to quote precise data and facts it is safer to attach the documents in Chat.")}
      </div>
      <nav className="gsteps" aria-label={L("Passi del percorso guidato", "Steps of the guided path")}>
        {steps.map(([n, title, note]) => (
          <button key={n} type="button" className={step === n ? "on" : ""} aria-current={step === n ? "step" : undefined} onClick={() => setStep(n)}>
            <b>{n}. {title}</b>{note}
          </button>
        ))}
      </nav>

      {step === 1 ? (
        <section className="card" aria-labelledby="g-docs">
          <h3 id="g-docs"><FileUp size={17} aria-hidden="true" />{L("Scegli i documenti", "Choose the documents")}</h3>
          <div className="sub">{L("PDF, Word (.docx), TXT e MD. Il testo viene estratto su questo computer: nessun file viene inviato altrove.", "PDF, Word (.docx), TXT and MD. The text is extracted on this computer: no file is sent anywhere.")}</div>
          <input ref={fileRef} type="file" multiple accept={g.accept} className="hidden" aria-label={L("Documenti per l'addestramento", "Documents for training")} onChange={(e) => { void g.addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <button type="button" className={"drop" + (drag ? " over" : "")} disabled={g.reading} onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); void g.addFiles(Array.from(e.dataTransfer.files)); }}>
            <FileUp size={18} className="mx-auto mb-1" aria-hidden="true" />{g.reading ? L("Lettura in corso…", "Reading…") : L("Trascina qui i documenti oppure fai clic per sceglierli", "Drop the documents here or click to choose them")}
          </button>
          {g.docErrors.length ? <div className="warnbox mt-3" role="alert">{g.docErrors.map((text, i) => <div key={i}>{text}</div>)}</div> : null}
          {g.docs.length ? (
            <>
              <ul className="mt-3 grid gap-2">
                {g.docs.map((d) => (
                  <li key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm">
                    <span className="min-w-0"><span className="block truncate font-medium">{d.name}</span><span className="text-xs text-muted-foreground">{fmtInt(d.text.length, lang)} {L("caratteri", "characters")}{d.pages ? ` · ${d.pages} ${L("pagine", "pages")}` : ""}</span></span>
                    <button type="button" className="btn ghost shrink-0" aria-label={L(`Togli ${d.name}`, `Remove ${d.name}`)} onClick={() => g.removeDoc(d.id)}><X size={15} aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">{L(`Il testo è diviso in ${g.passages.length} passaggi di circa ${GUIDED_LIMITS.passageChars} caratteri.`, `The text is split into ${g.passages.length} passages of about ${GUIDED_LIMITS.passageChars} characters.`)}</p>
              <div className="mt-3"><button type="button" className="btn" onClick={() => setStep(2)}>{L("Continua: crea gli esempi", "Continue: create the examples")}</button></div>
            </>
          ) : null}
        </section>
      ) : null}

      {step === 2 ? (
        <>
          <section className="card" aria-labelledby="g-make">
            <h3 id="g-make"><Sparkles size={17} aria-hidden="true" />{L("Crea gli esempi", "Create the examples")}</h3>
            <div className="sub">{L("Un esempio è una domanda con la risposta che vorresti ricevere. Nulla viene addestrato finché non li hai controllati.", "An example is a question with the answer you would like to get. Nothing is trained until you have checked them.")}</div>
            {!g.docs.length ? <div className="warnbox mb-3">{L("Nessun documento scelto: torna al passo 1, oppure scrivi gli esempi a mano.", "No document chosen: go back to step 1, or write the examples by hand.")}</div> : null}
            <div className="grid gap-3">
              <div className="rounded-xl border border-border p-3">
                <div className="mb-1 text-sm font-medium">{L("Fai scrivere gli esempi al modello locale", "Let the local model write the examples")}</div>
                {engine ? (
                  <>
                    <p className="mb-2 text-xs text-muted-foreground">{L(`Le domande e le risposte saranno scritte dal modello ${engine} in esecuzione su questo computer, non da una persona: possono contenere errori o invenzioni. Ogni esempio resta marcato «Scritto dal modello locale»: leggili, correggili o eliminali prima di addestrare.`, `The questions and answers will be written by the model ${engine} running on this computer, not by a person: they may contain mistakes or inventions. Every example stays marked "Written by the local model": read, correct or delete them before training.`)}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="w-48"><Sel label={L("Passaggi da usare", "Passages to use")} value={count} disabled={g.gen.running} onChange={setCount} options={[5, 10, 25, 50, 100, 200].map((n) => [String(n), L(`${n} passaggi`, `${n} passages`)])} /></div>
                      {!g.gen.running
                        ? <button type="button" className="btn" disabled={!g.passages.length} onClick={() => void g.generate(Number(count))}><Sparkles size={15} aria-hidden="true" />{L("Genera con il modello locale", "Generate with the local model")}</button>
                        : <button type="button" className="btn stop" onClick={g.stopGenerate}><Square size={15} aria-hidden="true" />{L("Ferma", "Stop")}</button>}
                    </div>
                    {g.gen.total ? <p className="mt-2 text-xs text-muted-foreground" role="status">{L(`Passaggi letti: ${g.gen.done} di ${g.gen.total}.`, `Passages read: ${g.gen.done} of ${g.gen.total}.`)}{g.gen.failed ? " " + L(`${g.gen.failed} senza esempi utilizzabili (la risposta del modello non era nel formato richiesto).`, `${g.gen.failed} without usable examples (the model's answer was not in the requested format).`) : ""}</p> : null}
                  </>
                ) : <p className="text-xs text-muted-foreground">{L("Serve il motore locale in funzione con un modello vero: avvialo nella pagina Inferenza (non in simulazione), poi torna qui. Senza motore puoi usare le altre due strade.", "This needs the local engine running with a real model: start it on the Inference page (not in simulation), then come back. Without the engine you can use the other two ways.")}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn ghost" disabled={!g.passages.length} onClick={g.addPassages}>{L("Usa i passaggi così come sono (solo stile)", "Use the passages as they are (style only)")}</button>
                <button type="button" className="btn ghost" onClick={g.addManual}><Plus size={15} aria-hidden="true" />{L("Aggiungi un esempio a mano", "Add an example by hand")}</button>
              </div>
            </div>
          </section>

          <section className="card" aria-labelledby="g-check">
            <h3 id="g-check">{L("Controlla gli esempi", "Check the examples")}</h3>
            <div className="sub" role="status">{L(`${forTraining} per l'addestramento · ${heldOut} tenuti fuori per il confronto`, `${forTraining} for training · ${heldOut} held out for the comparison`)}{byModel ? L(` · ${byModel} scritti dal modello locale`, ` · ${byModel} written by the local model`) : ""}</div>
            {!g.examples.length ? <div className="empty">{L("Ancora nessun esempio.", "No examples yet.")}</div> : (
              <>
                <p className="mb-3 text-xs text-muted-foreground">{L("Gli esempi tenuti fuori non vengono inviati all'addestramento: le loro domande servono al passo 4 per confrontare il modello prima e dopo.", "Held-out examples are not sent to training: their questions are used in step 4 to compare the model before and after.")}</p>
                <div className="mb-3 flex flex-wrap gap-2">
                  <button type="button" className="btn ghost" onClick={g.autoHoldout}>{L("Scegli da solo quali tenere fuori", "Choose which to hold out for me")}</button>
                  <button type="button" className="btn ghost" onClick={() => downloadText("mylai-examples.jsonl", examplesToJsonl(g.examples), "application/jsonl")}><Download size={15} aria-hidden="true" />{L("Salva gli esempi (JSONL)", "Save the examples (JSONL)")}</button>
                  <button type="button" className="btn ghost" onClick={() => { if (window.confirm(L("Eliminare tutti gli esempi?", "Delete all the examples?"))) g.clearExamples(); }}><Trash2 size={15} aria-hidden="true" />{L("Elimina tutti", "Delete all")}</button>
                </div>
                <ul className="grid gap-3">
                  {g.examples.slice(0, shown).map((e, i) => (
                    <li key={e.id} className={"gex" + (e.holdout ? " out" : "")}>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{L("Esempio", "Example")} {i + 1}</span>
                        <span className={"badge" + (e.origin === "model" ? " sim" : "")}>{originText(e)}</span>
                        {e.edited ? <span className="badge">{L("Modificato da te", "Edited by you")}</span> : null}
                        {e.source ? <span className="min-w-0 truncate">{e.source}</span> : null}
                        <button type="button" className="btn ghost ms-auto shrink-0" aria-label={L(`Elimina l'esempio ${i + 1}`, `Delete example ${i + 1}`)} onClick={() => g.removeExample(e.id)}><Trash2 size={15} aria-hidden="true" /></button>
                      </div>
                      <textarea className="inp" value={e.prompt} aria-label={e.kind === "qa" ? L(`Domanda dell'esempio ${i + 1}`, `Question of example ${i + 1}`) : L(`Testo dell'esempio ${i + 1}`, `Text of example ${i + 1}`)} placeholder={L("Domanda", "Question")} onChange={(ev) => g.updateExample(e.id, { prompt: ev.target.value })} />
                      {e.kind === "qa" ? (
                        <>
                          <textarea className="inp" value={e.completion} aria-label={L(`Risposta dell'esempio ${i + 1}`, `Answer of example ${i + 1}`)} placeholder={L("Risposta desiderata", "Wanted answer")} onChange={(ev) => g.updateExample(e.id, { completion: ev.target.value })} />
                          <label className="chk"><input type="checkbox" checked={e.holdout} onChange={(ev) => g.updateExample(e.id, { holdout: ev.target.checked })} />{L("Tieni fuori dall'addestramento, per il confronto", "Hold out of training, for the comparison")}</label>
                        </>
                      ) : null}
                      {!isUsable(e) ? <span className="text-xs" style={{ color: "var(--warn)" }}>{L("Incompleto: non verrà usato.", "Incomplete: it will not be used.")}</span> : null}
                    </li>
                  ))}
                </ul>
                {g.examples.length > shown ? <button type="button" className="btn ghost mt-3" onClick={() => setShown((n) => n + PAGE)}>{L(`Mostra altri (${g.examples.length - shown} rimasti)`, `Show more (${g.examples.length - shown} left)`)}</button> : null}
                <div className="mt-4"><button type="button" className="btn" disabled={forTraining < GUIDED_LIMITS.minTraining} onClick={() => setStep(3)}>{L("Ho controllato: continua", "I have checked: continue")}</button>
                  {forTraining < GUIDED_LIMITS.minTraining ? <span className="ms-3 text-xs text-muted-foreground">{L(`Servono almeno ${GUIDED_LIMITS.minTraining} esempi per l'addestramento.`, `At least ${GUIDED_LIMITS.minTraining} examples are needed for training.`)}</span> : null}</div>
              </>
            )}
          </section>
        </>
      ) : null}

      {step === 3 ? (
        <section className="card" aria-labelledby="g-train">
          <h3 id="g-train"><Play size={17} aria-hidden="true" />{L("Addestra", "Train")}</h3>
          <div className="sub">{L(`${forTraining} esempi verranno usati; ${heldOut} restano fuori per il confronto.`, `${forTraining} examples will be used; ${heldOut} stay out for the comparison.`)}</div>
          <div className="flex flex-wrap items-center gap-3">
            <Seg label={L("Dove addestrare", "Where to train")} value={tc.mode} disabled={training} onChange={(v) => app.setT("mode", v)} options={[["sim", L("Simulazione", "Simulation")], ["live", L("Servizio di addestramento", "Training service")]]} />
            {!sim ? <input className="inp min-w-56 flex-1" value={tc.trainBase} disabled={training} onChange={(e) => app.setT("trainBase", e.target.value)} placeholder="https://…" aria-label={L("Indirizzo del servizio di addestramento", "Training service address")} /> : null}
          </div>
          {sim
            ? <div className="warnbox mt-3">{L("In simulazione nessun peso viene addestrato: vedrai solo una curva indicativa e al passo 4 non ci sarà alcun confronto. Per addestrare davvero serve il servizio di addestramento su un computer con GPU.", "In simulation no weights are trained: you will only see an indicative curve and step 4 will show no comparison. Real training needs the training service on a computer with a GPU.")}</div>
            : <p className="mt-3 text-xs text-muted-foreground">{L("Chiave del servizio: ", "Service key: ")}<b>{app.keySet ? L("impostata", "set") : L("non impostata", "not set")}</b> · {L("Token HF: ", "HF token: ")}<b>{app.tokenSet ? L("impostato", "set") : L("non impostato", "not set")}</b></p>}
          {!sim ? (isRemoteTrainer(tc.trainBase)
            ? <div className="warnbox mt-3" role="alert">{L("Il servizio di addestramento è su un altro computer: avviando, gli esempi (testo tratto dai tuoi documenti) escono da questo computer, e così le domande del confronto. Sul servizio restano salvati in chiaro, leggibili da chi lo amministra, finché non li elimini con il pulsante «Elimina i dati dal servizio» che compare dopo l'avvio. Se i documenti sono riservati, usa il servizio su questo computer.", "The training service is on another computer: when you start, the examples (text taken from your documents) leave this computer, and so do the comparison questions. On the service they stay saved in clear text, readable by whoever runs it, until you delete them with the \"Delete the data from the service\" button that appears after the start. If the documents are confidential, use the service on this computer.")}</div>
            : <p className="mt-3 text-xs text-muted-foreground">{L("Il servizio è su questo computer: gli esempi non escono in rete. Restano salvati in chiaro nella cartella del servizio, leggibile solo dal tuo utente, finché non li elimini con il pulsante che compare dopo l'avvio.", "The service is on this computer: the examples do not go over the network. They stay saved in clear text in the service's folder, readable only by your user, until you delete them with the button that appears after the start.")}</p>) : null}
          {secretBlocked ? <div className="warnbox mt-3">{L("Questo indirizzo non è cifrato: chiave e token non verranno inviati e l'avvio è bloccato. Usa https, oppure il servizio su questo computer.", "This address is not encrypted: the key and the token will not be sent and the start is blocked. Use https, or the service on this computer.")}</div> : null}
          <div className="mt-3 max-w-md">
            <Sel label={L("Modello da addestrare", "Model to train")} value={notWriter ? "" : tc.model} disabled={training} placeholder={L("Scegli un modello che scrive testo", "Choose a model that writes text")} onChange={app.pickTrainModel} options={writers.map((m) => [m.id, `${m.name} · ${m.params}`])} />
          </div>
          {notWriter ? <div className="warnbox mt-3" role="alert">{L(`${tm.name} non scrive testo (è un modello di embedding): non può imparare risposte né essere confrontato. Scegli qui sopra un modello che scrive testo.`, `${tm.name} does not write text (it is an embedding model): it cannot learn answers or be compared. Choose a model that writes text above.`)}</div> : null}
          <p className="mt-3 text-sm">{L("Modello: ", "Model: ")}<b>{tm.name}</b> · {tc.method === "qlora" ? "QLoRA" : "LoRA"} · {tc.useEpochs ? `${tc.epochs} ${L("epoche", "epochs")}` : `${tc.steps} step`} <button type="button" className="linkbtn ms-2" onClick={onConfigure}>{L("Cambia modello, chiave e parametri in Configura", "Change model, key and parameters in Configure")}</button></p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!training
              ? <button type="button" className="btn" disabled={forTraining < GUIDED_LIMITS.minTraining || secretBlocked || notWriter} onClick={() => void g.train()}><Play size={16} aria-hidden="true" />{sim ? L("Avvia la simulazione", "Start the simulation") : L("Avvia l'addestramento", "Start training")}</button>
              : <button type="button" className="btn stop" disabled={app.stopping} onClick={() => void app.stopTrain()}><Square size={15} aria-hidden="true" />{app.stopping ? L("Arresto in corso…", "Stopping…") : L("Ferma", "Stop")}</button>}
            {forTraining < GUIDED_LIMITS.minTraining ? <span className="text-xs text-muted-foreground">{L(`Servono almeno ${GUIDED_LIMITS.minTraining} esempi (passo 2).`, `At least ${GUIDED_LIMITS.minTraining} examples are needed (step 2).`)}</span> : null}
          </div>
          {g.run && tSnap && g.block !== "no-run" ? (
            <div className="mt-4" role="status">
              <div className="progress" role="progressbar" aria-label={L("Avanzamento dell'addestramento", "Training progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(tSnap.progress * 100)}><div style={{ width: tSnap.progress * 100 + "%" }} /></div>
              <p className="mt-2 text-sm">Step {tSnap.step} / {tSnap.steps}{tSnap.step ? ` · loss ${tSnap.loss.toFixed(3)}` : ""} · {app.runMode === "sim" ? L("simulazione, nessun peso addestrato", "simulation, no weights trained") : L("dal servizio di addestramento", "from the training service")}</p>
            </div>
          ) : null}
          {guidedTraining && !tSnap ? <p className="mt-3 text-sm" role="status">{L("In attesa del primo aggiornamento dal servizio…", "Waiting for the first update from the service…")}</p> : null}
          {g.run && !training && g.block !== "no-run" && g.block !== "running" ? <div className="mt-4"><button type="button" className="btn" onClick={() => setStep(4)}>{L("Continua: prima e dopo", "Continue: before and after")}</button></div> : null}
        </section>
      ) : null}

      {step === 3 || step === 4 ? <ServiceData /> : null}

      {step === 4 ? (
        <section className="card" aria-labelledby="g-cmp">
          <h3 id="g-cmp"><GitCompareArrows size={17} aria-hidden="true" />{L("Prima e dopo", "Before and after")}</h3>
          <div className="sub">{L("Le stesse domande al modello di base e a quello addestrato, affiancate. Le risposte arrivano dal servizio di addestramento, che carica il modello con e senza l'adattatore.", "The same questions to the base model and to the trained one, side by side. The answers come from the training service, which loads the model with and without the adapter.")}</div>
          {g.block ? <div className="warnbox" role="alert">{L(...compareBlockText(g.block))}</div> : (
            <>
              <div className="gq grid gap-2">
                <p className="text-sm">{L(`Domande pronte: ${g.plan.questions.length} (massimo ${GUIDED_LIMITS.questions}). Nessuna era nell'addestramento.`, `Questions ready: ${g.plan.questions.length} (at most ${GUIDED_LIMITS.questions}). None was in the training set.`)}</p>
                {g.plan.questions.length ? <ol className="list-decimal ps-5 text-sm text-muted-foreground">{g.plan.questions.map((q) => <li key={q.question}>{q.question} <span className="badge">{q.from === "holdout" ? L("tenuta fuori", "held out") : L("scritta da te", "typed by you")}</span></li>)}</ol> : null}
                <label className="text-sm font-medium" htmlFor="g-typed">{L("Altre domande, una per riga", "More questions, one per line")}</label>
                <textarea id="g-typed" className="inp" value={g.typed} disabled={g.cmp.state === "running"} onChange={(e) => g.setTyped(e.target.value)} />
                {g.plan.inTraining.length ? <div className="warnbox" role="alert">{L("Escluse perché erano tra gli esempi di addestramento (mostrerebbero solo memoria): ", "Left out because they were among the training examples (they would only show memory): ")}{g.plan.inTraining.join(" · ")}</div> : null}
                {g.plan.overLimit ? <div className="warnbox">{L(`${g.plan.overLimit} domande oltre il limite di ${GUIDED_LIMITS.questions} non verranno inviate.`, `${g.plan.overLimit} questions beyond the limit of ${GUIDED_LIMITS.questions} will not be sent.`)}</div> : null}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                {g.cmp.state !== "running"
                  ? <button type="button" className="btn" disabled={!g.plan.questions.length} onClick={() => void g.compare()}><GitCompareArrows size={16} aria-hidden="true" />{g.cmp.state === "idle" ? L("Avvia il confronto", "Start the comparison") : L("Ripeti il confronto", "Run the comparison again")}</button>
                  : <button type="button" className="btn stop" onClick={() => void g.stopComparing()}><Square size={15} aria-hidden="true" />{L("Ferma", "Stop")}</button>}
                {g.cmp.state === "running" ? <span className="text-sm" role="status">{L(`Il servizio sta rispondendo: ${g.cmp.results.length} di ${g.cmp.total}. Il primo risultato richiede il caricamento del modello.`, `The service is answering: ${g.cmp.results.length} of ${g.cmp.total}. The first result needs the model to load.`)}</span> : null}
              </div>
            </>
          )}
          {g.cmp.error ? <div className="warnbox mt-3" role="alert">{g.cmp.error}</div> : null}
          {!g.block && g.cmp.results.length ? (
            <div className="mt-5 grid gap-5">
              <p className="text-xs text-muted-foreground">{L(`Risposte generate dal servizio di addestramento${g.cmp.device ? ` (${g.cmp.device})` : ""} con ${g.cmp.model}, senza campionamento: l'unica differenza tra le due colonne è l'adattatore.`, `Answers generated by the training service${g.cmp.device ? ` (${g.cmp.device})` : ""} with ${g.cmp.model}, without sampling: the only difference between the two columns is the adapter.`)}{g.cmp.device === "cpu" ? " " + L("Il servizio non ha usato una GPU: il confronto è vero, ma lento.", "The service did not use a GPU: the comparison is real, but slow.") : ""}{g.cmp.state === "stopped" ? " " + L("Confronto fermato: elenco parziale.", "Comparison stopped: partial list.") : ""}</p>
              {g.cmp.results.map((r, i) => {
                const reference = g.cmp.questions.find((q) => q.question === r.question)?.reference;
                return (
                  <article key={i} aria-label={L(`Domanda ${i + 1}`, `Question ${i + 1}`)}>
                    <p className="mb-2 font-medium" style={{ overflowWrap: "anywhere" }}>{i + 1}. {r.question}</p>
                    <div className="cmp">
                      <div><h4>{L("Prima: modello di base", "Before: base model")}</h4><p>{r.base || L("(risposta vuota)", "(empty answer)")}</p></div>
                      <div className="tuned"><h4>{L("Dopo: modello addestrato", "After: trained model")}</h4><p>{r.tuned || L("(risposta vuota)", "(empty answer)")}</p></div>
                    </div>
                    {reference ? <p className="mt-2 text-xs text-muted-foreground" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{L("Risposta dell'esempio tenuto fuori: ", "Answer of the held-out example: ")}{reference}</p> : null}
                  </article>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
