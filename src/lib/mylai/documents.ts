/**
 * Text extraction from attached files (PDF, Word .docx, TXT, MD), entirely on this computer:
 * the file is read in memory and no network request is made.
 * Every refusal has its own code, so the interface can say exactly what is wrong.
 */
import { strFromU8, unzipSync } from "fflate";

export type DocKind = "pdf" | "docx" | "txt" | "md";
export interface ExtractedDoc {
  name: string;
  kind: DocKind;
  bytes: number;
  text: string;
  /** PDF only: number of pages, pages without any text (scanned), and where each page starts in `text`. */
  pages?: number;
  emptyPages?: number;
  pageStarts?: number[];
}
export type DocErrorCode = "unsupported" | "legacy-doc" | "too-large" | "too-many-pages" | "too-long" | "empty-file" | "encrypted" | "no-text" | "corrupt";

export class DocumentError extends Error {
  constructor(public code: DocErrorCode, public fileName: string, public limit = 0) {
    super(code);
  }
}

const MB = 1024 * 1024;
export const DOC_LIMITS = {
  bytes: { pdf: 50 * MB, docx: 25 * MB, txt: 5 * MB, md: 5 * MB } as Record<DocKind, number>,
  /** Uncompressed size of a .docx body: a small archive must not expand without limit. */
  docxXmlBytes: 100 * MB,
  pdfPages: 2000,
  chars: 3_000_000,
  filesPerMessage: 5,
};
export const DOC_ACCEPT = ".pdf,.docx,.txt,.md,.markdown";

export function docKind(name: string): DocKind | "doc" | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === "pdf" || ext === "docx" || ext === "txt" || ext === "md" || ext === "doc") return ext;
  if (ext === "markdown") return "md";
  return null;
}

const startsWith = (data: Uint8Array, magic: number[], within = 0) => {
  for (let at = 0; at <= within; at++) if (magic.every((byte, i) => data[at + i] === byte)) return true;
  return false;
};
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** One line ending style, no control characters, no runs of blank lines. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFEFF]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function plainText(data: Uint8Array, name: string): string {
  let text: string;
  if (startsWith(data, [0xff, 0xfe])) text = new TextDecoder("utf-16le").decode(data);
  else if (startsWith(data, [0xfe, 0xff])) text = new TextDecoder("utf-16be").decode(data);
  else {
    if (data.subarray(0, 8192).includes(0)) throw new DocumentError("corrupt", name);
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      text = new TextDecoder("windows-1252").decode(data);
    }
  }
  return text;
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** The text of a Word document body: paragraphs, tabs and line breaks, each drawn text box once. */
export function docxXmlToText(xml: string, name = ""): string {
  const tree = new DOMParser().parseFromString(xml, "application/xml");
  if (tree.getElementsByTagName("parsererror").length || !tree.documentElement) throw new DocumentError("corrupt", name);
  const out: string[] = [];
  const walk = (node: Node) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      // Word stores a text box twice (new and old format): read only the first copy.
      if (el.localName === "Fallback") continue;
      if (el.namespaceURI === W) {
        if (el.localName === "t") out.push(el.textContent ?? "");
        else if (el.localName === "tab") out.push("\t");
        else if (el.localName === "br" || el.localName === "cr") out.push("\n");
        else if (el.localName === "delText" || el.localName === "instrText") continue;
      }
      walk(el);
      if (el.namespaceURI === W && el.localName === "p") out.push("\n");
      if (el.namespaceURI === W && el.localName === "tc") out.push("\t");
    }
  };
  walk(tree.documentElement);
  return out.join("");
}

function wordText(data: Uint8Array, name: string): string {
  if (startsWith(data, OLE)) throw new DocumentError("encrypted", name); // a password-protected .docx is an OLE container, not a zip
  if (!startsWith(data, [0x50, 0x4b])) throw new DocumentError("corrupt", name);
  let tooLarge = false;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, {
      filter: (file) => {
        if (file.name !== "word/document.xml") return false;
        if (file.originalSize > DOC_LIMITS.docxXmlBytes) tooLarge = true;
        return !tooLarge;
      },
    });
  } catch {
    throw new DocumentError("corrupt", name);
  }
  if (tooLarge) throw new DocumentError("too-large", name, DOC_LIMITS.docxXmlBytes);
  const body = files["word/document.xml"];
  if (!body) throw new DocumentError("corrupt", name);
  return docxXmlToText(strFromU8(body), name);
}

async function pdfText(data: Uint8Array, name: string): Promise<Pick<ExtractedDoc, "text" | "pages" | "emptyPages" | "pageStarts">> {
  if (!startsWith(data, [0x25, 0x50, 0x44, 0x46, 0x2d], 1024)) throw new DocumentError("corrupt", name); // %PDF-
  const pdfjs = await (await import("./pdf-loader")).loadPdfJs(); // loaded only when a PDF is attached
  // `data` only: no URL, no range requests, no remote fonts or character maps.
  const task = pdfjs.getDocument({ data, useWorkerFetch: false, useWasm: false, disableAutoFetch: true, disableStream: true, disableRange: true, disableFontFace: true, enableXfa: false, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > DOC_LIMITS.pdfPages) throw new DocumentError("too-many-pages", name, DOC_LIMITS.pdfPages);
    const parts: string[] = [];
    const pageStarts: number[] = [];
    let length = 0;
    let emptyPages = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const text = tidyText(content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""));
      page.cleanup();
      if (!text) emptyPages++;
      pageStarts.push(length);
      const part = text + "\n\n";
      parts.push(part);
      length += part.length;
      if (length > DOC_LIMITS.chars) throw new DocumentError("too-long", name, DOC_LIMITS.chars);
    }
    return { text: parts.join(""), pages: pdf.numPages, emptyPages, pageStarts };
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    const kind = error instanceof Error ? error.name : "";
    throw new DocumentError(kind === "PasswordException" ? "encrypted" : "corrupt", name);
  } finally {
    await task.destroy().catch(() => {});
  }
}

const readBytes = (file: File): Promise<ArrayBuffer> =>
  typeof file.arrayBuffer === "function"
    ? file.arrayBuffer()
    : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error ?? new Error("read"));
        reader.readAsArrayBuffer(file);
      });

/** Read one attached file. Throws a DocumentError that says why it cannot be used. */
export async function extractDocument(file: File): Promise<ExtractedDoc> {
  const name = file.name;
  const kind = docKind(name);
  if (kind === "doc") throw new DocumentError("legacy-doc", name);
  if (!kind) throw new DocumentError("unsupported", name);
  if (file.size === 0) throw new DocumentError("empty-file", name);
  if (file.size > DOC_LIMITS.bytes[kind]) throw new DocumentError("too-large", name, DOC_LIMITS.bytes[kind]);
  const data = new Uint8Array(await readBytes(file));
  let result: Pick<ExtractedDoc, "text" | "pages" | "emptyPages" | "pageStarts">;
  if (kind === "pdf") result = await pdfText(data, name);
  else result = { text: tidyText(kind === "docx" ? wordText(data, name) : plainText(data, name)) };
  if (kind !== "pdf" && result.text.length > DOC_LIMITS.chars) throw new DocumentError("too-long", name, DOC_LIMITS.chars);
  // No text at all: a scanned PDF (pictures of pages), or an empty document.
  if (!result.text.trim()) throw new DocumentError("no-text", name);
  if (kind === "pdf") {
    // The page offsets were measured before the final trim of the whole text: keep them valid.
    const text = result.text.replace(/\s+$/, "");
    return { name, kind, bytes: file.size, ...result, text, pageStarts: (result.pageStarts ?? []).map((at) => Math.min(at, text.length)) };
  }
  return { name, kind, bytes: file.size, ...result };
}

/** Why a file was refused: [Italian, English]. */
export function documentErrorText(error: DocumentError): [string, string] {
  const n = error.fileName;
  const mb = Math.round(error.limit / MB);
  switch (error.code) {
    case "unsupported":
      return [`«${n}»: formato non supportato. Puoi allegare PDF, Word (.docx), TXT e MD.`, `"${n}": unsupported format. You can attach PDF, Word (.docx), TXT and MD files.`];
    case "legacy-doc":
      return [`«${n}»: il vecchio formato Word (.doc) non è supportato. Aprilo in Word e salvalo come .docx.`, `"${n}": the old Word format (.doc) is not supported. Open it in Word and save it as .docx.`];
    case "too-large":
      return [`«${n}»: file troppo grande (limite ${mb} MB).`, `"${n}": the file is too large (limit ${mb} MB).`];
    case "too-many-pages":
      return [`«${n}»: troppe pagine (limite ${error.limit.toLocaleString("it")}).`, `"${n}": too many pages (limit ${error.limit.toLocaleString("en")}).`];
    case "too-long":
      return [`«${n}»: contiene troppo testo (limite ${error.limit.toLocaleString("it")} caratteri). Dividilo in parti più piccole.`, `"${n}": it holds too much text (limit ${error.limit.toLocaleString("en")} characters). Split it into smaller parts.`];
    case "empty-file":
      return [`«${n}»: il file è vuoto (0 byte).`, `"${n}": the file is empty (0 bytes).`];
    case "encrypted":
      return [`«${n}»: il file è protetto da password. Rimuovi la protezione e riprova: myLai non chiede né conserva password di documenti.`, `"${n}": the file is password-protected. Remove the protection and try again: myLai neither asks for nor keeps document passwords.`];
    case "no-text":
      return [`«${n}»: non contiene testo leggibile. Se è una scansione (immagini di pagine), serve prima un riconoscimento del testo (OCR), che myLai non esegue.`, `"${n}": it holds no readable text. If it is a scan (pictures of pages), it first needs text recognition (OCR), which myLai does not do.`];
    default:
      return [`«${n}»: il file è danneggiato o non è del tipo indicato dal nome.`, `"${n}": the file is damaged or is not of the type its name says.`];
  }
}
