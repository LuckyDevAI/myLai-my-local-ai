import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Download, FileText, MoreHorizontal, PanelLeft, Paperclip, Pencil, Plus, Trash2, Wrench, X } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import { buildPrompt, leftLines, nothingLeft, type ChatDoc, type ContextLeft } from "@/lib/mylai/chat-context";
import { conversationToMarkdown, exportFileName, sortConversations, type Conversation } from "@/lib/mylai/conversations";
import { DOC_ACCEPT, DOC_LIMITS, DocumentError, documentErrorText, extractDocument } from "@/lib/mylai/documents";
import { downloadText, fmtInt, fmtTps } from "@/lib/mylai/format";
import { newId } from "@/lib/mylai/ids";
import { mcpErrorText, type ToolStep } from "@/lib/mylai/mcp-tools";
import { useApp } from "../store";
import { CopyButton } from "../CopyButton";
import { Markdown } from "../Markdown";
import { VoiceInput } from "../VoiceInput";

type Confirm = { kind: "one"; conv: Conversation } | { kind: "all" } | null;

function LeftBox({ left, contextTokens, title }: { left: ContextLeft; contextTokens: number; title: string }) {
  const { L } = useI18n();
  return (
    <div className="leftbox" role="alert">
      <b>{title}</b>
      <ul>{leftLines(left, contextTokens).map(([it, en]) => <li key={en}>{L(it, en)}</li>)}</ul>
    </div>
  );
}

/** One tool request of the model: what was asked, whether the user allowed it, and the text that came back. Plain text only. */
function ToolCard({ step, live }: { step: ToolStep; live: boolean }) {
  const { L, lang } = useI18n();
  const status: Record<ToolStep["status"], [string, string]> = {
    waiting: live ? ["In attesa del tuo consenso nella finestra di myLai", "Waiting for your consent in the myLai window"] : ["Interrotta", "Interrupted"],
    done: ["Eseguita con il tuo consenso", "Run with your consent"],
    failed: ["Non riuscita", "Failed"],
    denied: ["Non consentita: non è stato eseguito nulla", "Not allowed: nothing was run"],
    invalid: ["Richiesta non valida: non è stato eseguito nulla", "Invalid request: nothing was run"],
  };
  return (
    <div className={"toolstep " + step.status}>
      <div className="toolstep-head"><Wrench size={13} aria-hidden="true" /><b>{step.server} · {step.tool}</b><span>{L(...status[step.status])}</span></div>
      <pre aria-label={L("Parametri", "Parameters")}>{step.args || "{}"}</pre>
      {step.error && step.status === "failed" ? <p>{L(...mcpErrorText(step.error))}</p> : null}
      {step.result !== undefined ? (
        <details>
          <summary>{L("Risultato ricevuto dal modello", "Result the model received")} ({fmtInt(step.result.length, lang)} {L("caratteri", "characters")})</summary>
          <pre>{step.result}</pre>
        </details>
      ) : null}
      {step.cut ? <p className="cut">{L(`Risultato tagliato: il modello ha ricevuto solo i primi ${fmtInt(step.cut.shown, lang)} caratteri su ${fmtInt(step.cut.total, lang)}.`, `Result cut: the model received only the first ${fmtInt(step.cut.shown, lang)} of ${fmtInt(step.cut.total, lang)} characters.`)}</p> : null}
    </div>
  );
}

function DocChip({ doc, onRemove }: { doc: ChatDoc; onRemove?: () => void }) {
  const { L, lang } = useI18n();
  return (
    <span className="chip">
      <FileText size={13} aria-hidden="true" />
      <b>{doc.name}</b>
      <small>
        {doc.pages ? L(`${doc.pages} pag. · `, `${doc.pages} p. · `) : ""}{fmtInt(doc.text.length, lang)} {L("caratteri", "characters")}
        {doc.emptyPages ? L(` · ${doc.emptyPages} pag. senza testo`, ` · ${doc.emptyPages} p. without text`) : ""}
      </small>
      {onRemove ? <button type="button" onClick={onRemove} aria-label={L(`Rimuovi ${doc.name}`, `Remove ${doc.name}`)}><X size={13} aria-hidden="true" /></button> : null}
    </span>
  );
}

export function ChatView() {
  const app = useApp();
  const { L, lang } = useI18n();
  const [input, setInput] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [docs, setDocs] = useState<ChatDoc[]>([]);
  const [reading, setReading] = useState(0);
  const [fileErrors, setFileErrors] = useState<{ id: string; text: [string, string] }[]>([]);
  const [drag, setDrag] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [app.msgs, app.activeId]);

  const conversations = useMemo(() => sortConversations(app.conversations), [app.conversations]);
  const active = app.conversations.find((c) => c.id === app.activeId) ?? null;
  const answeringHere = app.busy && app.busyConvId === app.activeId;
  const answeringElsewhere = app.busy && !answeringHere;
  const sim = app.cfg.mode === "sim";

  // What would not fit if this message were sent now: shown before sending, never cut silently.
  const preview = useMemo(() => {
    if (!docs.length && !(input.trim() && app.msgs.some((m) => m.docs?.length))) return null;
    const plan = buildPrompt({ history: [...app.msgs, { id: "draft", role: "user", content: input, ...(docs.length ? { docs } : {}) }], contextTokens: app.chatCtx, tools: app.chatTools.specs.length > 0, replyTokens: app.cfg.maxTok, nonce: "preview", measureOnly: true });
    return nothingLeft(plan.left) ? null : plan.left;
  }, [docs, app.msgs, input, app.chatCtx, app.chatTools, app.cfg.maxTok]);

  // The field and the attachments are emptied only when the message was really accepted: what is
  // typed while the model is still answering (or while the engine is stopped) stays where it is.
  const send = () => {
    if (voiceBusy || reading) return;
    if (app.sendChat(input, docs)) {
      setInput("");
      setDocs([]);
      setFileErrors([]);
    }
  };

  const attach = async (files: File[]) => {
    if (!files.length) return;
    const errors: { id: string; text: [string, string] }[] = [];
    const room = DOC_LIMITS.filesPerMessage - docs.length;
    if (files.length > room) errors.push({ id: newId(), text: [`Puoi allegare al massimo ${DOC_LIMITS.filesPerMessage} file per messaggio: ${files.length - Math.max(0, room)} non aggiunti.`, `You can attach at most ${DOC_LIMITS.filesPerMessage} files per message: ${files.length - Math.max(0, room)} not added.`] });
    const accepted = files.slice(0, Math.max(0, room));
    setReading((n) => n + accepted.length);
    for (const file of accepted) {
      try {
        const doc = await extractDocument(file);
        setDocs((list) => (list.length < DOC_LIMITS.filesPerMessage ? [...list, { id: newId(), name: doc.name, kind: doc.kind, text: doc.text, ...(doc.pages ? { pages: doc.pages } : {}), ...(doc.emptyPages ? { emptyPages: doc.emptyPages } : {}), ...(doc.pageStarts ? { pageStarts: doc.pageStarts } : {}) }] : list));
      } catch (error) {
        errors.push({ id: newId(), text: documentErrorText(error instanceof DocumentError ? error : new DocumentError("corrupt", file.name)) });
      } finally {
        setReading((n) => n - 1);
      }
    }
    if (errors.length) setFileErrors((list) => [...list, ...errors]);
  };

  const exportChat = (conv: Conversation) =>
    downloadText(exportFileName(conv.title), conversationToMarkdown(conv, { you: L("Tu", "You"), assistant: "myLai", attachments: L("Allegati", "Attachments"), simulated: L("simulazione", "simulation"), untitled: L("Chat senza titolo", "Untitled chat"), exported: L("Ultimo aggiornamento", "Last updated"), tools: L("Strumenti MCP", "MCP tools") }, lang), "text/markdown;charset=utf-8");
  const saveRename = () => {
    if (renaming?.title.trim()) app.renameChat(renaming.id, renaming.title);
    setRenaming(null);
  };

  return (
    <>
      <div className="head flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h1 className="truncate">{active?.title || "Chat"}</h1>
          <p>{!app.running ? L("Il motore è fermo.", "The engine is stopped.") : sim ? L("Simulazione: le risposte non vengono da un modello.", "Simulation: answers do not come from a model.") : L(`Risposte generate in locale da ${app.apiModel}`, `Answers generated locally by ${app.apiModel}`)}</p></div>
        <div className="flex flex-wrap gap-2">
          {sim && app.running ? <span className="badge sim self-center">{L("Simulazione", "Simulation")}</span> : null}
          <button type="button" className="btn ghost" onClick={() => setListOpen((v) => !v)} aria-expanded={listOpen}><PanelLeft size={16} aria-hidden="true" />{L("Conversazioni", "Conversations")}</button>
          {active ? <button type="button" className="btn ghost" onClick={() => exportChat(active)}><Download size={16} aria-hidden="true" />{L("Esporta in Markdown", "Export as Markdown")}</button> : null}
          {app.busy ? <button type="button" className="btn stop" onClick={app.stopChat}>{L("Ferma", "Stop")}</button> : null}
        </div>
      </div>

      <div className={"chat-wrap mt-4" + (listOpen ? "" : " closed")}>
        {listOpen ? (
          <aside className="convs" aria-label={L("Conversazioni salvate", "Saved conversations")}>
            <button type="button" className="btn full" onClick={app.newChat}><Plus size={16} aria-hidden="true" />{L("Nuova chat", "New chat")}</button>
            <ul>
              {conversations.map((c) => (
                <li key={c.id} className={"conv" + (c.id === app.activeId ? " on" : "")}>
                  {renaming?.id === c.id ? (
                    <input className="inp" autoFocus value={renaming.title} maxLength={120} aria-label={L("Nuovo nome della conversazione", "New conversation name")}
                      onChange={(e) => setRenaming({ id: c.id, title: e.target.value })} onBlur={saveRename}
                      onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") saveRename(); else if (e.key === "Escape") setRenaming(null); }} />
                  ) : (
                    <>
                      <button type="button" className="open" onClick={() => app.openChat(c.id)} aria-current={c.id === app.activeId ? "true" : undefined}>
                        <span className="t">{c.title || L("Chat senza titolo", "Untitled chat")}</span>
                        <span className="d">{app.busyConvId === c.id ? L("Il modello sta rispondendo…", "The model is answering…") : new Date(c.updatedAt).toLocaleString(lang, { dateStyle: "short", timeStyle: "short" })}</span>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><button type="button" className="more" aria-label={L(`Azioni per ${c.title}`, `Actions for ${c.title}`)}><MoreHorizontal size={16} aria-hidden="true" /></button></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setRenaming({ id: c.id, title: c.title })}><Pencil size={14} aria-hidden="true" />{L("Rinomina", "Rename")}</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => exportChat(c)}><Download size={14} aria-hidden="true" />{L("Esporta in Markdown", "Export as Markdown")}</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setConfirm({ kind: "one", conv: c })}><Trash2 size={14} aria-hidden="true" />{L("Elimina", "Delete")}</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </li>
              ))}
              {app.chatsReady && !conversations.length ? <li className="px-2 py-3 text-xs text-muted-foreground">{L("Nessuna conversazione salvata.", "No saved conversations.")}</li> : null}
            </ul>
            <p className="text-xs text-muted-foreground">
              {app.chatsSaved ? L("Salvate solo su questo computer.", "Saved only on this computer.") : L("Su questo sistema le chat non possono essere salvate: restano fino alla chiusura dell'app.", "On this system chats cannot be saved: they last until the app closes.")}
            </p>
            {conversations.length ? <button type="button" className="btn ghost full" onClick={() => setConfirm({ kind: "all" })}><Trash2 size={15} aria-hidden="true" />{L("Elimina tutte", "Delete all")}</button> : null}
          </aside>
        ) : null}

        <div className={"chat" + (drag ? " ring-2 ring-ring rounded-2xl" : "")}
          onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setDrag(false); void attach([...e.dataTransfer.files]); } }}>
          <div className="msgs" aria-live="polite">
            {!app.msgs.length ? (
              <div className="empty">
                <img src="/mylai-logo.webp" alt="" width={120} height={120} className="mx-auto mb-4 rounded-3xl" />
                {app.running ? L("Scrivi un messaggio per iniziare.", "Write a message to begin.") : (
                  <>{L("Per chattare, avvia prima il motore.", "To chat, start the engine first.")}<br />
                    <Link to="/" search={{ view: "inference" }} className="btn mt-4">{L("Vai a Inferenza", "Go to Inference")}</Link></>
                )}
              </div>
            ) : null}
            {app.msgs.map((m, i) => m.role === "user" ? (
              <div key={m.id} className="msg u">
                {m.content}
                {m.docs?.length ? <div className={"chips" + (m.content ? " mt-2" : "")}>{m.docs.map((d) => <DocChip key={d.id} doc={d} />)}</div> : null}
                {m.left && !nothingLeft(m.left) ? <LeftBox left={m.left} contextTokens={app.chatCtx} title={L("Non tutto è entrato nel contesto del modello", "Not everything fitted in the model's context")} /> : null}
              </div>
            ) : (
              <div key={m.id} className="msg a mdm">
                {m.tools?.map((step) => <ToolCard key={step.id} step={step} live={answeringHere && i === app.msgs.length - 1} />)}
                {m.content ? <Markdown text={m.content} /> : answeringHere && i === app.msgs.length - 1 && !m.tools?.length ? "…" : ""}
                {m.stats ? <div className="meta">{m.stats.sim ? L("Simulazione", "Simulation") : L("Motore reale", "Real engine")} · {fmtTps(m.stats.tps)} token/s · {L("primo token", "first token")} {m.stats.ttft} ms</div> : null}
                {m.content ? <CopyButton text={m.content} /> : null}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          {answeringElsewhere ? <p className="mb-2 text-xs text-muted-foreground" role="status">{L("Il modello sta rispondendo in un'altra conversazione: la risposta viene salvata lì. Potrai inviare quando ha finito, il testo scritto qui resta.", "The model is answering in another conversation: the answer is saved there. You can send when it has finished; what you write here stays.")}</p> : null}
          {fileErrors.length ? (
            <div className="warnbox mb-2" role="alert">
              <div className="flex items-start justify-between gap-3">
                <ul className="min-w-0 space-y-1">{fileErrors.map((e) => <li key={e.id}>{L(e.text[0], e.text[1])}</li>)}</ul>
                <button type="button" className="shrink-0" onClick={() => setFileErrors([])} aria-label={L("Chiudi gli avvisi sui file", "Dismiss file notices")}><X size={15} aria-hidden="true" /></button>
              </div>
            </div>
          ) : null}
          {docs.length || reading ? (
            <div className="chips mb-2" aria-label={L("File allegati", "Attached files")}>
              {docs.map((d) => <DocChip key={d.id} doc={d} onRemove={() => setDocs((list) => list.filter((x) => x.id !== d.id))} />)}
              {reading ? <span className="chip" role="status">{L(`Lettura di ${reading} file sul computer…`, `Reading ${reading} file${reading > 1 ? "s" : ""} on this computer…`)}</span> : null}
            </div>
          ) : null}
          {preview ? <LeftBox left={preview} contextTokens={app.chatCtx} title={L("Attenzione: non tutto entra nel contesto del modello", "Warning: not everything fits in the model's context")} /> : null}
          {docs.some((d) => d.emptyPages) ? <p className="mb-2 mt-2 text-xs text-muted-foreground">{L("Alcune pagine non contengono testo (probabilmente scansioni): il modello non le riceve.", "Some pages hold no text (probably scans): the model does not receive them.")}</p> : null}

          <VoiceInput onText={(text) => setInput((previous) => previous.trim() ? `${previous.trimEnd()} ${text}` : text)} onBusy={setVoiceBusy} />
          <div className={"composer" + (preview ? " mt-2" : "")}>
            <input ref={fileRef} type="file" multiple accept={DOC_ACCEPT} className="hidden" aria-label={L("Scegli i file da allegare", "Choose files to attach")} onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = ""; }} />
            <button type="button" className="btn ghost shrink-0" onClick={() => fileRef.current?.click()} disabled={docs.length >= DOC_LIMITS.filesPerMessage} title={L("PDF, Word (.docx), TXT, MD: letti su questo computer", "PDF, Word (.docx), TXT, MD: read on this computer")}>
              <Paperclip size={16} aria-hidden="true" />{L("Allega", "Attach")}
            </button>
            <textarea className="inp" value={input} aria-label={L("Messaggio", "Message")} placeholder={L("Scrivi un messaggio… (Invio per inviare)", "Write a message… (Enter to send)")} onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                // Enter that confirms an IME composition (Japanese, Chinese, Korean…) is not a send.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
              }} />
            <button type="button" className="btn shrink-0" disabled={voiceBusy || app.busy || reading > 0 || (!input.trim() && !docs.length)} onClick={send}>{L("Invia", "Send")}</button>
          </div>
          {app.chatTools.specs.length ? (
            <p className="mt-2 text-xs text-muted-foreground" role="status">
              <Wrench size={12} aria-hidden="true" className="mr-1 inline" />
              {L(`${app.chatTools.specs.length} strumenti MCP a disposizione del modello. Ogni uso ti viene chiesto in una finestra di myLai, con i parametri in vista.`, `${app.chatTools.specs.length} MCP tools available to the model. Each use is asked in a myLai window, with its parameters in view.`)}{" "}
              <Link to="/" search={{ view: "agents" }} className="underline">{L("Gestisci", "Manage")}</Link>
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">{L("I file allegati vengono letti su questo computer, senza inviarli in rete. PDF, Word (.docx), TXT e MD.", "Attached files are read on this computer, without sending them over the network. PDF, Word (.docx), TXT and MD.")}</p>
        </div>
      </div>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.kind === "all" ? L("Eliminare tutte le conversazioni?", "Delete all conversations?") : L("Eliminare questa conversazione?", "Delete this conversation?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "all"
                ? L(`Le ${conversations.length} conversazioni salvate e il testo dei loro allegati verranno cancellati da questo computer. Non si può annullare.`, `The ${conversations.length} saved conversations and the text of their attachments will be erased from this computer. This cannot be undone.`)
                : L(`«${confirm?.conv.title ?? ""}» e il testo dei suoi allegati verranno cancellati da questo computer. Non si può annullare.`, `"${confirm?.conv.title ?? ""}" and the text of its attachments will be erased from this computer. This cannot be undone.`)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{L("Annulla", "Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirm?.kind === "all") app.deleteAllChats(); else if (confirm) app.deleteChat(confirm.conv.id); setConfirm(null); }}>
              {confirm?.kind === "all" ? L("Elimina tutte", "Delete all") : L("Elimina", "Delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
