/**
 * pdf.js, loaded only when a PDF is attached. Its worker comes from the installed package and is
 * served by the app itself: nothing is fetched from the network.
 */
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}
