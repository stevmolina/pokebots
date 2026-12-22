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
  "status.host.sharedRoomStopped": "Die Bots haben am Limit angehalten. Sende eine Nachricht, damit sie weitermachen.",
  "status.host.sharedRoomNoToolFree":
    "Ich kann hier noch nicht antworten. Mein Besitzer kann das ändern: in den Einstellungen „Anbieter“ öffnen und Claude, ChatGPT, DeepSeek oder OpenRouter verbinden.",
  "status.host.sharedRoomGuestBusy": "Hier gibt es zu viele Anfragen an die Bots. Versuche es später noch einmal.",
  "status.host.sharedRoomAskedOwner": "Ich habe meinen Besitzer gefragt.",
  "status.host.sharedRoomOwnerWaiting":
    "Ich warte noch auf eine Antwort meines Besitzers. Frag mich später noch einmal.",
  "status.host.sharedRoomActionStarted":
    "{agent} arbeitet an der Aktion, der du zugestimmt hast. Nur du bekommst das Ergebnis.",
  "status.host.sharedRoomActionFailed":
    "{agent} hat die Aktion, der du zugestimmt hast, nicht beendet. Die Sitzung zeigt den Grund.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} hat die Aktion, die du genehmigt hast, nicht gestartet. Vielleicht hat er zu viele offene Sitzungen oder ist nicht mehr in diesem Raum.",
  "status.host.sharedRoomActionKept":
    "{agent} hat die Aktion, die du genehmigt hast, beendet, kann in diesem Raum aber gerade nicht antworten. Das Ergebnis steht in seiner Sitzung.",
  "status.host.sharedRoomUnreadable": "Das konnte ich nicht beantworten. Frag mich noch einmal anders.",
  "status.host.sharedRoomFileUnavailable": "Datei nicht verfügbar: {name}",
  "status.host.sharedRoomJoined": "{person} ist dem Raum beigetreten.",
  "status.host.sharedRoomLeft": "{person} hat den Raum verlassen.",
  "status.host.sharedRoomMemberRemoved": "{person} wurde aus dem Raum entfernt.",
  "status.host.sharedRoomRenamed": "Der Raum heißt jetzt {name}.",
  "status.host.sharedRoomNewOwner": "{person} ist jetzt Eigentümer des Raums.",
} as const satisfies PartialTranslation<typeof source>;
