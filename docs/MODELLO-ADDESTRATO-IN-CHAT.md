# Studio: usare in Chat il modello addestrato

Stato: solo studio. Nessun codice del prodotto è stato modificato per questo documento.
Data delle prove: 26 dicembre 2026. Motore: colibri 2.4.0, archivio ufficiale Linux x86_64
(`colibri-v2.4.0-linux-x86_64.tar.gz`, SHA-256 `0391c357…05a76`, lo stesso fissato in
`electron/lib/engine.cjs`). Macchina di prova: 8 core, 31 GB di RAM, nessuna GPU.

## Il problema

Il percorso guidato «Addestra il tuo modello» lascia sul servizio di addestramento un adattatore
LoRA in formato PEFT (`adapter/adapter_model.safetensors` + `adapter_config.json`). Oggi quel
modello si può interrogare solo nel confronto prima e dopo (`/compare`): nella Chat non si può
usare, perché `coli serve` non ha alcuna opzione per caricare un adattatore.

## Materiale usato nelle prove

- Adattatore vero, addestrato dal servizio di myLai nell'intervento precedente: base
  `Qwen/Qwen3-0.6B`, LoRA r=16, alpha=16, su `q_proj, k_proj, v_proj, o_proj, gate_proj,
  up_proj, down_proj`, 20 step in CPU. Esempi: «Come si apre la pratica N?» → «Gentile cliente,
  la pratica N si apre allo sportello. Cordiali saluti.»
- Domanda di controllo non presente negli esempi: «Come si apre la pratica 13-1?» (e «27-4»).
- Conversione: `convert_hf_to_gguf.py` e `gguf-py` 0.19.0 di llama.cpp (ramo `master` scaricato
  il giorno delle prove, licenza MIT), con torch 2.16.0 CPU, transformers 5.27.1, peft 0.22.0.

## Strada 1: unire l'adattatore e importare in colibri con «coli import»

### Cosa offre colibri 2.4.0 (letto nei file della release)

- `coli import FILE.gguf [--out DIR] [--mode link|copy]`: «use a GGUF you already have: make a
  colibri model directory from it», senza riquantizzare (`coli`, funzione `cmd_import`; il
  lavoro è in `tools/gguf_import.py`).
- Architetture GGUF accettate (`ARCHES` in `tools/gguf_import.py`): `qwen35moe, qwen35,
  qwen3moe, qwen3, flint, muse-spark, lfm3, deepseek4, inkling, inkling2, inkling2_loop,
  glm5-next, glm-dsa, mistral-large4, mimo2, deepseek41, kimi-k3, olmoe, qwen4exp, qwen4moe`.
- `qwen3` è «the dense Qwen3 (llama.cpp's qwen3: Qwen3 0.6B to 32B)», servito dal motore
  `qwen36` incluso nell'archivio.
- `coli convert` non serve qui: scarica e converte un repository Hugging Face predefinito
  (GLM-5.2), non un modello locale qualsiasi.

Tutti i modelli che scrivono testo offerti oggi nella pagina Addestra sono Qwen3
(`Qwen/Qwen3-0.6B`, `-1.7B`, `-4B`, `-8B` in `src/lib/mylai/catalog.ts`): rientrano tutti in
`qwen3`.

### Prova eseguita, passo per passo

| Passo | Comando | Esito misurato |
| --- | --- | --- |
| 1. Unione | `PeftModel.from_pretrained(base, adapter).merge_and_unload()` e `save_pretrained` | 19,5 s; 596.049.920 parametri, come la base; cartella di 2,3 GB (float32) |
| 2. GGUF | `convert_hf_to_gguf.py merged --outtype f16` | `merged-f16.gguf`, 1,20 GB |
| 2b. GGUF a 8 bit | lo stesso con `--outtype q8_0` | `merged-q8.gguf`, 0,64 GB |
| 3. Importazione | `coli import merged-f16.gguf --out merged.colibri` | «colibri model directory ready … (qwen3, 28 layers, mode link)» |
| 4. Servizio | `coli serve --model merged.colibri --port 8301` | `/v1/models` risponde, id `merged-colibri` |
| 5. Domanda | `POST /v1/chat/completions`, temperatura 0 | vedi sotto |

Risposte alla domanda di controllo «Come si apre la pratica 13-1?», tutte da `coli serve`:

| Modello servito da colibri | Risposta | Tempo |
| --- | --- | --- |
| Base Qwen3-0.6B (GGUF f16 importato) | «La pratica 13-1 si apre con il seguente codice: ```bash nano /home/username/pratica13-1.txt …» (interrotta a 120 token) | 4,5 s |
| Unito, f16 | «Gentile cliente, la pratica 13-1 si apre allo sportello. Cordiali saluti.» | 1,1 s (25 token) |
| Unito, q8_0 | «Gentile cliente, la pratica 13-1 si apre allo sportello. Cordiali saluti.» | 0,5 s (25 token) |

Con «27-4» il modello unito risponde nello stesso modo. È la stessa risposta che il servizio di
addestramento aveva dato nel confronto (`/compare`) con l'adattatore attivo: quindi l'unione e la
conversione conservano ciò che l'addestramento ha insegnato, e la Chat potrebbe usarlo così
com'è, perché myLai parla già con `coli serve`.

Controllo negativo: lo stesso percorso con `HuggingFaceTB/SmolLM2-135M-Instruct` (GGUF
`llama`) viene rifiutato da `coli import`: «architecture 'llama' is not supported yet
(supported: qwen35moe, qwen35, …)». Il rifiuto è pulito e nomina le architetture ammesse.

### Dettagli emersi

- La cartella importata contiene solo `config.json`, il tokenizer e `gguf.json`, che punta al
  file GGUF con il suo **percorso assoluto** (`"mode": "link"`). Il GGUF non va spostato né
  cancellato. `--mode copy` non è un'alternativa per questi modelli: risponde «this model has
  no routed experts to pack; --mode link reads it in place».
- `installedModels()` di myLai riconosce una cartella come modello se contiene `config.json`:
  una cartella importata, messa nella cartella dei modelli, verrebbe già elencata e avviata con
  `coli serve --model <cartella>`.
- L'id del modello servito viene dal nome nel GGUF (`merged-colibri` per entrambe le varianti):
  serve un nome scelto dall'utente scritto nei metadati, o due modelli addestrati si confondono.
- Lo script di conversione prova prima il vocabolario SentencePiece: senza il pacchetto
  `sentencepiece` installato si ferma con un errore invece di passare al vocabolario BPE.
  Servono inoltre `vocab.json` e `merges.txt` del modello di base accanto ai pesi uniti
  (transformers 5 salva solo `tokenizer.json`).
- Il blocco `<think>` vuoto che Qwen3 scrive prima della risposta viene separato da colibri: in
  Chat arriva solo il testo.

### Limiti e rischi

- **Solo Qwen3 denso** tra i modelli che il servizio addestra oggi. Un modello di base futuro
  fuori dall'elenco delle architetture non sarebbe importabile.
- **Dimensioni e memoria**: l'unione carica la base in precisione piena. Per Qwen3-8B sono
  circa 16 GB a 16 bit (32 GB a float32) più altrettanto su disco durante la conversione; il
  GGUF finale è circa 16 GB a f16, 8,5 GB a q8_0 (stime in proporzione ai parametri, non
  misurate). Un adattatore **QLoRA** va unito alla base in precisione piena, non a quella a
  4 bit con cui è stato addestrato: il risultato può differire leggermente dal confronto.
- **Trasferimento**: se il servizio è su un altro computer, il GGUF (da 0,6 a 16 GB) va
  scaricato: serve una rotta di download con ripresa e verifica SHA-256, protetta come le altre.
- **Dipendenza nuova**: lo script di llama.cpp e `gguf-py` (MIT) vanno fissati a una versione
  e verificati; lo script cambia spesso e la compatibilità con `gguf_import.py` di colibri va
  riprovata a ogni aggiornamento dell'uno o dell'altro.
- **Qualità a 8 bit o meno**: provata solo su una frase di stile molto marcato. Quantizzazioni
  più spinte (4 bit) richiedono `llama-quantize`, non provato.
- **Riservatezza**: un modello unito può riprodurre frasi degli esempi, come l'adattatore; il
  file resta sul computer finché non lo si elimina (serve un pulsante, come per i dati del job).
- Non provato: Windows e macOS, GPU, modelli da 1,7B in su, conversazioni lunghe, strumenti MCP
  con il modello unito.

### Lavoro richiesto (stima)

1. Servizio: rotta protetta `POST /export` (unione + GGUF in un processo separato, come
   `/compare`), stato, arresto, cancellazione; `GET` del file con intervalli. 2–3 giorni con test.
2. App desktop: scaricamento verificato nella cartella dei modelli, `coli import` tramite il
   Python già gestito, nome del modello, eliminazione. 2 giorni.
3. Interfaccia: passo 5 del percorso guidato («Usa in Chat»), stato e spazio su disco. 1–2 giorni.
4. Prove su Windows, macOS e con una GPU vera.

## Strada 2: il formato colibri-lora-v1

Nel binario `colibri` della release c'è un caricatore LoRA non documentato. Dalle stringhe del
binario: legge `<cartella>/adapter.json` con `format: "colibri-lora-v1"`, `rank`, `alpha`,
`targets`, `base_model`, `base_fingerprint`, e tensori `<nome>.lora_A.weight` /
`.lora_B.weight`. I messaggi d'errore dicono i suoi limiti:

- «target %s not in v1 allowlist» e «only self_attn.o_proj is applied in v1»: applica solo
  `o_proj`. Gli adattatori di myLai toccano sette moduli: sei verrebbero ignorati.
- «base fingerprint mismatch: adapter … vs model …» con rifiuto del caricamento (a meno di
  `LORA_UNSAFE=1`): l'adattatore deve essere nato sull'esatto contenitore colibri di base.
- Il caricatore è nel binario `colibri` (famiglia GLM). I motori `qwen36`, `qwen38`, `olmoe`
  contengono solo la stringa `LORA_UNSAFE`, non i messaggi del caricatore: per Qwen3 non
  risulta disponibile.
- `coli` e `coli serve` non hanno un'opzione per indicare la cartella dell'adattatore.

Non ho potuto eseguirlo: serve un modello GLM in formato colibri (centinaia di GB), e il
servizio di addestramento non addestra quella famiglia. Quanto sopra viene dalla lettura del
binario, non da una prova.

Giudizio: non praticabile oggi. Non documentato, limitato a `o_proj`, legato a una famiglia che
myLai non addestra, e può cambiare senza preavviso. Da riconsiderare solo se colibri lo
documenta e lo estende.

## Strada 3: servire il modello dal servizio di addestramento (API compatibile)

Il servizio ha già base e adattatore caricabili (è ciò che fa `/compare`). Una rotta
`/v1/chat/completions` in formato OpenAI lo renderebbe usabile dalla Chat senza conversioni.

Misura sulla stessa macchina, stesso adattatore, transformers + peft in CPU: caricamento
9,7 s, poi 30 token in 1,9 s (15,5 token/s), risposta identica («Gentile cliente, la pratica
13-1 si apre allo sportello. Cordiali saluti.»). Colibri con il modello unito: 25 token in
0,5–1,1 s.

- A favore: nessuna conversione, funziona con qualunque architettura che il servizio addestra
  (anche fuori dall'elenco di colibri), con QLoRA così com'è, e con una GPU remota.
- Contro: il modello gira nel servizio, non nel motore locale. Con un servizio remoto **ogni
  messaggio della Chat e ogni documento allegato escono dal computer**, cosa che la Chat oggi
  esclude. Il servizio dovrebbe restare acceso, gestire una generazione alla volta (la GPU è
  la stessa dell'addestramento), lo streaming, l'arresto e, per gli strumenti MCP, il formato
  delle chiamate. È un secondo motore da mantenere, senza le misure e le ottimizzazioni di
  colibri (contesto, cache, velocità).
- Lavoro: 4–6 giorni per una versione con streaming e arresto, più le prove di sicurezza
  (stesse regole di chiave, Host e Origin) e gli avvisi di riservatezza nella Chat.

## Raccomandazione

**Strada 1** (unione, GGUF, `coli import`), per questi motivi:

1. È provata da capo a fondo con il motore fissato, senza modificarlo e senza aggiornarlo.
2. Il modello addestrato gira nel motore locale: la Chat resta com'è, i documenti restano sul
   computer, e valgono contesto, strumenti MCP e statistiche già esistenti.
3. Copre tutti i modelli che il servizio addestra oggi.

Condizioni da rispettare nella realizzazione: fissare e verificare la versione dello script di
conversione; dichiarare all'utente spazio e tempo prima di partire; rifiutare con un messaggio
chiaro le architetture fuori elenco; dare un nome al modello; prevedere l'eliminazione del file;
non mostrare «Usa in Chat» finché l'importazione non è riuscita davvero.

La strada 3 resta utile come ripiego dichiarato per un modello che colibri non sa importare, ma
solo con il servizio su questo computer. La strada 2 è da scartare per ora.

## Cosa non è stato verificato

- Windows e macOS (l'archivio di colibri per quei sistemi non è stato aperto: si presume che
  contenga gli stessi `tools/gguf_import.py` e il motore `qwen36`).
- Una GPU: tutte le misure sono in CPU.
- Modelli più grandi di Qwen3-0.6B, adattatori QLoRA, quantizzazioni sotto gli 8 bit.
- Qualità oltre lo stile della frase di prova, conversazioni lunghe, strumenti MCP.
- Il caricatore colibri-lora-v1 in esecuzione.
- Una versione fissata dello script di llama.cpp: la prova ha usato il ramo `master` del giorno.
