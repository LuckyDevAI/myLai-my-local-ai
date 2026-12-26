import { memo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { desktop } from "@/lib/mylai/desktop";

/** Only https links survive; everything else (http, file, javascript, data…) loses its address. */
export const safeUrl = (url: string) => (/^https:\/\/[^\s]+$/i.test(url.trim()) ? url.trim() : "");

const textOf = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return "";
};

function CodeBlock({ children }: { children?: ReactNode }) {
  const { L } = useI18n();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const code = textOf(children).replace(/\n$/, "");
  const child = Array.isArray(children) ? children[0] : children;
  const className = child && typeof child === "object" && "props" in child ? String((child as { props: { className?: string } }).props.className ?? "") : "";
  const language = /language-([\w+#.-]+)/.exec(className)?.[1] ?? "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="md-code">
      <div className="md-code-head">
        <span>{language || L("codice", "code")}</span>
        <button type="button" onClick={() => void copy()}>
          {state === "copied" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
          {state === "copied" ? L("Copiato", "Copied") : L("Copia codice", "Copy code")}
        </button>
      </div>
      <pre>{children}</pre>
      {state === "failed" ? <div role="status" className="md-code-note">{L("Copia non riuscita: seleziona il testo e copialo manualmente.", "Copy failed: select the text and copy it manually.")}</div> : null}
    </div>
  );
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const url = safeUrl(href ?? "");
  // Not https: shown as plain text, never as a link.
  if (!url) return <span className="md-nolink">{children}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      onClick={(event) => {
        // Desktop: always the system browser, never a page inside the app window.
        const bridge = desktop();
        if (bridge) {
          event.preventDefault();
          void bridge.app.openExternal(url);
        }
      }}
    >
      {children}
    </a>
  );
}

function BlockedImage({ alt }: { alt?: string }) {
  const { L } = useI18n();
  // Images are never loaded: a remote image would tell its server that the answer was read.
  return <span className="md-img">[{L("immagine non caricata", "image not loaded")}{alt ? `: ${alt}` : ""}]</span>;
}

const COMPONENTS: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => <Link {...(href ? { href } : {})}>{children}</Link>,
  img: ({ alt }) => <BlockedImage {...(alt ? { alt } : {})} />,
  table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
};

/**
 * A model's answer as Markdown. Raw HTML is not interpreted (it stays visible as text), images
 * are never loaded, and links work only when they are https.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS} urlTransform={safeUrl} skipHtml={false}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
