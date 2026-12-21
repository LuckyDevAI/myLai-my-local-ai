import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Brain, Check, FlaskConical, GraduationCap, History, Info, LifeBuoy, MessageSquare, Minus, Power, RefreshCw, ScrollText, Settings, SlidersHorizontal, Square, Copy, X, Zap } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import { COMPANY_URL } from "@/lib/mylai/app-config";
import { AboutDialog } from "./AboutDialog";
import { HelpWidget } from "./HelpWidget";
import { Flag, LanguagePicker, flagFor } from "./LanguagePicker";
import { Tutorial } from "./Tutorial";
import { THEME_IDS, useApp, type ThemeId } from "./store";

export const VIEWS = ["chat", "hub", "inference", "train", "history", "logs", "settings"] as const;
export type View = (typeof VIEWS)[number];

const NAV: [View, typeof Brain][] = [["chat", MessageSquare], ["hub", Brain], ["inference", Zap], ["train", FlaskConical], ["history", History], ["logs", ScrollText], ["settings", SlidersHorizontal]];
const SWATCH: Record<ThemeId, string> = { light: "oklch(0.97 0.006 240)", dark: "oklch(0.79 0.13 222)", green: "oklch(0.79 0.16 160)", xmas: "oklch(0.66 0.21 18)" };
const GARLAND = ["var(--err)", "var(--gold)", "var(--acc)", "oklch(0.8 0.15 150)", "var(--err)", "var(--gold)", "var(--acc)", "oklch(0.8 0.15 150)", "var(--err)", "var(--gold)"];

function WindowControls() {
  const { bridge, maximized } = useApp();
  const { t } = useI18n();
  // Real window buttons, only in the desktop app. macOS keeps its native buttons on the left.
  if (!bridge || bridge.platform === "darwin") return null;
  return (
    <>
      <button type="button" className="ml-hbtn" aria-label={t("win.minimize")} title={t("win.minimize")} onClick={() => void bridge.win.minimize()}><Minus size={18} aria-hidden="true" /></button>
      <button type="button" className="ml-hbtn" aria-label={maximized ? t("win.restore") : t("win.maximize")} title={maximized ? t("win.restore") : t("win.maximize")} onClick={() => void bridge.win.toggleMaximize()}>
        {maximized ? <Copy size={15} aria-hidden="true" /> : <Square size={15} aria-hidden="true" />}
      </button>
      <button type="button" className="ml-hbtn close" aria-label={t("win.close")} title={t("win.close")} onClick={() => void bridge.win.close()}><X size={18} aria-hidden="true" /></button>
    </>
  );
}

function GearMenu({ onLanguages, onAbout }: { onLanguages: () => void; onAbout: () => void }) {
  const app = useApp();
  const { t, lang } = useI18n();
  const version = app.appInfo?.version;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="ml-hbtn" aria-label={t("menu.open")} title={t("menu.open")}><Settings size={20} aria-hidden="true" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[80vh] w-72 overflow-y-auto">
        <DropdownMenuItem className="min-h-11 gap-3" onSelect={onLanguages}>
          <Flag country={flagFor(lang)} /> {t("menu.languages")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("menu.themes")}</DropdownMenuLabel>
        {THEME_IDS.map((id) => (
          <DropdownMenuItem key={id} className="min-h-11 gap-3" onSelect={(e) => { e.preventDefault(); app.setTheme(id); }}>
            <span className="swatch" style={{ background: SWATCH[id] }} aria-hidden="true" />
            <span className="flex-1">{t(`menu.theme.${id}`)}</span>
            {app.theme === id ? <Check size={16} aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {app.bridge && app.appInfo?.autostartSupported ? (
          <DropdownMenuItem className="min-h-11 gap-3" onSelect={(e) => {
            e.preventDefault();
            void app.bridge?.app.setAutostart(!app.appInfo?.autostart).then((on) => app.setAppInfo((info) => (info ? { ...info, autostart: on } : info)));
          }}>
            <Power size={16} aria-hidden="true" /><span className="flex-1">{t("menu.autostart")}</span>
            <span className="badge">{app.appInfo.autostart ? t("common.yes") : t("common.no")}</span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem asChild className="min-h-11 gap-3">
          <Link to="/" search={{ view: "settings" }}><RefreshCw size={16} aria-hidden="true" /><span className="flex-1">{t("menu.updates")}</span>{version ? <span className="badge">{version}</span> : null}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 gap-3" onSelect={() => app.setTutorialOpen(true)}><GraduationCap size={16} aria-hidden="true" />{t("menu.tutorial")}</DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 gap-3" onSelect={() => app.setHelpOpen(true)}><LifeBuoy size={16} aria-hidden="true" />{t("menu.help")}</DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 gap-3" onSelect={onAbout}><Info size={16} aria-hidden="true" />{t("menu.about")}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-11" onSelect={() => { if (app.bridge) void app.bridge.app.openExternal(COMPANY_URL); else window.open(COMPANY_URL, "_blank", "noopener"); }}>Apprentice Technology</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Shell({ view, children }: { view: View; children: ReactNode }) {
  const app = useApp();
  const { t } = useI18n();
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  return (
    <div className="ml-app">
      <header className={"ml-header" + (app.bridge?.platform === "darwin" ? " mac" : "")}>
        <Link to="/" search={{ view: "hub" }} className="ml-brand" aria-label="myLai">
          <img src="/mylai-mark.webp" alt="" width={30} height={30} />
          <span><span className="my">my</span><span className="lai">Lai</span></span>
          <small>{t("app.tagline")}</small>
        </Link>
        <div className="flex-1" />
        <GearMenu onLanguages={() => setLanguagesOpen(true)} onAbout={() => setAboutOpen(true)} />
        <WindowControls />
      </header>
      <div className="ml-body">
        <aside className="ml-side">
          {app.theme === "xmas" ? <div className="ml-garland" aria-hidden="true">{GARLAND.map((c, i) => <i key={i} style={{ background: c }} />)}</div> : null}
          <nav className="ml-nav" aria-label="myLai">
            {NAV.map(([id, Icon]) => (
              <Link key={id} to="/" search={{ view: id }} className={view === id ? "on" : ""} aria-current={view === id ? "page" : undefined} title={t(`nav.${id}`)}>
                <Icon size={18} aria-hidden="true" /><span className="lbl">{t(`nav.${id}`)}</span>
              </Link>
            ))}
          </nav>
        </aside>
        <main className="ml-main">{children}</main>
      </div>
      <HelpWidget />
      <Tutorial />
      <LanguagePicker open={languagesOpen} onOpenChange={setLanguagesOpen} />
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
