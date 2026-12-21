import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { APP_REPO, APP_VERSION, ENGINE_RELEASE_URL } from "@/lib/mylai/app-config";
import type { Licenses } from "@/lib/mylai/desktop";
import { useApp } from "./store";

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const app = useApp();
  const { t, L } = useI18n();
  const [licenses, setLicenses] = useState<Licenses | null>(null);
  useEffect(() => {
    if (open && app.bridge && !licenses) void app.bridge.app.licenses().then(setLicenses);
  }, [open, app.bridge, licenses]);
  const openUrl = (url: string) => (app.bridge ? void app.bridge.app.openExternal(url) : window.open(url, "_blank", "noopener"));
  const repo = app.appInfo?.appRepo ?? APP_REPO;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-4">
            <img src="/mylai-logo.webp" alt="myLai" width={88} height={88} className="rounded-2xl" />
            <div>
              <DialogTitle>myLai {app.appInfo?.version ?? APP_VERSION}</DialogTitle>
              <DialogDescription>{L("my Local AI: intelligenza artificiale sul tuo computer. Gratuita e open source.", "my Local AI: artificial intelligence on your own computer. Free and open source.")}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p>{L("myLai è distribuita con licenza Apache 2.0 da Apprentice Technology.", "myLai is released under the Apache 2.0 license by Apprentice Technology.")}</p>
          <p>{L("Il motore di inferenza è colibri v2.4.0, Copyright 2026 Vincenzo Fornaro, licenza Apache 2.0. myLai usa i file ufficiali della release senza modificarli e senza ricompilarli. myLai non è affiliata a colibri né a Unsloth.", "The inference engine is colibri v2.4.0, Copyright 2026 Vincenzo Fornaro, Apache 2.0 license. myLai uses the official release files, unmodified and not recompiled. myLai is not affiliated with colibri or Unsloth.")}</p>
          <p>{L("Privacy: nessun account, nessun tracciamento, nessun dato inviato a noi. Chat, dataset e impostazioni restano su questo computer.", "Privacy: no accounts, no tracking, no data sent to us. Chats, datasets and settings stay on this computer.")}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn ghost" onClick={() => openUrl(`https://github.com/${repo.owner}/${repo.repo}`)}>{L("Codice di myLai su GitHub", "myLai source on GitHub")}</button>
            <button type="button" className="btn ghost" onClick={() => openUrl(ENGINE_RELEASE_URL)}>{L("Release di colibri v2.4.0", "colibri v2.4.0 release")}</button>
          </div>
          {licenses ? (
            <>
              {([[L("Licenza di myLai", "myLai license"), licenses.mylai.notice + "\n\n" + licenses.mylai.license], [L("colibri: NOTICE", "colibri: NOTICE"), licenses.colibri.notice], [L("colibri: come è usato e modifiche", "colibri: how it is used and modifications"), licenses.colibri.modifications], [L("colibri: licenza", "colibri: license"), licenses.colibri.license], [L("colibri: componenti di terze parti", "colibri: third-party components"), licenses.colibri.thirdParty]] as const).map(([title, text]) => (
                <details key={title} className="rounded-xl border border-border p-3">
                  <summary className="cursor-pointer font-semibold">{title}</summary>
                  <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap text-xs text-muted-foreground">{text}</pre>
                </details>
              ))}
            </>
          ) : (
            <p className="text-muted-foreground">{L("I testi completi delle licenze (LICENSE, NOTICE, THIRD_PARTY_NOTICES) sono inclusi nell'app desktop e nel repository.", "The full license texts (LICENSE, NOTICE, THIRD_PARTY_NOTICES) are included in the desktop app and in the repository.")}</p>
          )}
        </div>
        <button type="button" className="btn ghost" onClick={() => onOpenChange(false)}>{t("common.close")}</button>
      </DialogContent>
    </Dialog>
  );
}
