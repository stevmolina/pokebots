import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Una chat da un’altra app non può usare i dispositivi.",
  "error.shiply.agentNotLinked":
    "La persona che ha fatto la richiesta non ha un account Shiply collegato. Può collegarne uno in Dispositivi.",
  "error.shiply.agentSeveralPeople":
    "In questo turno hanno fatto richieste più persone, quindi l’agente non può usare un account Shiply. Una sola persona deve inviare la richiesta.",
  "error.shiply.badAnswer": "Shiply ha inviato una risposta che questa app non può leggere.",
  "error.shiply.codeExpired": "Il codice di collegamento è scaduto. Avvia di nuovo il collegamento.",
  "error.shiply.costChanged": "Il costo del dispositivo è cambiato. Rileggilo prima di approvare.",
  "error.shiply.failed": "L’operazione di Shiply non è riuscita.",
  "error.shiply.linkDenied": "Il collegamento è stato rifiutato nella pagina di Shiply.",
  "error.shiply.linkExpired": "Il collegamento a Shiply è terminato. Collega di nuovo il tuo account.",
  "error.shiply.linkFailed": "Impossibile salvare il collegamento a Shiply su questo computer.",
  "error.shiply.linkRevoked": "Questo collegamento è stato rimosso in Shiply. Collega di nuovo il tuo account.",
  "error.shiply.notLinked": "Nessun account Shiply è collegato.",
  "error.shiply.offerOff": "Questo computer non offre i suoi dispositivi. Attivalo in Dispositivi.",
  "error.shiply.offerUnsupported": "Questo computer non ha simulatori da offrire.",
  "error.shiply.offline": "Shiply non è raggiungibile. Riprova più tardi.",
  "error.shiply.ownerOnly": "Solo il proprietario di questo computer può offrire i suoi dispositivi.",
  "error.shiply.refused": "Shiply ha rifiutato la richiesta ({code}).",
  "error.shiply.replayNotReady": "La registrazione non è pronta.",
  "error.shiply.requestEnded": "Questa richiesta di approvazione è terminata. Avvia di nuovo il dispositivo.",
  "error.shiply.requestNotFound": "Questa richiesta di approvazione non è stata trovata.",
  "error.shiply.unavailable": "Shiply non è disponibile su questo server.",
} as const satisfies PartialTranslation<typeof source>;
