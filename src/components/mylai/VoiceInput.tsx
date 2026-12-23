import { useEffect, useRef, useState } from "react";
import { Mic, Square, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { desktop, errorCode } from "@/lib/mylai/desktop";
import { startVoiceCapture, type VoiceCapture } from "@/lib/mylai/voice-audio";

type Phase = "idle" | "starting" | "installing" | "recording" | "transcribing";
export function VoiceInput({ onText, onBusy }: { onText(text: string): void; onBusy(busy: boolean): void }) {
  const { L } = useI18n();
  const [phase, setPhase] = useState<Phase>("idle");
  const [panel, setPanel] = useState(false);
  const [ready, setReady] = useState(false);
  const [supported, setSupported] = useState(false);
  const [note, setNote] = useState("");
  const capture = useRef<VoiceCapture | null>(null);
  const mounted = useRef(false);
  const generation = useRef(0);
  const locked = useRef(false);
  const finishRef = useRef<() => void>(() => {});
  useEffect(() => {
    mounted.current = true;
    setSupported(Boolean(desktop()?.voice));
    return () => { mounted.current = false; generation.current++; capture.current?.cancel(); void desktop()?.voice?.cancel(); };
  }, []);
  useEffect(() => { onBusy(phase !== "idle"); }, [phase, onBusy]);
  const cancel = () => {
    generation.current++;
    capture.current?.cancel(); capture.current = null;
    void desktop()?.voice?.cancel();
    locked.current = false;
    setPhase("idle"); setNote(L("Dettatura annullata. Nessun testo aggiunto.", "Dictation cancelled. No text added."));
  };
  const fail = (error: unknown) => {
    const code = errorCode(error);
    setNote(code.includes("NotAllowedError") || (error instanceof DOMException && error.name === "NotAllowedError")
      ? L("Microfono non autorizzato. Consenti l’accesso nelle impostazioni del sistema e riprova.", "Microphone permission denied. Allow access in system settings and try again.")
      : code.includes("voice-model-missing") ? L("Installa prima il modello vocale.", "Install the speech model first.")
      : code.includes("voice-install") || code.includes("voice-process") ? L("Preparazione non riuscita. Controlla connessione, spazio libero e Python, poi riprova.", "Setup failed. Check your connection, free disk space and Python, then retry.")
      : L("Dettatura non riuscita. Controlla il microfono e riprova; il testo già scritto è rimasto intatto.", "Dictation failed. Check your microphone and retry; your existing text is unchanged."));
  };
  const finish = async () => {
    const active = capture.current;
    if (!active) return;
    capture.current = null;
    const id = generation.current;
    setPhase("transcribing"); setNote("");
    try {
      const audio = await active.stop();
      if (id !== generation.current || !mounted.current) return;
      const bridge = desktop();
      if (!bridge?.voice) throw new Error("voice-desktop-required");
      const result = await bridge.voice.transcribe(audio);
      if (id !== generation.current || !mounted.current) return;
      if (result.text.trim()) {
        onText(result.text.trim());
        setNote(L("Testo aggiunto. Rileggilo prima di inviare.", "Text added. Review it before sending."));
      } else setNote(L("Nessuna voce riconosciuta. Riprova parlando più vicino al microfono.", "No speech recognized. Try speaking closer to the microphone."));
    } catch (error) { if (mounted.current && id === generation.current) fail(error); }
    finally { if (mounted.current && id === generation.current) { locked.current = false; setPhase("idle"); } }
  };
  finishRef.current = () => { void finish(); };
  const start = async () => {
    if (locked.current) return;
    locked.current = true;
    const id = ++generation.current;
    setPhase("starting"); setNote("");
    try {
      const bridge = desktop();
      if (!bridge?.voice || !navigator.mediaDevices?.getUserMedia) throw new Error("voice-desktop-required");
      const status = await bridge.voice.status();
      if (id !== generation.current || !mounted.current) return;
      if (!status.ready) { setReady(false); setPanel(true); throw new Error("voice-model-missing"); }
      const active = await startVoiceCapture(() => finishRef.current());
      if (id !== generation.current || !mounted.current) { active.cancel(); return; }
      capture.current = active; setPhase("recording");
    } catch (error) { if (mounted.current && id === generation.current) { fail(error); locked.current = false; setPhase("idle"); } }
  };
  const open = async () => {
    setPanel(true); setNote("");
    const bridge = desktop();
    if (!bridge?.voice) {
      setNote(L("La dettatura locale è disponibile nell’app desktop, non nell’anteprima browser.", "Local dictation is available in the desktop app, not in the browser preview.")); return;
    }
    try { const status = await bridge.voice.status(); if (mounted.current) setReady(status.ready); }
    catch (error) { if (mounted.current) fail(error); }
  };
  const install = async () => {
    if (locked.current) return;
    const bridge = desktop(); if (!bridge?.voice) return;
    locked.current = true;
    const id = ++generation.current;
    setPhase("installing"); setNote("");
    try { const result = await bridge.voice.install(); if (mounted.current && id === generation.current) setReady(result.ready); }
    catch (error) { if (mounted.current && id === generation.current) fail(error); }
    finally { if (mounted.current && id === generation.current) { locked.current = false; setPhase("idle"); } }
  };
  return <div className="border-t border-border px-3 py-2">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={"btn " + (phase === "recording" ? "stop" : "ghost")} disabled={phase !== "idle" && phase !== "recording"}
        onClick={() => phase === "recording" ? void finish() : void open()} aria-label={phase === "recording" ? L("Ferma e trascrivi", "Stop and transcribe") : L("Dettatura vocale", "Voice dictation")}>
        {phase === "recording" ? <Square size={18} /> : <Mic size={20} />} {phase === "recording" ? L("Ferma e trascrivi", "Stop and transcribe") : L("Dettatura vocale", "Voice dictation")}
      </button>
      <span role="status" className="text-xs text-muted-foreground">
        {phase === "recording" ? L("Microfono attivo · massimo 2 minuti", "Microphone on · 2 minute limit")
          : phase === "transcribing" ? L("Trascrizione sul computer…", "Transcribing on this computer…")
          : phase === "installing" ? L("Preparazione di Python, componenti e modello vocale…", "Preparing Python, components and speech model…")
          : phase === "starting" ? L("Apertura del microfono…", "Opening microphone…") : L("Solo locale · rileggi prima di inviare", "Local only · review before sending")}
      </span>
      {phase !== "idle" ? <button type="button" className="btn ghost" onClick={cancel}><X size={16} />{L("Annulla dettatura", "Cancel dictation")}</button> : null}
    </div>
    {panel && phase === "idle" ? <div className="mt-2 rounded-xl border border-border p-3 text-sm">
      <p>{L("Il microfono si attiva solo quando premi Inizia dettatura. L’audio viene trascritto sul computer e non inviato a servizi esterni. Puoi fermare o annullare in qualsiasi momento.", "The microphone activates only when you press Start dictation. Audio is transcribed on your computer and is not sent to external services. You can stop or cancel at any time.")}</p>
      {!ready ? <p className="mt-2 text-xs text-muted-foreground">{L("La prima preparazione scarica Whisper base da Hugging Face e i componenti da PyPI; aggiunge Python se manca. Serve internet solo per questa preparazione, che può richiedere alcuni minuti e diverse centinaia di MB. Nessuna registrazione viene inviata durante il download.", "First-time setup downloads Whisper base from Hugging Face and components from PyPI, and adds Python if missing. Internet is needed only for setup, which can take several minutes and several hundred MB. No recording is sent during download.")}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {ready ? <button type="button" className="btn" onClick={() => void start()}>{L("Inizia dettatura", "Start dictation")}</button>
          : <button type="button" className="btn" onClick={() => void install()} disabled={!supported}>{L("Scarica e prepara la voce locale", "Download and set up local speech")}</button>}
        <button type="button" className="btn ghost" onClick={() => setPanel(false)}>{L("Chiudi", "Close")}</button>
      </div>
    </div> : null}
    {note ? <p role="status" className="mt-2 text-xs text-muted-foreground">{note}</p> : null}
  </div>;
}