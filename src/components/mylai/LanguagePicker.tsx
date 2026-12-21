import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { LANGUAGES, orderedLanguages } from "@/lib/i18n/languages";

// Flag artwork bundled with the app: src/assets/flags, copied from flag-icons (MIT), only the countries the 50 languages use.
const flagFiles = import.meta.glob<string>("../../assets/flags/*.svg", { eager: true, query: "?url", import: "default" });
const FLAGS: Record<string, string> = {};
for (const [file, url] of Object.entries(flagFiles)) {
  const code = /\/([a-z]{2})\.svg$/.exec(file)?.[1];
  if (code) FLAGS[code] = url;
}
export const Flag = ({ country }: { country: string }) => <img aria-hidden="true" alt="" src={FLAGS[country] ?? ""} width={22} height={16} className="ml-flag" />;

export const flagFor = (lang: string) => LANGUAGES.find(([code]) => code === lang)?.[2] ?? "gb";

/** The 50 languages: native name and flag artwork bundled with the app (works offline). */
export function LanguagePicker({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { lang, system, setLang, t } = useI18n();
  const [query, setQuery] = useState("");
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orderedLanguages(system).filter(([code, name]) => !q || name.toLowerCase().includes(q) || code.includes(q));
  }, [system, query]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("menu.languages")}</DialogTitle>
          <DialogDescription>{t("lang.note")}</DialogDescription>
        </DialogHeader>
        <input className="inp" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} aria-label={t("common.search")} />
        <div className="max-h-[50vh] overflow-y-auto" role="listbox" aria-label={t("menu.languages")}>
          {list.map(([code, name, country]) => (
            <button key={code} type="button" role="option" aria-selected={lang === code} lang={code} className={"ml-langrow" + (lang === code ? " on" : "")} onClick={() => { setLang(code); onOpenChange(false); }}>
              <Flag country={country} />
              <span className="flex-1">{name}</span>
              {system === code ? <span className="badge">{t("menu.system")}</span> : null}
              {lang === code ? <Check size={16} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
