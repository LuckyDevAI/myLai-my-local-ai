/** The 50 written languages of the interface: code, native name, flag (ISO country for the artwork). */
export const LANGUAGES = [
  ["en", "English", "gb"], ["zh", "中文", "cn"], ["hi", "हिन्दी", "in"], ["es", "Español", "es"], ["ar", "العربية", "sa"],
  ["fr", "Français", "fr"], ["bn", "বাংলা", "bd"], ["pt", "Português", "pt"], ["id", "Bahasa Indonesia", "id"], ["ur", "اردو", "pk"],
  ["ru", "Русский", "ru"], ["de", "Deutsch", "de"], ["ja", "日本語", "jp"], ["mr", "मराठी", "in"], ["vi", "Tiếng Việt", "vn"],
  ["te", "తెలుగు", "in"], ["sw", "Kiswahili", "ke"], ["tr", "Türkçe", "tr"], ["pa", "ਪੰਜਾਬੀ", "in"], ["fil", "Filipino", "ph"],
  ["ta", "தமிழ்", "in"], ["fa", "فارسی", "ir"], ["ko", "한국어", "kr"], ["th", "ไทย", "th"], ["it", "Italiano", "it"],
  ["pl", "Polski", "pl"], ["uk", "Українська", "ua"], ["nl", "Nederlands", "nl"], ["ms", "Bahasa Melayu", "my"], ["he", "עברית", "il"],
  ["gu", "ગુજરાતી", "in"], ["kn", "ಕನ್ನಡ", "in"], ["ml", "മലയാളം", "in"], ["ne", "नेपाली", "np"], ["si", "සිංහල", "lk"],
  ["my", "မြန်မာ", "mm"], ["am", "አማርኛ", "et"], ["ha", "Hausa", "ng"], ["yo", "Yorùbá", "ng"], ["ig", "Igbo", "ng"],
  ["zu", "isiZulu", "za"], ["xh", "isiXhosa", "za"], ["so", "Soomaali", "so"], ["ro", "Română", "ro"], ["hu", "Magyar", "hu"],
  ["cs", "Čeština", "cz"], ["el", "Ελληνικά", "gr"], ["sv", "Svenska", "se"], ["da", "Dansk", "dk"], ["fi", "Suomi", "fi"],
] as const;

export type Lang = (typeof LANGUAGES)[number][0];
export const LANG_CODES: readonly string[] = LANGUAGES.map(([code]) => code);
const RTL = new Set<string>(["ar", "ur", "fa", "he"]);
export const directionFor = (lang: string) => (RTL.has(lang) ? "rtl" : "ltr");
export const isLang = (code: string): code is Lang => LANG_CODES.includes(code);

/** "it-IT" or "it_IT" becomes "it" when it is one of the 50. */
export function matchLanguage(locale: string | null | undefined): Lang | null {
  const code = (locale ?? "").toLowerCase().split(/[-_]/)[0] ?? "";
  if (code === "tl") return "fil";
  return isLang(code) ? code : null;
}

/** The system language first, then the catalog order. */
export function orderedLanguages(system: Lang | null) {
  if (!system) return [...LANGUAGES];
  const first = LANGUAGES.find(([code]) => code === system);
  return first ? [first, ...LANGUAGES.filter(([code]) => code !== system)] : [...LANGUAGES];
}
