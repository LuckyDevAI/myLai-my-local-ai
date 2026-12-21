export const fmtTps = (v: number) => (v >= 10 ? v.toFixed(1) : v.toFixed(2));
export const fmtGB = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));
export const fmtInt = (v: number, lang = "it") => Math.round(v).toLocaleString(lang);
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const bytesToGB = (bytes: number | null | undefined) => (bytes ? bytes / 1e9 : 0);

export function downloadText(name: string, text: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
