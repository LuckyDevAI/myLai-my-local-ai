import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useI18n } from "@/lib/i18n";

/** Copy only the answer, without its statistics or button label. */
export function CopyButton({ text }: { text: string }) {
  const { L } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setFailed(false);
    } catch {
      setFailed(true);
      setCopied(null);
    }
  };
  return <div className="mt-2 flex flex-wrap items-center gap-2">
    <button type="button" className="btn ghost !px-2 !py-1 !text-xs" disabled={!text} onClick={() => void copy()}>
      {copied === text ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied === text ? L("Copiato", "Copied") : L("Copia", "Copy")}
    </button>
    {failed ? <span role="status" className="text-xs text-muted-foreground">{L("Copia non riuscita: seleziona il testo e copialo manualmente.", "Copy failed: select the text and copy it manually.")}</span> : null}
  </div>;
}