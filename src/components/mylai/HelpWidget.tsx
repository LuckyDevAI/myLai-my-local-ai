import { useRef, useState } from "react";
import { HelpCircle, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { APP_REPO, APP_VERSION } from "@/lib/mylai/app-config";
import { COLIBRI_GUIDE_URL, FAQ_IDS, HELP_GUIDE, guideAnswer, guideContext, issueUrl, matchFaq } from "@/lib/mylai/help";
import { newId } from "@/lib/mylai/ids";
import { streamChat } from "@/lib/mylai/live";
import { Sel } from "./ui";
import { useApp } from "./store";
import { CopyButton } from "./CopyButton";

type Tab = "chat" | "faq" | "report";
interface Bubble { id: string; role: "user" | "assistant"; text: string; source?: "faq" | "model" }

/** Help: assistant, frequent questions and problem report. Works offline; shows no email address. */
export function HelpWidget() {
  const app = useApp();
  const { t, L, lang } = useI18n();
  const [tab, setTab] = useState<Tab>("chat");
  const [input, setInput] = useState("");
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [thinking, setThinking] = useState(false);
  const [category, setCategory] = useState("bug");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const scroll = () => setTimeout(() => endRef.current?.scrollIntoView({ block: "end" }), 30);

  const ask = async () => {
    const question = input.trim();
    if (!question || thinking) return;
    setInput("");
    setBubbles((b) => [...b, { id: newId(), role: "user", text: question }]);
    scroll();
    const instructions = guideAnswer(question, lang);
    if (instructions) {
      setBubbles((b) => [...b, { id: newId(), role: "assistant", text: instructions, source: "faq" }]);
      scroll();
      return;
    }
    const hit = matchFaq(question, lang);
    if (hit) {
      setBubbles((b) => [...b, { id: newId(), role: "assistant", text: t(`faq.${hit}.a`), source: "faq" }]);
      scroll();
      return;
    }
    // With the real engine running, the local model answers from the frequent questions.
    if (app.running && app.cfg.mode === "live" && app.apiModel) {
      const id = newId();
      setThinking(true);
      setBubbles((b) => [...b, { id, role: "assistant", text: "", source: "model" }]);
      const facts = guideContext(lang) + "\n\n" + FAQ_IDS.map((f) => `Q: ${t(`faq.${f}.q`)}\nA: ${t(`faq.${f}.a`)}`).join("\n");
      try {
        await streamChat({
          base: app.cfg.liveBase, model: app.apiModel, temperature: 0.2, maxTokens: 300, signal: AbortSignal.timeout(60000),
          messages: [{ role: "system", content: `You are the help assistant of myLai, a free open source desktop app that runs and trains AI models locally with the colibri engine. It has no accounts, payments or tracking. Answer briefly in the user's language using only these facts; if they do not cover the question, say you do not know and suggest the "Report a problem" tab. Never give email addresses.\n${facts}` }, { role: "user", content: question }],
          onToken: (d) => { setBubbles((b) => b.map((x) => (x.id === id ? { ...x, text: x.text + d } : x))); scroll(); },
        });
      } catch {
        setBubbles((b) => b.map((x) => (x.id === id && !x.text ? { ...x, text: t("help.noanswer") } : x)));
      }
      setThinking(false);
      return;
    }
    setBubbles((b) => [...b, { id: newId(), role: "assistant", text: t("help.noanswer") }]);
    scroll();
  };

  const report = () => {
    const context = `myLai ${app.appInfo?.version ?? APP_VERSION} · ${app.appInfo ? `${app.appInfo.platform} ${app.appInfo.arch}` : "preview"} · ${lang}`;
    const url = issueUrl(app.appInfo?.appRepo ?? APP_REPO, category === "bug" ? "bug" : category === "idea" ? "enhancement" : "question", subject, message, context);
    if (app.bridge) void app.bridge.app.openExternal(url);
    else window.open(url, "_blank", "noopener");
  };

  return (
    <>
      <button type="button" className="ml-help-fab" aria-label={t("help.open")} aria-expanded={app.helpOpen} onClick={() => app.setHelpOpen(!app.helpOpen)}>
        {app.helpOpen ? <X size={24} aria-hidden="true" /> : <HelpCircle size={26} aria-hidden="true" />}
      </button>
      {app.helpOpen ? (
        <section className="ml-help" aria-label={t("help.title")}>
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <img src="/mylai-mark.webp" alt="" width={26} height={26} className="rounded-md" />
            <h2 className="text-sm font-semibold">{t("help.title")}</h2>
          </div>
          <div className="tabs !m-0 px-4" role="tablist">
            {(["chat", "faq", "report"] as const).map((id) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{t(`help.tab.${id}`)}</button>
            ))}
          </div>
          {tab === "chat" ? (
            <>
              <div className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
                <div className="msg a !max-w-full">{t("help.greeting")}</div>
                {!bubbles.length ? <div className="flex flex-wrap gap-2">{HELP_GUIDE.map((item) => <button key={item.id} type="button" className="btn ghost !text-xs" onClick={() => {
                  setBubbles((b) => [...b, { id: newId(), role: "assistant", text: L(item.it, item.en), source: "faq" }]);
                  scroll();
                }}>{L(item.itTitle, item.enTitle)}</button>)}</div> : null}
                {bubbles.map((b) => (
                  <div key={b.id} className={"msg !max-w-full " + (b.role === "user" ? "u" : "a")}>
                    {b.text || "…"}
                    {b.source === "model" ? <div className="meta">{L("Risposta del modello locale: può contenere errori.", "Answer from the local model: it may contain mistakes.")}</div> : null}
                    {b.role === "assistant" && b.text ? <CopyButton text={b.text} /> : null}
                  </div>
                ))}
                <div ref={endRef} />
              </div>
              <form className="flex gap-2 border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
                <input className="inp" value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("help.placeholder")} aria-label={t("help.placeholder")} />
                <button type="submit" className="btn" disabled={!input.trim() || thinking}>{t("help.send")}</button>
              </form>
            </>
          ) : null}
          {tab === "faq" ? (
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {HELP_GUIDE.map((item) => <details key={item.id} className="rounded-xl border border-border p-3">
                <summary className="cursor-pointer text-sm font-semibold">{L(item.itTitle, item.enTitle)}</summary>
                <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{L(item.it, item.en)}</p>
              </details>)}
              <a href={COLIBRI_GUIDE_URL} target="_blank" rel="noopener noreferrer" className="linkbtn">{L("Fonte: guida ufficiale colibri", "Source: official colibri guide")}</a>
              {FAQ_IDS.map((id) => (
                <details key={id} className="rounded-xl border border-border p-3">
                  <summary className="cursor-pointer text-sm font-semibold">{t(`faq.${id}.q`)}</summary>
                  <p className="mt-2 text-sm text-muted-foreground">{t(`faq.${id}.a`)}</p>
                </details>
              ))}
            </div>
          ) : null}
          {tab === "report" ? (
            <form className="flex-1 space-y-3 overflow-y-auto p-4" onSubmit={(e) => { e.preventDefault(); report(); }}>
              <p className="text-xs text-muted-foreground">{t("help.report.intro")}</p>
              <div>
                <span className="f">{t("help.report.category")}</span>
                <Sel label={t("help.report.category")} value={category} onChange={setCategory} options={[["bug", t("help.report.cat.bug")], ["idea", t("help.report.cat.idea")], ["question", t("help.report.cat.question")]]} />
              </div>
              <label className="block"><span className="f">{t("help.report.subject")}</span>
                <input className="inp" value={subject} maxLength={120} required onChange={(e) => setSubject(e.target.value)} /></label>
              <label className="block"><span className="f">{t("help.report.message")}</span>
                <textarea className="inp" rows={5} value={message} maxLength={4000} required onChange={(e) => setMessage(e.target.value)} /></label>
              <button type="submit" className="btn full" disabled={!subject.trim() || !message.trim()}>{t("help.report.submit")}</button>
            </form>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
