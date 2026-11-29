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
} as const satisfies PartialTranslation<typeof source>;
