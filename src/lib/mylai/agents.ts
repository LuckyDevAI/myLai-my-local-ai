/**
 * Connecting coding agents to the local engine: what is set, and the commands to do it by hand.
 * Checked against Claude Code's documentation (llm-gateway-connect, env-vars) and Cline CLI 3.0.77.
 * The desktop app applies the same values in electron/lib/agents.cjs (a test compares the two).
 */
export const LOCAL_KEY = "mylai-local";
export const CLAUDE_DOCS = "https://code.claude.com/docs/en/llm-gateway-connect";
export const CLAUDE_INSTALL = "https://code.claude.com/docs/en/setup";
export const CLINE_DOCS = "https://docs.cline.bot/cli/configuration";
export const CLINE_INSTALL = "https://docs.cline.bot/cli/installation";

/** `http://127.0.0.1:8000/v1` → `http://127.0.0.1:8000`. Null when the address is not on this computer. */
export function engineRoot(base: string): string | null {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash) return null;
  return url.pathname.replace(/\/+$/, "") === "/v1" ? url.origin : null;
}

export const claudeEnv = (root: string, model: string): Record<string, string> => ({
  ANTHROPIC_BASE_URL: root,
  ANTHROPIC_AUTH_TOKEN: LOCAL_KEY,
  ANTHROPIC_MODEL: model,
  ANTHROPIC_DEFAULT_OPUS_MODEL: model,
  ANTHROPIC_DEFAULT_SONNET_MODEL: model,
  ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
  CLAUDE_CODE_SUBAGENT_MODEL: model,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  API_FORCE_IDLE_TIMEOUT: "0",
});

const sh = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
const ps = (value: string) => "'" + value.replace(/'/g, "''") + "'";

/** The same connection typed by hand. The first form sets the variables for that one command only. */
export function claudeCommands(root: string, model: string): { posix: string; powershell: string } {
  const env = Object.entries(claudeEnv(root, model));
  return {
    posix: env.map(([name, value]) => `${name}=${sh(value)}`).join(" ") + " claude",
    powershell: env.map(([name, value]) => `$env:${name} = ${ps(value)}`).join("; ") + "; claude",
  };
}

export const clineCommand = (v1: string, model: string) => `cline auth -p openai-compatible -k ${sh(LOCAL_KEY)} -m ${sh(model)} -b ${sh(v1)}`;

/** Why a connection was not made: [Italian, English]. */
export function agentErrorText(code: string): [string, string] {
  const at = code.indexOf(":");
  const key = at < 0 ? code : code.slice(0, at).trim();
  // After the colon: the files and entries found by the desktop app, as `file (entry, entry); file (entry)`.
  const tail = at < 0 ? "" : code.slice(at + 1).trim();
  switch (key) {
    case "agent-not-local": return ["Il collegamento con un clic vale solo per un motore su questo computer (http://127.0.0.1…/v1).", "One-click connection works only with an engine on this computer (http://127.0.0.1…/v1)."];
    case "agent-engine-off": return ["Il motore non risponde: avvialo dalla pagina Inferenza.", "The engine does not answer: start it from the Inference page."];
    case "agent-no-anthropic": return ["Questo motore non offre l'API in formato Anthropic (/v1/messages) che Claude Code richiede.", "This engine does not offer the Anthropic-format API (/v1/messages) that Claude Code needs."];
    case "agent-not-installed": return ["Il programma non è installato su questo computer, o non è nel PATH.", "The program is not installed on this computer, or it is not on the PATH."];
    case "agent-overridden": return [
      "Claude Code non viene avviato: le sue impostazioni fissano già indirizzo, chiavi, provider o header, e hanno la precedenza sulle variabili della finestra" + (tail ? ". File e voci: " + tail + "." : ".") + " myLai non modifica questi file: togli tu quelle voci, oppure scegli un'altra cartella.",
      "Claude Code is not started: its settings already fix an address, keys, a provider or headers, and they win over the variables of the window" + (tail ? ". Files and entries: " + tail + "." : ".") + " myLai does not change these files: remove those entries yourself, or choose another folder.",
    ];
    case "agent-settings-unreadable": return [
      "Claude Code non viene avviato: un file di impostazioni che Claude Code legge non si può leggere o non è valido, quindi non posso sapere dove porterebbe la sessione" + (tail ? ". File: " + tail + "." : ".") + " Correggilo o rimuovilo, poi riprova.",
      "Claude Code is not started: a settings file that Claude Code reads cannot be read or is not valid, so there is no way to know where it would take the session" + (tail ? ". File: " + tail + "." : ".") + " Fix or remove it, then try again.",
    ];
    case "agent-not-connected": return ["Cline non è ancora collegato al motore locale.", "Cline is not connected to the local engine yet."];
    case "no-terminal": return ["Non ho trovato un terminale da aprire. Copia il comando e incollalo in un terminale.", "No terminal to open was found. Copy the command and paste it into a terminal."];
    case "cline-unknown-format": return ["Il file di configurazione di Cline ha un formato che myLai non conosce: non lo modifico. Usa il comando qui sotto.", "Cline's configuration file has a format myLai does not know: it is left untouched. Use the command below."];
    case "cline-no-backup": return ["Non c'è una copia da ripristinare.", "There is no copy to restore."];
    default: return ["Operazione non riuscita: " + code, "The operation failed: " + code];
  }
}
