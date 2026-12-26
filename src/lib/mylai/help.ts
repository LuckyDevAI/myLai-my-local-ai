import { CORE } from "@/lib/i18n";

export const FAQ_IDS = ["what", "account", "models", "python", "train", "updates"] as const;

export const COLIBRI_GUIDE_URL = "https://justvugg.github.io/colibri/";

/** Curated instructions, not the remote site's live text. No benchmark promises. */
export const HELP_GUIDE = [
  {
    id: "start", keywords: /funzion|iniz|primi passi|avvi|start|work|begin|tutorial|guida|guide/i,
    itTitle: "Come iniziare con myLai", enTitle: "Getting started with myLai",
    it: "1. Nell'app desktop completa la configurazione iniziale di motore e Python.\n2. Apri l'Hub dei modelli: myLai misura il computer e mostra i modelli adatti. Scaricane uno.\n3. In Inferenza → Configura scegli Motore reale e il modello scaricato, poi premi Avvia il motore.\n4. Apri Chat, scrivi un messaggio e premi Invia (oppure Invio; Maiusc+Invio va a capo). Copia sotto la risposta ne copia il testo; Ferma interrompe la generazione.\n5. Dal menu a ingranaggio puoi scegliere lingue e temi o Rivedi il tutorial. Nell'anteprima del browser non si installa né si avvia il motore locale: usa l'app desktop o la simulazione dichiarata.",
    en: "1. In the desktop app complete the initial engine and Python setup.\n2. Open the Model hub: myLai measures your computer and shows suitable models. Download one.\n3. In Inference → Configure choose Real engine and the downloaded model, then press Start the engine.\n4. Open Chat, write a message and press Send (or Enter; Shift+Enter adds a line). Copy below an answer copies its text; Stop interrupts generation.\n5. Use the gear menu for languages, themes or Replay tutorial. The browser preview cannot install or start the local engine: use the desktop app or the explicitly labelled simulation.",
  },
  {
    id: "memory", keywords: /\b(?:vram\b|ram\b|ssd\b|memori|gerarch|hierarch|expert|esperti|veloc|speed|lent|slow)/i,
    itTitle: "Come colibri usa GPU, RAM e SSD", enTitle: "How colibri uses GPU, RAM and SSD",
    it: "colibri coordina scheda grafica, processore, RAM e disco. I pesi che entrano nella memoria restano in VRAM e RAM; soltanto la parte che non entra viene letta dall'SSD. Nei modelli con expert, il router sceglie gli expert necessari per ciascun token e il motore sovrappone letture e calcolo. CUDA, Vulkan, Metal o sola CPU dipendono dal computer e dal supporto installato. Un modello più grande della memoria può essere più lento: le velocità del sito colibri sono benchmark di altre macchine, non promesse per la tua. Rimisura l'hardware nelle Impostazioni e confronta le stime nell'Hub.",
    en: "colibri coordinates the graphics card, processor, RAM and disk. Weights that fit stay in VRAM and RAM; only the part that does not fit is read from the SSD. For expert models the router selects the experts needed for each token, and the engine overlaps reads and computation. CUDA, Vulkan, Metal or CPU-only operation depend on your machine and installed support. A model larger than memory may be slower: speeds on the colibri site are benchmarks of other machines, not promises for yours. Measure the hardware again in Settings and compare the Hub estimates.",
  },
  {
    id: "agents", keywords: /claude|cline|\bmcp\b|agent|strument|\btools?\b/i,
    itTitle: "Agenti: Claude Code, Cline e strumenti MCP", enTitle: "Agents: Claude Code, Cline and MCP tools",
    it: "Nella pagina Agenti dell'app desktop colleghi al motore locale i programmi che scrivono codice.\n1. Claude Code: premi Apri Claude Code in una cartella. myLai apre un terminale con le variabili che lo puntano al motore locale, valide solo per quella finestra: non scrive nulla nella configurazione di Claude Code. Serve un modello che sappia usare gli strumenti e un contesto ampio.\n2. Cline: premi Collega Cline. myLai ti mostra il file e cosa cambia, chiede conferma, tiene una copia del file com'era e la puoi ripristinare.\n3. Server MCP: aggiungi tu i programmi che danno strumenti alla Chat (myLai non ne installa nessuno). Un programma parte solo dopo la tua conferma in una finestra di myLai che mostra programma e argomenti, senza shell. Ogni uso di uno strumento ti viene chiesto ogni volta, con i parametri in vista: né un documento allegato né il risultato di uno strumento possono autorizzarlo. Chiavi e token sono cifrati; alla chiusura di myLai i programmi vengono fermati.\nSe un collegamento non può funzionare (motore fermo, programma non installato, motore senza API in formato Anthropic), la pagina lo dice invece di mostrarlo pronto.",
    en: "On the Agents page of the desktop app you connect coding programs to the local engine.\n1. Claude Code: press Open Claude Code in a folder. myLai opens a terminal with the variables that point it at the local engine, valid for that window only: it writes nothing to Claude Code's configuration. It needs a model that can use tools and a large context.\n2. Cline: press Connect Cline. myLai shows you the file and what changes, asks you to confirm, keeps a copy of the file as it was and lets you restore it.\n3. MCP servers: you add the programs that give tools to Chat yourself (myLai installs none). A program starts only after you confirm in a myLai window that shows the program and its arguments, with no shell. Every use of a tool is asked every time, with its parameters in view: neither an attached document nor a tool result can authorise it. Keys and tokens are encrypted; when myLai closes, the programs are stopped.\nWhen a connection cannot work (engine stopped, program not installed, engine without the Anthropic-format API), the page says so instead of showing it as ready.",
  },
  {
    id: "guided", keywords: /guidat|guided|prima e dopo|before and after|adattatore|adapter|addestra il tuo|train your/i,
    itTitle: "Addestra il tuo modello: percorso guidato", enTitle: "Train your model: guided path",
    it: "In Addestra apri la scheda Percorso guidato.\n1. Documenti: scegli PDF, Word (.docx), TXT o MD. Il testo viene estratto su questo computer.\n2. Esempi: fai scrivere domande e risposte al modello locale (serve il motore avviato con un modello vero; ogni esempio resta marcato «Scritto dal modello locale»), usa i passaggi così come sono, oppure scrivi a mano. Leggi, correggi o elimina ogni esempio. Alcuni restano fuori dall'addestramento: servono per il confronto.\n3. Addestra: serve il servizio di addestramento con la sua chiave. In simulazione nessun peso viene addestrato.\n4. Prima e dopo: le stesse domande, mai viste in addestramento, al modello di base e a quello addestrato, affiancate. Le risposte arrivano dal servizio di addestramento. Dopo una simulazione non c'è confronto: myLai non mostra risposte inventate, serve il servizio su un computer con GPU.\nL'addestramento insegna stile e formato. Per citare fatti precisi dei documenti è più affidabile allegarli nella Chat.",
    en: "In Train open the Guided path tab.\n1. Documents: choose PDF, Word (.docx), TXT or MD files. The text is extracted on this computer.\n2. Examples: let the local model write questions and answers (the engine must be running with a real model; every example stays marked \"Written by the local model\"), use the passages as they are, or write by hand. Read, correct or delete every example. Some stay out of training: they are for the comparison.\n3. Train: this needs the training service and its key. In simulation no weights are trained.\n4. Before and after: the same questions, never seen in training, to the base model and to the trained one, side by side. The answers come from the training service. After a simulation there is no comparison: myLai does not show made-up answers, it needs the service on a computer with a GPU.\nTraining teaches a style and a format. To quote precise facts from your documents, attaching them in Chat is more reliable.",
  },
  {
    id: "connection", keywords: /\b(?:api\b|colleg|connett|indirizzo|localhost|127\.0|serve\b|server\b|connect|address)/i,
    itTitle: "Collegare un motore già avviato", enTitle: "Connect an already running engine",
    it: "myLai usa l'API compatibile OpenAI di colibri, normalmente http://127.0.0.1:8000/v1. Se gestisci colibri separatamente, avvialo con coli serve, imposta l'indirizzo in Inferenza e poi Avvia il motore per collegarti. Il server deve essere raggiungibile dalla macchina che esegue myLai. Se non risponde, controlla indirizzo, porta, modello caricato e Log. colibri offre anche strumenti CLI e altre API; non significa che tutte le funzioni del suo sito siano già presenti nella Chat di myLai.",
    en: "myLai uses colibri's OpenAI-compatible API, normally http://127.0.0.1:8000/v1. If you manage colibri separately, run coli serve, set the address in Inference, then press Start the engine to connect. The server must be reachable from the machine running myLai. If it does not respond, check the address, port, loaded model and Logs. colibri also offers CLI tools and other APIs; this does not mean every feature on its site is already included in myLai Chat.",
  },
  {
    id: "privacy", keywords: /\b(?:priv|offline|internet|dati\b|data\b|sicurez|security|account|abbon|payment)/i,
    itTitle: "Privacy e utilizzo offline", enTitle: "Privacy and offline use",
    it: "myLai è gratuita, open source e senza account o pagamenti. Con il motore sul tuo computer, le risposte sono generate in locale. Internet serve per scaricare motore, modelli e aggiornamenti; dopo il download puoi chattare offline. Se configuri volontariamente un motore o trainer remoto, i contenuti necessari vengono inviati a quell'indirizzo. Segnala un problema apre una issue pubblica su GitHub: non includere dati personali o token. Ogni modello conserva la licenza dei suoi autori.",
    en: "myLai is free, open source and has no accounts or payments. With the engine on your computer, answers are generated locally. Internet is needed to download the engine, models and updates; after downloading you can chat offline. If you deliberately configure a remote engine or trainer, the required content is sent to that address. Report a problem opens a public GitHub issue: do not include personal data or tokens. Each model retains its authors' licence.",
  },
  {
    id: "training", keywords: /addestr|train|dataset|lora|qlora|epoch/i,
    itTitle: "Addestramento reale o simulazione", enTitle: "Real training or simulation",
    it: "Apri Addestra → Configura. Scegli modello e LoRA/QLoRA, carica un dataset CSV, JSONL, JSON, TXT o MD, verifica l'anteprima e imposta contesto, tasso di apprendimento e step o epoche. Puoi caricare o salvare la configurazione YAML. Run attuale mostra l'avanzamento e Ferma interrompe il job. Il motore colibri genera risposte: l'addestramento reale richiede il servizio trainer separato configurato in myLai. Senza quel servizio il run è una simulazione dichiarata e non modifica un modello reale.",
    en: "Open Train → Configure. Choose a model and LoRA/QLoRA, load a CSV, JSONL, JSON, TXT or MD dataset, check the preview and set context, learning rate and steps or epochs. You can load or save YAML configuration. Current run shows progress and Stop interrupts the job. colibri generates answers: real training requires the separate trainer service configured in myLai. Without that service the run is an explicitly labelled simulation and does not modify a real model.",
  },
  {
    id: "updates", keywords: /aggiorn|update|version|download|install|python/i,
    itTitle: "Installazione e aggiornamenti", enTitle: "Installation and updates",
    it: "myLai è un'app desktop per Windows, macOS e Linux. Le versioni si scaricano dalla pagina release del repository myLai. In Impostazioni scegli aggiornamenti automatici o Li scarico io, poi Controlla ora. Gli aggiornamenti di colibri sono separati: Controlla aggiornamenti del motore e, quando disponibile, Aggiorna il motore con il motore fermo. I download del motore vengono verificati con SHA-256. Se Python manca, myLai propone di aggiungerlo; le Impostazioni ne mostrano lo stato.",
    en: "myLai is a desktop app for Windows, macOS and Linux. Downloads come from the myLai repository's release page. In Settings choose automatic updates or I download them, then Check now. colibri updates are separate: Check engine updates and, when available, Update the engine while it is stopped. Engine downloads are verified with SHA-256. If Python is missing, myLai offers to add it; Settings shows its status.",
  },
] as const;

export function guideAnswer(question: string, lang: string): string | null {
  const normalized = question.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  // Specific topics take precedence over generic words such as "funziona".
  const topic = HELP_GUIDE.slice(1).find((item) => item.keywords.test(normalized)) ?? (HELP_GUIDE[0].keywords.test(normalized) ? HELP_GUIDE[0] : null);
  return topic ? (lang === "it" ? topic.it : topic.en) : null;
}

export function guideContext(lang: string): string {
  return HELP_GUIDE.map((item) => `${lang === "it" ? item.itTitle : item.enTitle}\n${lang === "it" ? item.it : item.en}`).join("\n\n");
}

const words = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);

/** The frequent question that best matches `question`, searched in the user's language, English and Italian. */
export function matchFaq(question: string, lang: string): (typeof FAQ_IDS)[number] | null {
  const asked = new Set(words(question));
  if (!asked.size) return null;
  let best: { id: (typeof FAQ_IDS)[number]; score: number } | null = null;
  for (const id of FAQ_IDS) {
    let score = 0;
    for (const code of new Set([lang, "en", "it"])) {
      const dict = CORE[code];
      if (!dict) continue;
      const q = new Set(words(dict[`faq.${id}.q`] ?? ""));
      const a = new Set(words(dict[`faq.${id}.a`] ?? ""));
      let s = 0;
      for (const w of asked) s += q.has(w) ? 2 : a.has(w) ? 1 : 0;
      score = Math.max(score, s);
    }
    if (!best || score > best.score) best = { id, score };
  }
  return best && best.score >= 2 ? best.id : null;
}

/** A prefilled public issue on the project's GitHub page: no email address is involved. */
export function issueUrl(repo: { owner: string; repo: string }, category: string, subject: string, message: string, context: string): string {
  const body = `${message.trim()}\n\n---\n${context}`;
  const params = new URLSearchParams({ title: subject.trim(), body, labels: category });
  return `https://github.com/${repo.owner}/${repo.repo}/issues/new?${params.toString()}`;
}
