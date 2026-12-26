<p align="center"><img src="docs/logo.png" width="220" alt="myLai logo"></p>

<h1 align="center">myLai — my Local AI</h1>

<p align="center">Run and train AI models on your own computer. Free, open source, no account.<br>
<a href="#italiano">Italiano</a> · <a href="#english">English</a></p>

<p align="center">
<a href="https://github.com/LuckyDevAI/myLai-my-local-ai/releases"><b>Download for Windows, macOS and Linux</b></a>
</p>

<p align="center"><img src="docs/screenshot-train.png" width="820" alt="myLai, Train page"></p>

---

## English

**myLai** is a desktop app for Windows, macOS and Linux. It measures your hardware, shows only
the models that suit your machine, runs them locally and lets you fine-tune your own.

- **Your hardware decides.** At first start myLai detects CPU, RAM, graphics card and disk and
  lists only the models that fit, with estimated speed and disk space. "Measure again" repeats
  the measurement.
- **Local chat.** Answers are generated on your computer through an OpenAI-compatible API on
  `http://127.0.0.1:8000/v1`.
- **Private conversations and documents** (coming with 0.2.0, not released yet). Chats are
  saved only on your computer: list, resume, rename, delete, delete all, export as Markdown.
  On disk they are encrypted, with the text of their attachments (AES-256-GCM, one file per
  chat): the key is kept by the system keychain and never written in clear text. Chats saved
  in clear text by an earlier build are encrypted at the first start and the clear copies are
  erased. Where no keychain can protect the key (on Linux, when neither GNOME Keyring nor
  KWallet is running) chats are not saved at all and the page says so: they are never written
  in clear text. If the key can no longer be read, the saved chats stay on disk untouched and
  a new key is used only when you ask for it. A written message larger than the model's
  context is announced before it is sent, and Enter does not send it.
  Attach PDF, Word (.docx), TXT and MD files: their text is extracted on your computer, with
  no network request. Password-protected files, scans without text and damaged files are
  refused with the reason. When a document is larger than the model's context, a notice says
  how much enters and what is left out. Document content travels as data, not as
  instructions. Answers are rendered as Markdown with a copy button on code blocks; HTML is
  not interpreted, images are never loaded and links work only when https, opened in the
  system browser.
- **Agents** (coming with 0.2.0, not released yet). The Agents page connects coding agents to
  the local engine. *Claude Code*: one click opens a terminal in the folder you choose with the
  variables that point it at `http://127.0.0.1:8000` (colibri 2.4.0 serves the Anthropic
  Messages API on `/v1/messages`); they exist only for that window and nothing is written to
  Claude Code's settings. *Cline*: its provider file is changed only after a confirmation that
  shows the file and the change; a copy of the original is kept and can be restored. When a
  connection cannot work (engine stopped, program missing, Claude Code settings that would
  override it) the page says so instead of showing it as ready. After you choose the folder and
  before the terminal opens, myLai reads (never writes) every settings source Claude Code uses
  there: your `~/.claude/settings.json`, the folder's `.claude/settings.json` and
  `.claude/settings.local.json` (also at the root of the git repository), and the managed
  settings of the system. If one of them sets an address, a key, a provider, headers or a
  credential helper, or cannot be read, Claude Code is not started and the message names the
  file and the entry. Settings an organization delivers from its claude.ai console are not
  visible to myLai.
- **MCP tools in Chat** (same release). You add your own MCP servers; none is shipped. A server
  program starts only after a confirmation shown by the desktop app itself, with the program
  and its arguments, and is run directly, never through a shell. Every tool call is asked every
  time with its parameters in full; a tool result or an attached document cannot authorise a
  call. Secrets are encrypted with the system keychain and the programs are stopped when myLai
  quits. Variables that change what is really executed (`PATH`, `NODE_OPTIONS`, `LD_*`,
  `DYLD_*`, `PYTHONPATH`, `npm_config_*` and the like) are refused, because the confirmation
  shows only the names of variables, not their values. Only local (stdio) servers; calls whose parameters are too long to show in full are
  refused.
- **Local voice dictation (Chat only).** Click the microphone, prepare the speech model once,
  then start recording. Stop to transcribe; review the text before sending. Setup downloads
  faster-whisper 1.2.1 from PyPI and Whisper base weights from Hugging Face (and private Python
  if needed), into a separate environment. Subsequent transcription uses CPU/int8 and local
  model files with Hugging Face offline mode enabled. Recordings are limited to 2 minutes;
  microphone tracks stop before transcription, and the temporary WAV is deleted afterwards.
  Cancel discards the recording. No browser speech-recognition service is used. The browser
  preview explains the feature but cannot record; it needs the desktop bridge.
- **Train.** Dataset upload (CSV, JSONL, JSON, TXT, MD), LoRA / QLoRA, simple and advanced
  parameters, YAML configurations, live loss. Real training uses the optional
  [training service](trainer/); without it the run is a simulation and is labelled as one.
- **Train your model, step by step.** The "Guided path" tab of Train: 1) choose your documents
  (PDF, Word, TXT, MD, read on this computer); 2) build the examples and check, edit or delete
  each one before training (examples written by the local model are marked as such); 3) train
  with the training service; 4) see the same questions answered by the base model and by the
  trained one, side by side. The comparison questions are kept out of training, and the answers
  come from the training service, which loads the model with and without the adapter. After a
  simulation there is no comparison at all: myLai never shows made-up answers. Training teaches
  a style and a format; to quote facts from your documents, attaching them in Chat is more
  reliable.
- **Private.** No account, no tracking, nothing sent to us.
- **50 languages**, 14 themes (including the Gemello AGI collection), built-in tutorial and help. Choose themes from the compact, searchable picker in the gear menu.

<p align="center"><img src="docs/screenshot-hub.png" width="820" alt="myLai, Model hub"></p>

### Download

Installers are on the [releases page](https://github.com/LuckyDevAI/myLai-my-local-ai/releases).
The published release is **v0.1.0** (21 December 2026), for Windows and Linux; the macOS
package is not published yet. The source-code ZIP on that page is not an installer.
The code in this repository is version 0.2.0, which is not released yet: on top of 0.1.1 (key
for the training service, Chat fix, supported Electron; never released either) it adds private
documents in Chat, the Agents page with MCP tools, and the guided path "Train your model".

| System | File | In v0.1.0 |
| --- | --- | --- |
| Windows 10/11 (64 bit) | `myLai.Setup.x.y.z.exe` (installer) or `myLai-x.y.z-win.zip` | yes |
| macOS 13 or later (Apple Silicon) | `myLai-x.y.z-arm64.dmg` | not yet |
| Linux (x86_64, arm64) | `.AppImage`, `.deb` or `.tar.gz` | yes |

> **Unsigned builds, for now.** Until company code signing is added, your system will warn you.
> Windows: *More info → Run anyway*. macOS: right-click the app → *Open*; if macOS says the app
> is damaged, run `xattr -cr /Applications/myLai.app` once. Automatic updates work on Windows
> and Linux AppImage; on macOS download the new version by hand until builds are signed.

At first start myLai downloads the engine (7 to 25 MB) and checks its SHA-256. The engine needs
Python 3.9+: if it is missing, myLai offers to add a private copy without administrator rights.

### The engine: colibri

myLai's engine is [**colibri**](https://github.com/JustVugg/colibri) v2.4.0 by Vincenzo Fornaro
(Apache-2.0). myLai downloads the official release files, unmodified and not recompiled, and
keeps colibri's `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES`
([details](electron/third_party/colibri/MODIFICATIONS.md)). Thank you, colibri. If you like
myLai, star colibri too.

### Real training

```bash
pip install -r trainer/requirements.txt
python trainer/server.py            # http://127.0.0.1:8090, shows the service key at start
```

In myLai → Train choose "Training service" and paste the key in "Service key". The service
answers only requests that carry that key, from this computer's address and not from web pages
(no CORS by default). Contract: `POST /train`, `GET /train/{id}`, `POST /train/{id}/stop`, and
for the before/after comparison `POST /compare`, `GET /compare/{id}`, `POST /compare/{id}/stop`
(same key, Host and Origin rules). The comparison runs in the service because colibri 2.4.0
has no documented way to load an adapter trained this way. See
[trainer/README.md](trainer/README.md) for the key, the options and a server (VPS) setup.

### Build from source, contribute

See [CONTRIBUTING.md](CONTRIBUTING.md). License: [Apache-2.0](LICENSE).

---

## Italiano

**myLai** è un'app desktop per Windows, macOS e Linux. Misura il tuo hardware, mostra solo i
modelli adatti alla tua macchina, li esegue in locale e ti permette di addestrare i tuoi.

- **Decide il tuo hardware.** Al primo avvio myLai rileva processore, RAM, scheda grafica e
  disco ed elenca solo i modelli adatti, con velocità stimata e spazio su disco. "Rimisura"
  ripete davvero la misura.
- **Chat in locale.** Le risposte sono generate sul tuo computer tramite un'API compatibile
  OpenAI su `http://127.0.0.1:8000/v1`.
- **Conversazioni e documenti privati** (in arrivo con la 0.2.0, non ancora rilasciata). Le
  chat sono salvate solo sul computer: elenco, riprendi, rinomina, elimina, elimina tutte,
  esporta in Markdown. Sul disco sono cifrate, con il testo degli allegati (AES-256-GCM, un
  file per chat): la chiave è custodita dal portachiavi di sistema e non viene mai scritta
  in chiaro. Le chat salvate in chiaro da una versione precedente vengono cifrate al primo
  avvio e le copie in chiaro eliminate. Dove nessun portachiavi può proteggere la chiave (su
  Linux, se non sono in funzione né GNOME Keyring né KWallet) le chat non vengono salvate
  affatto e la pagina lo dice: non vengono mai scritte in chiaro. Se la chiave non si può
  più leggere, le chat salvate restano sul disco intatte e una nuova chiave viene usata solo
  su tua richiesta. Un messaggio scritto più lungo del contesto del modello viene segnalato
  prima dell'invio, e Invio non lo invia. Puoi allegare PDF, Word (.docx), TXT e MD: il testo viene estratto
  sul computer, senza richieste di rete. File protetti da password, scansioni senza testo e
  file danneggiati vengono rifiutati con il motivo. Se un documento supera il contesto del
  modello, un avviso dice quanta parte entra e cosa resta fuori. Il contenuto dei documenti
  viaggia come dato, non come istruzione. Le risposte sono in Markdown, con copia dei blocchi
  di codice; l'HTML non viene interpretato, le immagini non vengono caricate e i link
  funzionano solo se https, aperti nel browser di sistema.
- **Agenti** (in arrivo con la 0.2.0, non ancora rilasciata). La pagina Agenti collega al
  motore locale i programmi che scrivono codice. *Claude Code*: un clic apre un terminale nella
  cartella che scegli, con le variabili che lo puntano a `http://127.0.0.1:8000` (colibri 2.4.0
  offre l'API Messages di Anthropic su `/v1/messages`); valgono solo per quella finestra e
  nulla viene scritto nelle impostazioni di Claude Code. *Cline*: il suo file dei provider
  viene modificato solo dopo una conferma che mostra file e modifica; resta una copia
  dell'originale, ripristinabile. Se un collegamento non può funzionare (motore fermo,
  programma mancante, impostazioni di Claude Code che lo scavalcherebbero) la pagina lo dice
  invece di mostrarlo pronto. Dopo la scelta della cartella e prima di aprire il terminale,
  myLai legge (senza mai scrivere) tutte le impostazioni che Claude Code usa lì: il tuo
  `~/.claude/settings.json`, i file `.claude/settings.json` e `.claude/settings.local.json`
  della cartella (anche alla radice del repository git) e le impostazioni gestite dal sistema.
  Se una di queste imposta indirizzo, chiavi, provider, header o un programma che fornisce le
  credenziali, oppure non si può leggere, Claude Code non viene avviato e il messaggio indica
  il file e la voce. Le impostazioni che un'organizzazione distribuisce dalla console di
  claude.ai non sono visibili a myLai.
- **Strumenti MCP nella Chat** (stessa versione). Aggiungi tu i server MCP: nessuno è
  preinstallato. Il programma di un server parte solo dopo una conferma mostrata dall'app
  desktop, con programma e argomenti, ed è eseguito direttamente, mai tramite shell. Ogni
  chiamata a uno strumento viene chiesta ogni volta con tutti i parametri; il risultato di uno
  strumento o un documento allegato non possono autorizzare una chiamata. I segreti sono
  cifrati con il portachiavi di sistema e i programmi vengono chiusi all'uscita da myLai. Le
  variabili che cambiano ciò che viene davvero eseguito (`PATH`, `NODE_OPTIONS`, `LD_*`,
  `DYLD_*`, `PYTHONPATH`, `npm_config_*` e simili) vengono rifiutate, perché la conferma
  mostra solo i nomi delle variabili, non i valori. Solo
  server locali (stdio); le chiamate con parametri troppo lunghi per essere mostrati per
  intero vengono rifiutate.
- **Dettatura locale (solo Chat).** Premi il microfono, prepara una volta il modello vocale,
  poi inizia a registrare. Ferma per trascrivere e rileggi il testo prima di inviarlo.
  La preparazione scarica faster-whisper 1.2.1 da PyPI e Whisper base da Hugging Face (e Python
  privato se manca), in un ambiente separato. Le trascrizioni successive usano CPU/int8 e
  file locali con modalità offline di Hugging Face attiva. Ogni registrazione dura al massimo
  2 minuti: il microfono si spegne prima della trascrizione e il WAV temporaneo viene eliminato.
  Annulla scarta la registrazione. Non usa servizi di riconoscimento del browser.
  Nell’anteprima browser trovi la spiegazione; per registrare serve l’app desktop.
- **Addestra.** Caricamento del dataset (CSV, JSONL, JSON, TXT, MD), LoRA / QLoRA, parametri
  semplici e avanzati, configurazioni YAML, loss in tempo reale. L'addestramento reale usa il
  [servizio di addestramento](trainer/) facoltativo; senza, il run è una simulazione ed è
  indicato come tale. Il servizio mostra una chiave all'avvio: va incollata in
  Addestra → «Chiave del servizio». Risponde solo alle richieste con quella chiave e non alle
  pagine web ([dettagli](trainer/README.md)).
- **Addestra il tuo modello, passo per passo.** La scheda «Percorso guidato» di Addestra:
  1) scegli i documenti (PDF, Word, TXT, MD, letti su questo computer); 2) crea gli esempi e
  controlla, modifica o elimina ognuno prima di addestrare (quelli scritti dal modello locale
  sono marcati come tali); 3) addestra con il servizio di addestramento; 4) guarda le stesse
  domande con la risposta del modello di base e di quello addestrato, affiancate. Le domande del
  confronto restano fuori dall'addestramento e le risposte arrivano dal servizio, che carica il
  modello con e senza l'adattatore. Dopo una simulazione non c'è alcun confronto: myLai non
  mostra mai risposte inventate. L'addestramento insegna stile e formato; per citare i fatti dei
  documenti è più affidabile allegarli nella Chat.
- **Privata.** Nessun account, nessun tracciamento, niente inviato a noi.
- **50 lingue**, 14 temi (inclusa la collezione Gemello AGI), tutorial e aiuto integrati. Scegli i temi dal selettore compatto con ricerca nel menu a ingranaggio.

### Download

Gli installer sono nella [pagina delle release](https://github.com/LuckyDevAI/myLai-my-local-ai/releases)
(vedi la tabella sopra). La release pubblicata è la **v0.1.0** (21 dicembre 2026), per Windows e
Linux; il pacchetto macOS non è ancora pubblicato. Lo ZIP del codice sorgente in quella pagina
non è un installer. Il codice di questo repository è la versione 0.2.0, non ancora rilasciata:
oltre alla 0.1.1 (chiave per il servizio di addestramento, correzione della Chat, Electron
supportato; anch'essa mai rilasciata) aggiunge i documenti privati nella Chat, la pagina Agenti
con gli strumenti MCP e il percorso guidato «Addestra il tuo modello».

> **Versioni non ancora firmate.** Finché non sarà aggiunta la firma aziendale, il sistema
> mostrerà un avviso. Windows: *Ulteriori informazioni → Esegui comunque*. macOS: clic destro
> sull'app → *Apri*; se macOS dice che l'app è danneggiata, esegui una volta
> `xattr -cr /Applications/myLai.app`. Gli aggiornamenti automatici funzionano su Windows e su
> Linux AppImage; su macOS la nuova versione si scarica a mano finché le versioni non sono firmate.

Al primo avvio myLai scarica il motore (da 7 a 25 MB) e ne verifica lo SHA-256. Il motore
richiede Python 3.9+: se manca, myLai propone di aggiungerne una copia privata senza permessi
di amministratore.

### Il motore: colibri

Il motore di myLai è [**colibri**](https://github.com/JustVugg/colibri) v2.4.0 di Vincenzo
Fornaro (Apache-2.0). myLai scarica i file ufficiali della release, senza modificarli e senza
ricompilarli, e conserva `LICENSE`, `NOTICE` e `THIRD_PARTY_NOTICES` di colibri
([dettagli](electron/third_party/colibri/MODIFICATIONS.md)). Grazie, colibri.

### Licenza

[Apache-2.0](LICENSE) · © 2026 Apprentice Technology · [apprentice.technology](https://apprentice.technology)
