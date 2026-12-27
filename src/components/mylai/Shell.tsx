import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { BarChart3, Bot, Brain, ChevronRight, Palette, FlaskConical, GraduationCap, History, Info, LifeBuoy, MessageSquare, Minus, PanelLeft, Power, RefreshCw, ScrollText, Settings, SlidersHorizontal, Square, Copy, X, Zap } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import { COMPANY_URL } from "@/lib/mylai/app-config";
import { AboutDialog } from "./AboutDialog";
import { HelpWidget } from "./HelpWidget";
import { Flag, LanguagePicker, flagFor } from "./LanguagePicker";
import { Tutorial } from "./Tutorial";
import { useApp } from "./store";
import { ThemePicker } from "./ThemePicker";
import { ChatSidebarHost } from "./chat-sidebar-host";

export const VIEWS = ["chat", "hub", "inference", "train", "agents", "history", "statistics", "logs", "settings"] as const;
export type View = (typeof VIEWS)[number];

const NAV: [View, typeof Brain][] = [["chat", MessageSquare], ["hub", Brain], ["inference", Zap], ["train", FlaskConical], ["agents", Bot], ["history", History], ["statistics", BarChart3], ["logs", ScrollText], ["settings", SlidersHorizontal]];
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

function GearMenu({ onLanguages, onThemes, onAbout }: { onLanguages: () => void; onThemes: () => void; onAbout: () => void }) {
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
        <DropdownMenuItem className="min-h-11 gap-3" onSelect={onThemes}>
          <Palette size={18} aria-hidden="true" /><span className="flex-1">{t("menu.themes")}</span><ChevronRight size={16} aria-hidden="true" />
        </DropdownMenuItem>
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
  const { t, L } = useI18n();
  const [sidebarHost, setSidebarHost] = useState<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const [themesOpen, setThemesOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  return (
    <div className="ml-app">
      <header className={"ml-header" + (app.bridge?.platform === "darwin" ? " mac" : "")}>
        <button type="button" className="ml-hbtn" onClick={() => setCollapsed((v) => !v)} aria-expanded={!collapsed} aria-label={collapsed ? L("Apri menu laterale", "Expand sidebar") : L("Riduci menu a icone", "Collapse sidebar to icons")}><PanelLeft size={20} aria-hidden="true" /></button>
        <Link to="/" search={{ view: "hub" }} className="ml-brand" aria-label="myLai">
          <img src="/mylai-mark.webp" alt="" width={30} height={30} />
          <span><span className="my">my</span><span className="lai">Lai</span></span>
          <small><span className="brand-my">my</span>{" "}<span className="brand-local">Local AI</span></small>
        </Link>
        <div className="flex-1" />
        <GearMenu onLanguages={() => setLanguagesOpen(true)} onThemes={() => setThemesOpen(true)} onAbout={() => setAboutOpen(true)} />
        <WindowControls />
      </header>
      <div className="ml-body">
        <aside className={"ml-side" + (collapsed ? " mini" : "")}>
          {app.theme === "xmas" ? <div className="ml-garland" aria-hidden="true">{GARLAND.map((c, i) => <i key={i} style={{ background: c }} />)}</div> : null}
          <nav className="ml-nav" aria-label="myLai">
            {NAV.map(([id, Icon]) => (
              <div key={id}>
              <Link to="/" search={{ view: id }} className={view === id ? "on" : ""} aria-current={view === id ? "page" : undefined} title={t(`nav.${id}`)}>
                <Icon size={18} aria-hidden="true" /><span className="lbl">{t(`nav.${id}`)}</span>
              </Link>
              {id === "chat" ? <div ref={setSidebarHost} className="chat-sidebar-slot" hidden={view !== "chat" || collapsed} /> : null}
              </div>
            ))}
          </nav>
        </aside>
        <main className="ml-main"><ChatSidebarHost.Provider value={sidebarHost}>{children}</ChatSidebarHost.Provider></main>
      </div>
      <HelpWidget />
      <Tutorial />
      <LanguagePicker open={languagesOpen} onOpenChange={setLanguagesOpen} />
      <ThemePicker open={themesOpen} onOpenChange={setThemesOpen} />
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
