import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { useApp } from "./store";

const STEPS = 6;

/** First-start tutorial; it can be replayed from the gear menu. */
export function Tutorial() {
  const { tutorialOpen, closeTutorial } = useApp();
  const { t } = useI18n();
  const [step, setStep] = useState(1);
  useEffect(() => {
    if (tutorialOpen) setStep(1);
  }, [tutorialOpen]);
  return (
    <Dialog open={tutorialOpen} onOpenChange={(open) => { if (!open) closeTutorial(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="mb-2 flex items-center gap-3">
            <img src="/mylai-logo.webp" alt="" width={72} height={72} className="rounded-2xl" />
            <span className="text-xs text-muted-foreground">{t("tutorial.step", { n: step, total: STEPS })}</span>
          </div>
          <DialogTitle>{t(`tutorial.${step}.title`)}</DialogTitle>
          <DialogDescription className="min-h-20 text-sm leading-relaxed">{t(`tutorial.${step}.body`)}</DialogDescription>
        </DialogHeader>
        <div className="progress" aria-hidden="true"><div style={{ width: `${(step / STEPS) * 100}%` }} /></div>
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="linkbtn" onClick={closeTutorial}>{t("common.skip")}</button>
          <div className="flex gap-2">
            <button type="button" className="btn ghost" disabled={step === 1} onClick={() => setStep((s) => s - 1)}>{t("common.back")}</button>
            {step < STEPS
              ? <button type="button" className="btn" onClick={() => setStep((s) => s + 1)}>{t("common.next")}</button>
              : <button type="button" className="btn" onClick={closeTutorial}>{t("common.done")}</button>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
