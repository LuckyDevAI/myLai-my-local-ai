import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Toaster } from "@/components/ui/sonner";
import { Shell, VIEWS, type View } from "@/components/mylai/Shell";
import { AppProvider } from "@/components/mylai/store";
import { AgentsView } from "@/components/mylai/views/AgentsView";
import { ChatView } from "@/components/mylai/views/ChatView";
import { HistoryView, LogsView } from "@/components/mylai/views/HistoryView";
import { HubView } from "@/components/mylai/views/HubView";
import { InferenceView } from "@/components/mylai/views/InferenceView";
import { SettingsView } from "@/components/mylai/views/SettingsView";
import { TrainView } from "@/components/mylai/views/TrainView";
import { StatisticsView } from "@/components/mylai/views/StatisticsView";
import { I18nProvider } from "@/lib/i18n";

const isView = (value: unknown): value is View => typeof value === "string" && (VIEWS as readonly string[]).includes(value);

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { view?: View; period?: string; includeSim?: boolean; modelCategory?: string; showAllModels?: boolean } => {
    const view = search["view"];
    return {
      ...(isView(view) ? { view } : {}),
      ...(typeof search["period"] === "string" ? { period: search["period"] } : {}),
      ...(typeof search["includeSim"] === "boolean" ? { includeSim: search["includeSim"] } : {}),
      ...(typeof search["modelCategory"] === "string" ? { modelCategory: search["modelCategory"] } : {}),
      ...(typeof search["showAllModels"] === "boolean" ? { showAllModels: search["showAllModels"] } : {}),
    };
  },
  head: () => ({
    meta: [
      { title: "myLai — my Local AI" },
      { name: "description", content: "myLai runs and trains AI models on your own computer: free, open source, no account. Desktop app for Windows, macOS and Linux." },
      { property: "og:title", content: "myLai — my Local AI" },
      { property: "og:description", content: "Run and train AI models on your own computer. Free, open source, no account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  const { view = "hub" } = Route.useSearch();
  // The app reads local settings and the desktop bridge: it renders after the page has loaded.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready)
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <img src="/mylai-logo.webp" alt="myLai" width={160} height={160} className="rounded-3xl" fetchPriority="high" />
      </div>
    );
  return (
    <I18nProvider>
      <AppProvider>
        <Shell view={view}>
          {view === "chat" ? <ChatView /> : null}
          {view === "hub" ? <HubView /> : null}
          {view === "inference" ? <InferenceView /> : null}
          {view === "train" ? <TrainView /> : null}
          {view === "agents" ? <AgentsView /> : null}
          {view === "history" ? <HistoryView /> : null}
          {view === "statistics" ? <StatisticsView /> : null}
          {view === "logs" ? <LogsView /> : null}
          {view === "settings" ? <SettingsView /> : null}
        </Shell>
        <Toaster position="bottom-left" />
      </AppProvider>
    </I18nProvider>
  );
}
