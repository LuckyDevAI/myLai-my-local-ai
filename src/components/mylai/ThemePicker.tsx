import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { THEMES } from "@/lib/mylai/themes";
import { useApp } from "./store";

/** Same compact, searchable picker as languages; the gear menu stays short. */
export function ThemePicker({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, L } = useI18n();
  const app = useApp();
  const [query, setQuery] = useState("");
  const list = useMemo(() => THEMES.map((theme) => ({ ...theme, label: theme.name || t(`menu.theme.${theme.id}`) }))
    .filter((theme) => theme.label.toLowerCase().includes(query.trim().toLowerCase())), [t, query]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("menu.themes")}</DialogTitle>
          <DialogDescription>{L("Scegli l’aspetto di myLai. La scelta viene conservata su questo dispositivo.", "Choose myLai’s appearance. Your choice is saved on this device.")}</DialogDescription>
        </DialogHeader>
        <input className="inp" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} aria-label={t("common.search")} />
        <div className="max-h-[50vh] overflow-y-auto" role="listbox" aria-label={t("menu.themes")}>
          {list.map((theme) => (
            <button key={theme.id} type="button" role="option" aria-selected={app.theme === theme.id} className={"ml-langrow" + (app.theme === theme.id ? " on" : "")}
              onClick={() => { app.setTheme(theme.id); onOpenChange(false); }}>
              <span className="swatch" style={{ background: theme.swatch }} aria-hidden="true" />
              <span aria-hidden="true">{theme.emoji}</span>
              <span className="flex-1">{theme.label}</span>
              {app.theme === theme.id ? <Check size={16} aria-hidden="true" /> : null}
            </button>
          ))}
          {list.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{L("Nessun tema trovato.", "No themes found.")}</p> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}