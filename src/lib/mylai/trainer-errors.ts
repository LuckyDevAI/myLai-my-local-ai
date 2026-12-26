/** What to tell the user when the training service refuses or cannot be reached: [Italian, English]. */
import type { TrainerErrorCode } from "./trainer-client";

export function trainerErrorText(code: TrainerErrorCode, base: string, status = 0): [string, string] {
  switch (code) {
    case "invalid-url":
      return ["Indirizzo del servizio non valido.", "Invalid service address."];
    case "insecure-key":
      return [
        "Chiave non inviata: questo indirizzo non è cifrato. Usa un indirizzo https, oppure il servizio su questo computer.",
        "Key not sent: this address is not encrypted. Use an https address, or the service on this computer.",
      ];
    case "insecure-token":
      return ["Token non inviato: connessione non cifrata.", "Token not sent: unencrypted connection."];
    case "unauthorized":
      return [
        "Il servizio di addestramento ha rifiutato la chiave (errore 401): manca o non è quella giusta. Copia la chiave mostrata all'avvio del servizio e salvala nel campo «Chiave del servizio».",
        "The training service refused the key (error 401): it is missing or wrong. Copy the key shown when the service starts and save it in the \"Service key\" field.",
      ];
    case "forbidden":
      return [
        "Il servizio di addestramento ha rifiutato la richiesta (errore 403): questo indirizzo o questa origine non sono tra quelli ammessi. Avvia il servizio con --allow-host (e --allow-origin per l'anteprima nel browser).",
        "The training service refused the request (error 403): this address or this origin is not among the allowed ones. Start the service with --allow-host (and --allow-origin for the browser preview).",
      ];
    case "not-found":
      return [
        "Il servizio non trova questo addestramento (errore 404): i suoi file non ci sono più, oppure il servizio installato è una versione precedente senza il confronto. Aggiorna il servizio e ripeti l'addestramento.",
        "The service cannot find this training (error 404): its files are gone, or the installed service is an earlier version without the comparison. Update the service and train again.",
      ];
    case "busy":
      return [
        "Il servizio è occupato o l'addestramento non ha lasciato un adattatore (errore 409): attendi la fine del lavoro in corso, oppure ripeti l'addestramento fino in fondo.",
        "The service is busy or the training left no adapter (error 409): wait for the running work to end, or train again to the end.",
      ];
    case "http":
      return [`Il servizio di addestramento ha risposto con un errore (${status || "?"}).`, `The training service answered with an error (${status || "?"}).`];
    default:
      return [`Servizio di addestramento non raggiungibile su ${base}.`, `Training service not reachable on ${base}.`];
  }
}
