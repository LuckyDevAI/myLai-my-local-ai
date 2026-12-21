import { CORE } from "@/lib/i18n";

export const FAQ_IDS = ["what", "account", "models", "python", "train", "updates"] as const;

const words = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);

/** The frequent question that best matches `question`, searched in the user's language, English and Italian. */
export function matchFaq(question: string, lang: string): (typeof FAQ_IDS)[number] | null {
  const asked = new Set(words(question));
  if (!asked.size) return null;
  let best: { id: (typeof FAQ_IDS)[number]; score: number } | null = null;
  for (const id of FAQ_IDS) {
    let score = 0;
    for (const code of new Set([lang, "en", "it"])) {
      const dict = CORE[code];
      if (!dict) continue;
      const q = new Set(words(dict[`faq.${id}.q`] ?? ""));
      const a = new Set(words(dict[`faq.${id}.a`] ?? ""));
      let s = 0;
      for (const w of asked) s += q.has(w) ? 2 : a.has(w) ? 1 : 0;
      score = Math.max(score, s);
    }
    if (!best || score > best.score) best = { id, score };
  }
  return best && best.score >= 2 ? best.id : null;
}

/** A prefilled public issue on the project's GitHub page: no email address is involved. */
export function issueUrl(repo: { owner: string; repo: string }, category: string, subject: string, message: string, context: string): string {
  const body = `${message.trim()}\n\n---\n${context}`;
  const params = new URLSearchParams({ title: subject.trim(), body, labels: category });
  return `https://github.com/${repo.owner}/${repo.repo}/issues/new?${params.toString()}`;
}
