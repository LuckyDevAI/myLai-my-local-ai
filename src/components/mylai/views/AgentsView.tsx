import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { FolderOpen, Pencil, Play, Plug, Plus, RefreshCw, RotateCcw, ShieldCheck, Square, Trash2, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useI18n } from "@/lib/i18n";
import { CLAUDE_DOCS, CLAUDE_INSTALL, CLINE_DOCS, CLINE_INSTALL, LOCAL_KEY, agentErrorText, claudeCommands, clineCommand, engineRoot } from "@/lib/mylai/agents";
import { errorCode, type AgentsStatus } from "@/lib/mylai/desktop";
import { argsFromText, mcpErrorText, type McpServerView } from "@/lib/mylai/mcp-tools";
import { CopyButton } from "../CopyButton";
import { useApp } from "../store";
import { Field } from "../ui";

type Text = [string, string];

function ExtLink({ href, children }: { href: string; children: string }) {
  const { bridge } = useApp();
  return <a href={href} target="_blank" rel="noopener noreferrer" className="underline" onClick={(e) => { if (bridge) { e.preventDefault(); void bridge.app.openExternal(href); } }}>{children}</a>;
}

function Command({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-3">
      <div className="mb-1 text-xs text-muted-foreground">{label}</div>
      <div className="cmdbox">{text}</div>
      <CopyButton text={text} />
    </div>
  );
}

// ---------------------------------------------------------------- MCP servers
interface Draft { id?: string; name: string; command: string; args: string; cwd: string; env: { name: string; value: string; stored: boolean }[] }
const emptyDraft = (): Draft => ({ name: "", command: "", args: "", cwd: "", env: [] });
const draftOf = (server: McpServerView): Draft => ({ id: server.id, name: server.name, command: server.command, args: server.args.join("\n"), cwd: server.cwd ?? "", env: server.env.map((e) => ({ name: e.name, value: "", stored: e.set })) });

function McpForm({ draft, onDone }: { draft: Draft; onDone: () => void }) {
  const app = useApp();
  const { L } = useI18n();
  const [d, setD] = useState(draft);
  const [error, setError] = useState<Text | null>(null);
  const [saving, setSaving] = useState(false);
  const setEnv = (index: number, patch: Partial<Draft["env"][number]>) => setD((x) => ({ ...x, env: x.env.map((e, i) => (i === index ? { ...e, ...patch } : e)) }));
  const save = async () => {
    if (!app.bridge?.mcp) return;
    setSaving(true);
    setError(null);
    try {
      await app.bridge.mcp.save({
        ...(d.id ? { id: d.id } : {}), name: d.name, command: d.command, args: argsFromText(d.args), cwd: d.cwd.trim() || null,
        // An empty value on a variable that already has one keeps the stored value.
        env: d.env.filter((e) => e.name.trim()).map((e) => ({ name: e.name.trim(), ...(e.value || !e.stored ? { value: e.value } : {}) })),
      });
      await app.refreshMcp();
      onDone();
    } catch (failure) {
      setError(mcpErrorText(errorCode(failure)));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="mcp-row mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label={d.id ? L("Modifica il server MCP", "Edit the MCP server") : L("Nuovo server MCP", "New MCP server")}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={L("Nome", "Name")}><input className="inp" aria-label={L("Nome", "Name")} value={d.name} maxLength={60} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={L("Per esempio: File del progetto", "For example: Project files")} /></Field>
        <Field label={L("Programma", "Program")} hint={L("Nome nel PATH o percorso completo. Solo il programma: gli argomenti vanno sotto.", "Name on the PATH or full path. The program only: arguments go below.")}><input className="inp" aria-label={L("Programma", "Program")} value={d.command} spellCheck={false} autoComplete="off" onChange={(e) => setD({ ...d, command: e.target.value })} placeholder="npx" /></Field>
      </div>
      <Field label={L("Argomenti, uno per riga", "Arguments, one per line")} hint={L("Ogni riga è passata al programma così com'è: niente virgolette, niente shell, nessun carattere speciale interpretato.", "Each line is passed to the program as it is: no quotes, no shell, no special character interpreted.")}>
        <textarea className="inp min-h-24 font-mono text-xs" aria-label={L("Argomenti, uno per riga", "Arguments, one per line")} value={d.args} spellCheck={false} onChange={(e) => setD({ ...d, args: e.target.value })} placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/percorso/della/cartella"} />
      </Field>
      <Field label={L("Cartella di lavoro (facoltativa)", "Working folder (optional)")}><input className="inp" aria-label={L("Cartella di lavoro (facoltativa)", "Working folder (optional)")} value={d.cwd} spellCheck={false} onChange={(e) => setD({ ...d, cwd: e.target.value })} placeholder={L("Percorso completo", "Full path")} /></Field>
      <div>
        <div className="mb-1 text-sm font-medium">{L("Variabili d'ambiente (per chiavi e token)", "Environment variables (for keys and tokens)")}</div>
        <p className="mb-2 text-xs text-muted-foreground">
          {app.mcpEncryption
            ? L("I valori vengono cifrati con il portachiavi del sistema operativo: l'interfaccia non può rileggerli.", "Values are encrypted with the operating system's keychain: the interface cannot read them back.")
            : L("Su questo sistema non c'è un portachiavi: i valori restano solo in memoria fino alla chiusura dell'app, mai su disco.", "This system has no keychain: values stay only in memory until the app closes, never on disk.")}
        </p>
        {d.env.map((e, i) => (
          <div key={i} className="mb-2 flex flex-wrap gap-2">
            <input className="inp min-w-40 flex-1 font-mono text-xs" value={e.name} spellCheck={false} aria-label={L("Nome della variabile", "Variable name")} placeholder="API_TOKEN" onChange={(ev) => setEnv(i, { name: ev.target.value })} />
            <input className="inp min-w-40 flex-1" type="password" autoComplete="off" value={e.value} aria-label={L("Valore della variabile", "Variable value")} placeholder={e.stored ? L("Valore salvato: lascia vuoto per tenerlo", "Stored value: leave empty to keep it") : L("Valore", "Value")} onChange={(ev) => setEnv(i, { value: ev.target.value })} />
            <button type="button" className="btn ghost" onClick={() => setD({ ...d, env: d.env.filter((_, x) => x !== i) })} aria-label={L("Rimuovi la variabile", "Remove the variable")}><X size={15} aria-hidden="true" /></button>
          </div>
        ))}
        <button type="button" className="btn ghost" onClick={() => setD({ ...d, env: [...d.env, { name: "", value: "", stored: false }] })}><Plus size={15} aria-hidden="true" />{L("Aggiungi una variabile", "Add a variable")}</button>
      </div>
      {error ? <div className="warnbox" role="alert">{L(...error)}</div> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn" disabled={saving || !d.name.trim() || !d.command.trim()}>{L("Salva", "Save")}</button>
        <button type="button" className="btn ghost" onClick={onDone}>{L("Annulla", "Cancel")}</button>
      </div>
      <p className="text-xs text-muted-foreground">{L("Salvare non avvia nulla. Se modifichi un server in esecuzione, viene fermato.", "Saving starts nothing. Changing a running server stops it.")}</p>
    </form>
  );
}

function McpSection() {
  const app = useApp();
  const { L } = useI18n();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [removing, setRemoving] = useState<McpServerView | null>(null);
  const mcp = app.bridge?.mcp;
  const run = async (id: string, action: () => Promise<unknown>) => {
    setPending(id);
    try {
      await action();
    } catch (failure) {
      toast.error(L(...mcpErrorText(errorCode(failure))));
    } finally {
      setPending(null);
      await app.refreshMcp();
    }
  };
  return (
    <section className="card" aria-labelledby="ag-mcp">
      <h3 id="ag-mcp"><Wrench size={17} aria-hidden="true" />{L("Server MCP per la Chat", "MCP servers for Chat")}</h3>
      <div className="sub">{L("Programmi che aggiungi tu e che danno strumenti al modello. myLai non ne installa nessuno.", "Programs you add yourself that give tools to the model. myLai installs none.")}</div>
      <div className="infobox mb-3">
        <div className="mb-1 flex items-center gap-2 font-medium"><ShieldCheck size={15} aria-hidden="true" />{L("Come myLai ti protegge", "How myLai protects you")}</div>
        <ul className="list-disc space-y-1 ps-5 text-xs">
          <li>{L("Un programma parte solo dopo che hai confermato in una finestra di myLai che mostra programma e argomenti. Questa pagina non può avviarlo da sola.", "A program starts only after you confirm in a myLai window that shows the program and its arguments. This page cannot start it by itself.")}</li>
          <li>{L("Nessuna shell: il comando non viene interpretato, viene eseguito il programma con gli argomenti che vedi.", "No shell: the command is not interpreted; the program runs with the arguments you see.")}</li>
          <li>{L("Ogni uso di uno strumento ti viene chiesto, ogni volta, con tutti i parametri. Non esiste «consenti sempre».", "Every use of a tool is asked, every time, with all its parameters. There is no \"always allow\".")}</li>
          <li>{L("Il testo di un documento allegato o il risultato di uno strumento non possono autorizzare una chiamata: conta solo il tuo clic.", "The text of an attached document or the result of a tool cannot authorise a call: only your click counts.")}</li>
          <li>{L("Chiavi e token sono cifrati; i programmi vengono chiusi quando esci da myLai.", "Keys and tokens are encrypted; programs are closed when you quit myLai.")}</li>
          <li>{L("Un server MCP gira con i tuoi permessi: aggiungi solo programmi di cui ti fidi.", "An MCP server runs with your permissions: add only programs you trust.")}</li>
        </ul>
      </div>
      {!mcp ? <div className="warnbox">{L("I server MCP funzionano solo nell'app desktop: da una pagina web non si possono avviare programmi.", "MCP servers work only in the desktop app: a web page cannot start programs.")}</div> : (
        <>
          {app.cfg.mode !== "live" ? <div className="warnbox mb-3">{L("Gli strumenti vengono offerti al modello solo con il Motore reale: nella simulazione non vengono usati.", "Tools are offered to the model only with the Real engine: the simulation does not use them.")}</div> : null}
          {!app.mcpServers.length && !editing ? <p className="mb-3 text-sm text-muted-foreground">{L("Nessun server aggiunto.", "No server added.")}</p> : null}
          <div className="space-y-3">
            {app.mcpServers.map((server) => (
              <div key={server.id} className="mcp-row">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="min-w-0 flex-1 truncate">{server.name}</b>
                  <span className={"badge" + (server.running ? " ok" : "")}>{server.running ? L("In esecuzione", "Running") : server.starting || pending === server.id ? L("In attesa della tua conferma…", "Waiting for your confirmation…") : L("Fermo", "Stopped")}</span>
                </div>
                <div className="cmdbox mt-2" aria-label={L("Programma e argomenti", "Program and arguments")}>{[server.command, ...server.args.map((arg) => "  " + JSON.stringify(arg))].join("\n")}</div>
                {server.cwd ? <p className="mt-1 text-xs text-muted-foreground">{L("Cartella:", "Folder:")} {server.cwd}</p> : null}
                {server.env.length ? <p className="mt-1 text-xs text-muted-foreground">{L("Variabili:", "Variables:")} {server.env.map((e) => e.name + (e.set ? "" : L(" (senza valore)", " (no value)"))).join(", ")}</p> : null}
                {server.running ? (
                  <div className="mt-2 text-xs">
                    <div className="mb-1 text-muted-foreground">{L(`${server.tools.length} strumenti offerti al modello nella Chat:`, `${server.tools.length} tools offered to the model in Chat:`)}</div>
                    <ul className="space-y-1">{server.tools.map((tool) => <li key={tool.name}><b>{tool.name}</b>{tool.description ? <span className="text-muted-foreground"> — {tool.description.slice(0, 160)}</span> : null}</li>)}</ul>
                  </div>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  {server.running
                    ? <button type="button" className="btn ghost" disabled={pending !== null} onClick={() => void run(server.id, () => mcp.stop(server.id))}><Square size={14} aria-hidden="true" />{L("Ferma", "Stop")}</button>
                    : <button type="button" className="btn" disabled={pending !== null} onClick={() => void run(server.id, () => mcp.start(server.id))}><Play size={14} aria-hidden="true" />{L("Avvia…", "Start…")}</button>}
                  <button type="button" className="btn ghost" disabled={pending !== null} onClick={() => setEditing(draftOf(server))}><Pencil size={14} aria-hidden="true" />{L("Modifica", "Edit")}</button>
                  <button type="button" className="btn ghost" disabled={pending !== null} onClick={() => setRemoving(server)}><Trash2 size={14} aria-hidden="true" />{L("Elimina", "Delete")}</button>
                </div>
              </div>
            ))}
          </div>
          {editing ? <McpForm key={editing.id ?? "new"} draft={editing} onDone={() => setEditing(null)} /> : <button type="button" className="btn mt-3" onClick={() => setEditing(emptyDraft())}><Plus size={15} aria-hidden="true" />{L("Aggiungi un server MCP", "Add an MCP server")}</button>}
        </>
      )}
      <AlertDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{L("Eliminare questo server MCP?", "Delete this MCP server?")}</AlertDialogTitle>
            <AlertDialogDescription>{L(`«${removing?.name ?? ""}» viene fermato e rimosso da myLai, insieme ai valori cifrati delle sue variabili. Il programma resta sul computer.`, `"${removing?.name ?? ""}" is stopped and removed from myLai, together with the encrypted values of its variables. The program stays on the computer.`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{L("Annulla", "Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const target = removing; setRemoving(null); if (target && mcp) void run(target.id, () => mcp.remove(target.id)); }}>{L("Elimina", "Delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

// ---------------------------------------------------------------- the page
export function AgentsView() {
  const app = useApp();
  const { L, t } = useI18n();
  const agents = app.bridge?.agents;
  const base = app.cfg.liveBase;
  const live = app.cfg.mode === "live";
  const [status, setStatus] = useState<AgentsStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const refresh = useCallback(async () => {
    if (!agents) return;
    setChecking(true);
    try {
      setStatus(await agents.status({ base }));
    } catch {
      setStatus(null);
    } finally {
      setChecking(false);
    }
  }, [agents, base]);
  useEffect(() => {
    void refresh();
  }, [refresh, app.running, app.apiModel]);

  const act = async (name: string, action: () => Promise<Text | null>) => {
    setBusy(name);
    try {
      const done = await action();
      if (done) toast.success(L(...done));
    } catch (failure) {
      toast.error(L(...agentErrorText(errorCode(failure))));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const root = engineRoot(base);
  // In the desktop app the model comes from the engine itself; in the preview from the running session.
  const model = status?.engine.model ?? (live && app.running ? app.apiModel : "");
  const engine = status?.engine;
  const engineBlock: Text | null = !live ? ["Scegli Motore reale nella pagina Inferenza: la simulazione non può servire un agente.", "Choose Real engine on the Inference page: the simulation cannot serve an agent."]
    : !root ? agentErrorText("agent-not-local")
    : engine && !engine.ok ? agentErrorText("agent-engine-off")
    : !engine && !(app.running && model) ? agentErrorText("agent-engine-off") : null;

  const claudeBlock: Text | null = engineBlock ?? (!status ? null
    : !status.engine.anthropic ? agentErrorText("agent-no-anthropic")
    : !status.claude.installed ? ["Claude Code non è installato su questo computer (il comando claude non è nel PATH).", "Claude Code is not installed on this computer (the claude command is not on the PATH)."]
    : status.claude.overrides.length ? [`Il file di impostazioni di Claude Code imposta già ${status.claude.overrides.join(", ")}: ha la precedenza sulle variabili, quindi il collegamento non avrebbe effetto. myLai non modifica quel file: togli tu quelle voci, se vuoi usare il motore locale.`, `Claude Code's settings file already sets ${status.claude.overrides.join(", ")}: it wins over the variables, so the connection would have no effect. myLai does not change that file: remove those entries yourself if you want to use the local engine.`]
    : !status.terminal ? agentErrorText("no-terminal") : null);
  const clineBlock: Text | null = engineBlock ?? (!status ? null : !status.cline.supported ? agentErrorText("cline-unknown-format") : null);
  const commands = root && model ? claudeCommands(root, model) : null;
  const staleModel = Boolean(status?.cline.connected && status.engine.model && status.cline.model !== status.engine.model);

  return (
    <div className="col">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="head min-w-0">
          <h1>{t("nav.agents")}</h1>
          <p>{L("Collega Claude Code e Cline al motore locale e dai strumenti MCP alla Chat. Tutto resta su questo computer.", "Connect Claude Code and Cline to the local engine and give MCP tools to Chat. Everything stays on this computer.")}</p>
        </div>
        {agents ? <button type="button" className="btn ghost shrink-0" disabled={checking} onClick={() => void refresh()}><RefreshCw size={15} aria-hidden="true" />{L("Ricontrolla", "Check again")}</button> : null}
      </div>

      <section className="card" aria-labelledby="ag-engine">
        <h3 id="ag-engine"><Plug size={17} aria-hidden="true" />{L("Motore locale", "Local engine")}</h3>
        <dl className="kv mt-2">
          <dt>{L("Indirizzo", "Address")}</dt><dd>{live ? base : L("Simulazione", "Simulation")}</dd>
          <dt>{L("Modello servito", "Model served")}</dt><dd>{model || L("nessuno", "none")}</dd>
          <dt>{L("API per Cline (formato OpenAI)", "API for Cline (OpenAI format)")}</dt><dd>{engineBlock ? L("non disponibile", "not available") : "/v1/chat/completions"}</dd>
          <dt>{L("API per Claude Code (formato Anthropic)", "API for Claude Code (Anthropic format)")}</dt><dd>{engineBlock ? L("non disponibile", "not available") : !status ? L("verificabile solo nell'app desktop", "can be checked only in the desktop app") : status.engine.anthropic ? L("/v1/messages: risponde", "/v1/messages: answers") : L("/v1/messages: non risponde", "/v1/messages: does not answer")}</dd>
        </dl>
        {engineBlock ? <div className="warnbox mt-3">{L(...engineBlock)} <Link to="/" search={{ view: "inference" }} className="underline">{L("Vai a Inferenza", "Go to Inference")}</Link></div> : null}
        {!agents ? <div className="infobox mt-3">{L("Nell'anteprima del browser il collegamento con un clic non c'è: qui sotto trovi i comandi da usare a mano. Nell'app desktop myLai apre il terminale per te.", "In the browser preview there is no one-click connection: below are the commands to use by hand. In the desktop app myLai opens the terminal for you.")}</div> : null}
      </section>

      <div className="agent-grid">
        <section className="card" aria-labelledby="ag-claude">
          <h3 id="ag-claude">Claude Code <span className={"badge" + (agents && status && !claudeBlock ? " ok" : "")}>{!agents ? L("Solo a mano", "By hand only") : !status ? "…" : claudeBlock ? L("Non disponibile", "Not available") : L("Pronto", "Ready")}</span></h3>
          <div className="sub">{L("Si apre in un terminale, nella cartella che scegli, già puntato sul motore locale.", "It opens in a terminal, in the folder you choose, already pointed at the local engine.")}</div>
          <p className="text-xs text-muted-foreground">
            {L("myLai non scrive nulla nella configurazione di Claude Code: imposta le variabili solo per quella finestra. Chiusa la finestra, Claude Code torna com'era.", "myLai writes nothing to Claude Code's configuration: it sets the variables for that window only. Once the window is closed, Claude Code is as it was.")}
          </p>
          {agents && claudeBlock && claudeBlock !== engineBlock ? <div className="warnbox mt-3">{L(...claudeBlock)}{status && !status.claude.installed ? <> <ExtLink href={CLAUDE_INSTALL}>{L("Come installarlo", "How to install it")}</ExtLink></> : null}</div> : null}
          {agents ? (
            <button type="button" className="btn mt-3" disabled={busy !== null || !status || claudeBlock !== null}
              onClick={() => void act("claude", async () => {
                const out = await agents.launchClaude({ base });
                return out.launched ? [`Terminale aperto in ${out.dir} con il modello ${out.model}.`, `Terminal opened in ${out.dir} with the model ${out.model}.`] : null;
              })}>
              <FolderOpen size={15} aria-hidden="true" />{L("Apri Claude Code in una cartella…", "Open Claude Code in a folder…")}
            </button>
          ) : null}
          <div className="infobox mt-3 text-xs">{L("Claude Code invia al modello istruzioni lunghe e molti strumenti: serve un modello che sappia usare gli strumenti e un contesto ampio. Con modelli piccoli può rispondere male, lentamente o dare errore.", "Claude Code sends the model long instructions and many tools: it needs a model that can use tools and a large context. With small models it may answer badly, slowly or fail.")}</div>
          {commands ? (
            <>
              <Command label={L("A mano, in macOS o Linux (vale per questo solo comando):", "By hand, on macOS or Linux (applies to this one command):")} text={commands.posix} />
              <Command label={L("A mano, in Windows PowerShell (vale finché resta aperta quella finestra):", "By hand, in Windows PowerShell (applies while that window stays open):")} text={commands.powershell} />
            </>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground"><ExtLink href={CLAUDE_DOCS}>{L("Documentazione di Claude Code su indirizzo e variabili", "Claude Code documentation on address and variables")}</ExtLink></p>
        </section>

        <section className="card" aria-labelledby="ag-cline">
          <h3 id="ag-cline">Cline <span className={"badge" + (status?.cline.connected && !staleModel ? " ok" : "")}>{!agents ? L("Solo a mano", "By hand only") : !status ? "…" : clineBlock ? L("Non disponibile", "Not available") : status.cline.connected ? (staleModel ? L("Collegato a un altro modello", "Connected to another model") : L("Collegato", "Connected")) : L("Non collegato", "Not connected")}</span></h3>
          <div className="sub">{L("Cline legge il motore da un suo file di configurazione: per collegarlo va modificato.", "Cline reads the engine from its own configuration file: connecting means changing it.")}</div>
          <p className="text-xs text-muted-foreground">
            {L("Prima di scrivere, myLai ti mostra il file e cosa cambia e ti chiede conferma. Tiene una copia del file com'era e la puoi ripristinare da qui.", "Before writing, myLai shows you the file and what changes and asks you to confirm. It keeps a copy of the file as it was, which you can restore from here.")}
          </p>
          {status ? <p className="mt-2 text-xs text-muted-foreground">{L("File:", "File:")} <span className="break-all">{status.cline.file}</span>{status.cline.exists ? "" : L(" (non esiste ancora)", " (it does not exist yet)")}</p> : null}
          {agents && clineBlock && clineBlock !== engineBlock ? <div className="warnbox mt-3">{L(...clineBlock)}</div> : null}
          {staleModel ? <div className="warnbox mt-3">{L(`Il file indica il modello ${status?.cline.model}, ma il motore ora serve ${status?.engine.model}: aggiorna il collegamento.`, `The file names the model ${status?.cline.model}, but the engine now serves ${status?.engine.model}: update the connection.`)}</div> : null}
          {status && !status.cline.installed ? <p className="mt-2 text-xs text-muted-foreground">{L("Cline da terminale non è installato (il comando cline non è nel PATH).", "Cline for the terminal is not installed (the cline command is not on the PATH).")} <ExtLink href={CLINE_INSTALL}>{L("Come installarlo", "How to install it")}</ExtLink></p> : null}
          {agents ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={busy !== null || !status || clineBlock !== null}
                onClick={() => void act("cline", async () => {
                  const out = await agents.connectCline({ base });
                  return out.changed ? [`Cline ora usa il motore locale con il modello ${out.model}.`, `Cline now uses the local engine with the model ${out.model}.`] : null;
                })}>
                <Plug size={15} aria-hidden="true" />{status?.cline.connected ? L("Aggiorna il collegamento…", "Update the connection…") : L("Collega Cline…", "Connect Cline…")}
              </button>
              {status?.cline.connected && status.cline.installed && status.terminal && !clineBlock && !staleModel ? (
                <button type="button" className="btn ghost" disabled={busy !== null}
                  onClick={() => void act("cline-open", async () => {
                    const out = await agents.launchCline({ base });
                    return out.launched ? [`Terminale aperto in ${out.dir}.`, `Terminal opened in ${out.dir}.`] : null;
                  })}>
                  <FolderOpen size={15} aria-hidden="true" />{L("Apri Cline in una cartella…", "Open Cline in a folder…")}
                </button>
              ) : null}
              {status?.cline.restore ? (
                <button type="button" className="btn ghost" disabled={busy !== null}
                  onClick={() => void act("cline-restore", async () => {
                    const out = await agents.restoreCline();
                    return out.restored ? ["Configurazione di Cline ripristinata com'era prima.", "Cline's configuration restored as it was before."] : null;
                  })}>
                  <RotateCcw size={15} aria-hidden="true" />{L("Ripristina la configurazione di prima…", "Restore the previous configuration…")}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="infobox mt-3 text-xs">
            {L("La documentazione di Cline dice che questo file vale per tutte le sue app. myLai l'ha provato con Cline da terminale; nell'estensione per l'editor, se non lo rileva, scegli il provider «OpenAI Compatible» e inserisci questi valori:", "Cline's documentation says this file applies to all its apps. myLai tried it with Cline for the terminal; in the editor extension, if it is not picked up, choose the \"OpenAI Compatible\" provider and enter these values:")}
            <dl className="kv mt-2">
              <dt>Base URL</dt><dd>{root ? root + "/v1" : "—"}</dd>
              <dt>API key</dt><dd>{LOCAL_KEY} {L("(il motore locale non usa chiavi: basta un valore qualsiasi)", "(the local engine uses no key: any value will do)")}</dd>
              <dt>Model ID</dt><dd>{model || "—"}</dd>
            </dl>
          </div>
          {root && model ? <Command label={L("A mano, da terminale (modifica lo stesso file, senza copia di sicurezza):", "By hand, from a terminal (it changes the same file, with no safety copy):")} text={clineCommand(root + "/v1", model)} /> : null}
          <p className="mt-3 text-xs text-muted-foreground"><ExtLink href={CLINE_DOCS}>{L("Documentazione di Cline sulla configurazione", "Cline documentation on configuration")}</ExtLink></p>
        </section>
      </div>

      <McpSection />
    </div>
  );
}
