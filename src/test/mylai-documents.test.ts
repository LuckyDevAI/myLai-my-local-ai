import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOC_LIMITS, DocumentError, docxXmlToText, documentErrorText, extractDocument, type DocErrorCode } from "@/lib/mylai/documents";
import * as fx from "./fixtures-documents";

// The app loads pdf.js with a worker served by the app itself; in the test run the same library
// is loaded in its Node build (no worker thread).
vi.mock("@/lib/mylai/pdf-loader", () => ({ loadPdfJs: () => import("pdfjs-dist/legacy/build/pdf.mjs") }));

const bytes = (base64: string) => Uint8Array.from(Buffer.from(base64, "base64"));
const file = (name: string, data: Uint8Array | string) => new File([data as BlobPart], name);
const refused = async (f: File): Promise<DocErrorCode | "accepted"> => extractDocument(f).then(() => "accepted" as const, (e: unknown) => (e instanceof DocumentError ? e.code : (() => { throw e; })()));
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docxOf = (body: string) => zipSync({ "word/document.xml": strToU8(`<?xml version="1.0"?><w:document ${W} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>${body}</w:body></w:document>`) });

describe("Attached documents are read on this computer", () => {
  let network: ReturnType<typeof vi.fn<() => Promise<never>>>;
  beforeEach(() => {
    network = vi.fn<() => Promise<never>>(() => Promise.reject(new Error("network request during extraction")));
    vi.stubGlobal("fetch", network);
    vi.stubGlobal("XMLHttpRequest", class { constructor() { void network().catch(() => {}); throw new Error("network request during extraction"); } });
  });
  afterEach(() => {
    expect(network).not.toHaveBeenCalled(); // no file type may reach for the network
    vi.unstubAllGlobals();
  });

  it("reads the text of a PDF, page by page", async () => {
    const doc = await extractDocument(file("relazione.pdf", bytes(fx.textPdf)));
    expect(doc.kind).toBe("pdf");
    expect(doc.pages).toBe(2);
    expect(doc.emptyPages).toBe(0);
    expect(doc.text).toContain("Il fatturato del 2026 e stato di 1234 euro.");
    expect(doc.text).toContain("Fine del documento.");
    expect(doc.pageStarts).toHaveLength(2);
    expect(doc.text.slice(doc.pageStarts![1])).toMatch(/^Seconda pagina/);
  }, 20_000); // Includes the first pdf.js import on slower Windows runners.
  it("reads a PDF that only restricts editing (no password needed to open it)", async () => {
    expect((await extractDocument(file("vincoli.pdf", bytes(fx.ownerOnlyPdf)))).text).toContain("Relazione annuale myLai");
  });
  it("refuses a password-protected PDF and says so", async () => {
    expect(await refused(file("segreto.pdf", bytes(fx.encryptedPdf)))).toBe("encrypted");
  });
  it("refuses a scanned PDF (pages without text) instead of sending nothing to the model", async () => {
    expect(await refused(file("scansione.pdf", bytes(fx.scannedPdf)))).toBe("no-text");
  });
  it("accepts a partly scanned PDF and counts the pages without text", async () => {
    const doc = await extractDocument(file("misto.pdf", bytes(fx.mixedPdf)));
    expect(doc.pages).toBe(3);
    expect(doc.emptyPages).toBe(2);
    expect(doc.text).toBe("Solo questa pagina ha testo.");
  });
  it("refuses a damaged PDF and a file that is not what its name says", async () => {
    const real = bytes(fx.textPdf);
    expect(await refused(file("tronco.pdf", real.slice(0, 120)))).toBe("corrupt");
    expect(await refused(file("finto.pdf", "this is not a pdf at all"))).toBe("corrupt");
    expect(await refused(file("finto.docx", "this is not a zip"))).toBe("corrupt");
    expect(await refused(file("rotto.docx", zipSync({ "word/document.xml": strToU8("<w:document><unclosed") })))).toBe("corrupt");
    expect(await refused(file("senza-corpo.docx", zipSync({ "other.xml": strToU8("<a/>") })))).toBe("corrupt");
    expect(await refused(file("binario.txt", new Uint8Array([72, 0, 1, 2, 0, 0, 9])))).toBe("corrupt");
  });

  it("reads a Word document: paragraphs, accents and table cells", async () => {
    const doc = await extractDocument(file("contratto.docx", bytes(fx.docx)));
    expect(doc.kind).toBe("docx");
    expect(doc.text).toContain("Contratto di prova");
    expect(doc.text).toContain("Primo paragrafo con accenti: perché, città, più.");
    expect(doc.text).toMatch(/Cella A\s+Cella B/);
    expect(doc.text.trimEnd().endsWith("Ultimo paragrafo.")).toBe(true);
  });
  it("reads a Word text box once, keeps tabs and line breaks, skips deleted text", () => {
    const xml = `<w:document ${W} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>
      <w:p><w:r><w:t>Uno</w:t><w:tab/><w:t xml:space="preserve">due &amp; tre</w:t><w:br/><w:t>quattro</w:t></w:r><w:del><w:r><w:delText>cancellato</w:delText></w:r></w:del></w:p>
      <w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent><w:p><w:r><w:t>Riquadro</w:t></w:r></w:p></w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent><w:p><w:r><w:t>Riquadro</w:t></w:r></w:p></w:txbxContent></mc:Fallback></mc:AlternateContent></w:r></w:p>
    </w:body></w:document>`;
    const text = docxXmlToText(xml);
    expect(text).toContain("Uno\tdue & tre\nquattro");
    expect(text).not.toContain("cancellato");
    expect(text.match(/Riquadro/g)).toHaveLength(1);
  });
  it("refuses an empty Word document, a password-protected one and the old .doc format", async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(await refused(file("vuoto.docx", bytes(fx.emptyDocx)))).toBe("no-text");
    expect(await refused(file("protetto.docx", ole))).toBe("encrypted");
    expect(await refused(file("vecchio.doc", ole))).toBe("legacy-doc");
  });

  it("reads TXT and MD in UTF-8, UTF-16 and Windows encoding", async () => {
    expect((await extractDocument(file("note.txt", "Perché no?\r\nSeconda riga\r\n"))).text).toBe("Perché no?\nSeconda riga");
    expect((await extractDocument(file("LEGGIMI.MD", "# Titolo\n\ntesto"))).kind).toBe("md");
    expect((await extractDocument(file("guida.markdown", "# Guida"))).kind).toBe("md");
    const utf16 = new Uint8Array([0xff, 0xfe, ...[..."città"].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);
    expect((await extractDocument(file("u16.txt", utf16))).text).toBe("città");
    expect((await extractDocument(file("win.txt", new Uint8Array([0x70, 0x69, 0xf9])))).text).toBe("più");
  });
  it("refuses unsupported types, empty files and files over the size or text limits", async () => {
    expect(await refused(file("foto.png", "x"))).toBe("unsupported");
    expect(await refused(file("senza-estensione", "x"))).toBe("unsupported");
    expect(await refused(file("vuoto.txt", ""))).toBe("empty-file");
    expect(await refused(file("spazi.txt", "  \n \n"))).toBe("no-text");
    const big = (name: string, size: number) => Object.defineProperty(file(name, "x"), "size", { value: size });
    expect(await refused(big("grande.txt", DOC_LIMITS.bytes.txt + 1))).toBe("too-large");
    expect(await refused(big("grande.pdf", DOC_LIMITS.bytes.pdf + 1))).toBe("too-large");
    expect(await refused(big("grande.docx", DOC_LIMITS.bytes.docx + 1))).toBe("too-large");
    expect(await refused(file("lungo.txt", "parola ".repeat(DOC_LIMITS.chars / 7 + 10)))).toBe("too-long");
    expect(await refused(file("lungo.docx", docxOf(`<w:p><w:r><w:t>${"parola ".repeat(DOC_LIMITS.chars / 7 + 10)}</w:t></w:r></w:p>`)))).toBe("too-long");
  });
  it("explains every refusal in Italian and in English, naming the file", () => {
    const codes: DocErrorCode[] = ["unsupported", "legacy-doc", "too-large", "too-many-pages", "too-long", "empty-file", "encrypted", "no-text", "corrupt"];
    const seen = new Set<string>();
    for (const code of codes) {
      const [it, en] = documentErrorText(new DocumentError(code, "file.pdf", 50 * 1024 * 1024));
      expect(it).toContain("file.pdf");
      expect(en).toContain("file.pdf");
      expect(it).not.toBe(en);
      seen.add(en);
    }
    expect(seen.size).toBe(codes.length);
    expect(documentErrorText(new DocumentError("encrypted", "a.pdf"))[0]).toMatch(/password/);
    expect(documentErrorText(new DocumentError("no-text", "a.pdf"))[1]).toMatch(/scan/);
  });
});
