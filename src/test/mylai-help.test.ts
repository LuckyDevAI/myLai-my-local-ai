import { describe, expect, it } from "vitest";
import { guideAnswer, guideContext } from "@/lib/mylai/help";

describe("Offline myLai instructions", () => {
  it("explains how to start without requiring a running model", () => {
    expect(guideAnswer("Come funziona myLai?", "it")).toContain("Avvia il motore");
    expect(guideAnswer("How do I start myLai?", "en")).toContain("Start the engine");
  });
  it("answers specific memory questions instead of generic startup", () => {
    expect(guideAnswer("Come funziona la RAM con SSD?", "it")).toContain("soltanto la parte che non entra");
  });
  it("distinguishes real training from simulation", () => {
    expect(guideAnswer("Come funziona l'addestramento?", "it")).toContain("servizio trainer separato");
    expect(guideAnswer("Come funziona l'addestramento?", "it")).toContain("non modifica un modello reale");
  });
  it("does not claim remote connections keep all content on the device", () => {
    expect(guideAnswer("privacy", "it")).toContain("inviati a quell'indirizzo");
    expect(guideContext("en")).toContain("not promises for yours");
  });
  it("leaves unrelated questions for the existing assistant", () => {
    expect(guideAnswer("Qual è la capitale della Francia?", "it")).toBeNull();
  });
});