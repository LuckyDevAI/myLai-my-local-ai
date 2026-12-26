import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { fmtTps } from "@/lib/mylai/format";
import { useApp } from "../store";
import { CopyButton } from "../CopyButton";
import { VoiceInput } from "../VoiceInput";

export function ChatView() {
  const app = useApp();
  const { L } = useI18n();
  const [input, setInput] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [app.msgs]);
  // The field is emptied only when the message was really accepted: text typed while the model
  // is still answering (or while the engine is stopped) stays where it is.
  const send = () => {
    if (voiceBusy) return;
    if (app.sendChat(input)) setInput("");
  };
  const sim = app.cfg.mode === "sim";
  return (
    <>
      <div className="head flex flex-wrap items-center justify-between gap-3">
        <div><h1>Chat</h1>
          <p>{!app.running ? L("Il motore è fermo.", "The engine is stopped.") : sim ? L("Simulazione: le risposte non vengono da un modello.", "Simulation: answers do not come from a model.") : L(`Risposte generate in locale da ${app.apiModel}`, `Answers generated locally by ${app.apiModel}`)}</p></div>
        <div className="flex gap-2">
          {sim && app.running ? <span className="badge sim self-center">{L("Simulazione", "Simulation")}</span> : null}
          <button type="button" className="btn ghost" onClick={app.newChat}>{L("Nuova chat", "New chat")}</button>
          {app.busy ? <button type="button" className="btn stop" onClick={app.stopChat}>{L("Ferma", "Stop")}</button> : null}
        </div>
      </div>
      <div className="chat mt-4">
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
          {app.msgs.map((m, i) => (
            <div key={m.id} className={"msg " + (m.role === "user" ? "u" : "a")}>
              {m.content || (app.busy && i === app.msgs.length - 1 ? "…" : "")}
              {m.stats ? <div className="meta">{m.stats.sim ? L("Simulazione", "Simulation") : L("Motore reale", "Real engine")} · {fmtTps(m.stats.tps)} token/s · {L("primo token", "first token")} {m.stats.ttft} ms</div> : null}
              {m.role === "assistant" && m.content ? <CopyButton text={m.content} /> : null}
            </div>
          ))}
          <div ref={endRef} />
        </div>
        <VoiceInput onText={(text) => setInput((previous) => previous.trim() ? `${previous.trimEnd()} ${text}` : text)} onBusy={setVoiceBusy} />
        <div className="composer">
          <textarea className="inp" value={input} aria-label={L("Messaggio", "Message")} placeholder={L("Scrivi un messaggio… (Invio per inviare)", "Write a message… (Enter to send)")} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter that confirms an IME composition (Japanese, Chinese, Korean…) is not a send.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
            }} />
          <button type="button" className="btn" disabled={voiceBusy || app.busy || !input.trim()} onClick={send}>{L("Invia", "Send")}</button>
        </div>
      </div>
    </>
  );
}
