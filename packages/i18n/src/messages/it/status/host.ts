import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Questo Pokebots è stato registrato per l'accesso WebRTC.",
  "status.host.keyRotated": "Chiave del server cambiata. I dispositivi associati restano associati.",
  "status.host.identityUpdated": "Identità del server aggiornata.",
  "status.host.starting": "Avvio dell'host WebRTC…",
  "status.host.ready": "Questo Pokebots è pronto per le connessioni WebRTC.",
  "status.host.signalLost": "Gli altri dispositivi non possono raggiungere questo Pokebots ora. Si ricollega.",
  "status.host.stopping": "Questo Pokebots sta diventando privato…",
  "status.host.private": "Questo Pokebots è privato.",
  "status.host.removed": "Questo Pokebots è stato rimosso dal tuo account. Pubblicalo di nuovo per condividerlo.",
  "status.host.bridgeRoomNotice": "Un canale condiviso da server Pokebots. Ogni messaggio indica il suo server.",
  "status.host.bridgeJoinedNote": "{person} ha aggiunto #{channel} su {server}.",
  "status.host.bridgeLeftNote": "{server} ha lasciato questa stanza.",
  "status.host.bridgeLinkedNote":
    "{person} ha collegato questo canale alla stanza {room}. Ora i messaggi qui vanno a ogni server della stanza.",
  "status.host.bridgeUnlinkedNote": "{person} ha scollegato questo canale dalla stanza {room}.",
  "status.host.sharedRoomStopped": "I bot si sono fermati al limite. Invia un messaggio per farli continuare.",
  "status.host.sharedRoomNoToolFree":
    "Non posso ancora rispondere qui. Il mio proprietario può cambiarlo: in Impostazioni, apri Provider e collega Claude, ChatGPT, DeepSeek o OpenRouter.",
  "status.host.sharedRoomGuestBusy": "Ci sono troppe richieste per i bot qui. Riprova più tardi.",
  "status.host.sharedRoomAskedOwner": "Ho chiesto al mio proprietario.",
  "status.host.sharedRoomOwnerWaiting":
    "Aspetto ancora una risposta dal mio proprietario. Chiedimelo di nuovo più tardi.",
  "status.host.sharedRoomActionStarted": "{agent} lavora all'azione che hai approvato. Solo tu ricevi il risultato.",
  "status.host.sharedRoomActionFailed":
    "{agent} non ha completato l'azione che hai approvato. La sua sessione mostra il motivo.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} non ha avviato l'azione che hai approvato. Può avere troppe sessioni aperte, oppure non è più in questa stanza.",
  "status.host.sharedRoomActionKept":
    "{agent} ha finito l'azione che hai approvato, ma ora non può rispondere in questa stanza. Il risultato è nella sua sessione.",
  "status.host.sharedRoomUnreadable": "Non sono riuscito a rispondere. Chiedimelo di nuovo in un altro modo.",
  "status.host.sharedRoomFileUnavailable": "File non disponibile: {name}",
  "status.host.sharedRoomJoined": "{person} è entrato nella stanza.",
  "status.host.sharedRoomLeft": "{person} ha lasciato la stanza.",
  "status.host.sharedRoomMemberRemoved": "{person} è stato rimosso dalla stanza.",
  "status.host.sharedRoomRenamed": "La stanza ora si chiama {name}.",
  "status.host.sharedRoomNewOwner": "{person} è ora il proprietario della stanza.",
} as const satisfies PartialTranslation<typeof source>;
