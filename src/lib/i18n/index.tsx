import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { directionFor, isLang, matchLanguage, type Lang } from "./languages";

/** Menus, tutorial and help: one file per language in ./core, the same keys in each. */
const modules = import.meta.glob<{ default: Record<string, string> }>("./core/*.json", { eager: true });
export const CORE: Record<string, Record<string, string>> = {};
for (const [file, mod] of Object.entries(modules)) {
  const code = /\/([a-z]+)\.json$/.exec(file)?.[1];
  if (code) CORE[code] = mod.default;
}

export function translate(lang: string, key: string, vars?: Record<string, string | number>): string {
  let text = CORE[lang]?.[key] ?? CORE["en"]?.[key] ?? CORE["it"]?.[key] ?? key;
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
  return text;
}

const STORAGE_KEY = "mylai.lang";

interface I18n {
  lang: Lang;
  system: Lang | null;
  setLang: (lang: Lang) => void;
  /** A core string, translated in all 50 languages. */
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** A technical-page string: Italian for Italian, English for every other language. */
  L: (it: string, en: string) => string;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  const [system, setSystem] = useState<Lang | null>(null);

  useEffect(() => {
    const sys = matchLanguage(navigator.language);
    setSystem(sys);
    const saved = localStorage.getItem(STORAGE_KEY);
    setLangState(saved && isLang(saved) ? saved : (sys ?? "en"));
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = directionFor(lang);
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    localStorage.setItem(STORAGE_KEY, next);
    setLangState(next);
  }, []);

  const value = useMemo<I18n>(
    () => ({
      lang,
      system,
      setLang,
      t: (key, vars) => translate(lang, key, vars),
      L: (it, en) => (lang === "it" ? it : en),
    }),
    [lang, system, setLang],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const value = useContext(Ctx);
  if (!value) throw new Error("useI18n outside I18nProvider");
  return value;
}
