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
- **Private.** No account, no tracking, nothing sent to us.
- **50 languages**, 14 themes (including the Gemello AGI collection), built-in tutorial and help. Choose themes from the compact, searchable picker in the gear menu.

<p align="center"><img src="docs/screenshot-hub.png" width="820" alt="myLai, Model hub"></p>

### Download

Installers will appear on the [releases page](https://github.com/LuckyDevAI/myLai-my-local-ai/releases) after the first desktop release is published.
No desktop release is published yet; the source-code ZIP is not an installer.

| System | File |
| --- | --- |
| Windows 10/11 (64 bit) | `myLai-Setup-x.y.z.exe` (installer) or the `.zip` |
| macOS (Apple Silicon) | `myLai-x.y.z-arm64.dmg` |
| Linux (x86_64, arm64) | `.AppImage`, `.deb` or `.tar.gz` |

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
python trainer/server.py            # http://127.0.0.1:8090
```

In myLai → Train choose "Training service". Contract: `POST /train`, `GET /train/{id}`,
`POST /train/{id}/stop`. See [trainer/README.md](trainer/README.md) for a server (VPS) setup.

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
  indicato come tale.
- **Privata.** Nessun account, nessun tracciamento, niente inviato a noi.
- **50 lingue**, 14 temi (inclusa la collezione Gemello AGI), tutorial e aiuto integrati. Scegli i temi dal selettore compatto con ricerca nel menu a ingranaggio.

### Download

Gli installer saranno disponibili nella [pagina delle release](https://github.com/LuckyDevAI/myLai-my-local-ai/releases)
dopo la pubblicazione della prima versione desktop (vedi la tabella sopra).
Non è ancora pubblicata una release desktop; lo ZIP del codice sorgente non è un installer.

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
