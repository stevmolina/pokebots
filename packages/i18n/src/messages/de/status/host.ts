import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Dieser Pokebots wurde für den WebRTC-Zugriff registriert.",
  "status.host.keyRotated": "Serverschlüssel geändert. Gekoppelte Geräte bleiben gekoppelt.",
  "status.host.identityUpdated": "Serveridentität aktualisiert.",
  "status.host.starting": "WebRTC-Host wird gestartet…",
  "status.host.ready": "Dieser Pokebots ist für WebRTC-Verbindungen bereit.",
  "status.host.signalLost": "Andere Geräte erreichen diesen Pokebots gerade nicht. Er verbindet sich erneut.",
  "status.host.stopping": "Dieser Pokebots wird auf privat gesetzt…",
  "status.host.private": "Dieser Pokebots ist privat.",
  "status.host.removed":
    "Dieser Pokebots wurde aus deinem Konto entfernt. Veröffentliche ihn erneut, um ihn zu teilen.",
  "status.host.bridgeRoomNotice": "Ein Kanal, den Pokebots-Server teilen. Jede Nachricht nennt ihren Server.",
  "status.host.bridgeJoinedNote": "{person} hat #{channel} auf {server} hinzugefügt.",
  "status.host.bridgeLeftNote": "{server} hat diesen Raum verlassen.",
  "status.host.bridgeLinkedNote":
    "{person} hat diesen Kanal mit dem Raum {room} verknüpft. Nachrichten hier gehen jetzt an jeden Server im Raum.",
  "status.host.bridgeUnlinkedNote": "{person} hat diesen Kanal vom Raum {room} getrennt.",
} as const satisfies PartialTranslation<typeof source>;
