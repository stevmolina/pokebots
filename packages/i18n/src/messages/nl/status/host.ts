import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Deze Pokebots is geregistreerd voor WebRTC-toegang.",
  "status.host.keyRotated": "Serversleutel gewijzigd. Gekoppelde apparaten blijven gekoppeld.",
  "status.host.identityUpdated": "Serveridentiteit bijgewerkt.",
  "status.host.starting": "WebRTC-host starten…",
  "status.host.ready": "Deze Pokebots is klaar voor WebRTC-verbindingen.",
  "status.host.signalLost": "Andere apparaten kunnen deze Pokebots nu niet bereiken. Hij maakt opnieuw verbinding.",
  "status.host.stopping": "Deze Pokebots privé maken…",
  "status.host.private": "Deze Pokebots is privé.",
  "status.host.removed": "Deze Pokebots is uit je account verwijderd. Publiceer hem opnieuw om hem te delen.",
  "status.host.bridgeRoomNotice": "Een kanaal dat Pokebots-servers delen. Elk bericht noemt zijn server.",
  "status.host.bridgeJoinedNote": "{person} heeft #{channel} toegevoegd op {server}.",
  "status.host.bridgeLeftNote": "{server} heeft deze ruimte verlaten.",
  "status.host.bridgeLinkedNote":
    "{person} heeft dit kanaal aan de ruimte {room} gekoppeld. Berichten hier gaan nu naar elke server in de ruimte.",
  "status.host.bridgeUnlinkedNote": "{person} heeft dit kanaal losgekoppeld van de ruimte {room}.",
  "status.host.sharedRoomStopped": "De bots zijn bij de limiet gestopt. Stuur een bericht om ze te laten doorgaan.",
  "status.host.sharedRoomNoToolFree":
    "Ik kan hier nog niet antwoorden. Mijn eigenaar kan dit veranderen: open in Instellingen Aanbieders en verbind Claude, ChatGPT, DeepSeek of OpenRouter.",
  "status.host.sharedRoomGuestBusy": "Er zijn hier te veel verzoeken voor de bots. Probeer het later opnieuw.",
  "status.host.sharedRoomAskedOwner": "Ik heb het mijn eigenaar gevraagd.",
  "status.host.sharedRoomOwnerWaiting": "Ik wacht nog op een antwoord van mijn eigenaar. Vraag het me later opnieuw.",
  "status.host.sharedRoomActionStarted":
    "{agent} werkt aan de actie die je hebt goedgekeurd. Alleen jij krijgt het resultaat.",
  "status.host.sharedRoomActionFailed":
    "{agent} heeft de actie die je hebt goedgekeurd niet voltooid. De sessie toont waarom.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} is niet begonnen met de actie die je goedkeurde. Misschien heeft de agent te veel open sessies, of zit die niet meer in deze kamer.",
  "status.host.sharedRoomActionKept":
    "{agent} is klaar met de actie die je goedkeurde, maar kan nu niet antwoorden in deze kamer. Het resultaat staat in de sessie van de agent.",
  "status.host.sharedRoomUnreadable": "Daar kon ik geen antwoord op geven. Vraag het me nog eens op een andere manier.",
  "status.host.sharedRoomFileUnavailable": "Bestand niet beschikbaar: {name}",
  "status.host.sharedRoomJoined": "{person} is bij de ruimte gekomen.",
  "status.host.sharedRoomLeft": "{person} heeft de ruimte verlaten.",
  "status.host.sharedRoomMemberRemoved": "{person} is uit de ruimte verwijderd.",
  "status.host.sharedRoomRenamed": "De ruimte heet nu {name}.",
  "status.host.sharedRoomNewOwner": "{person} is nu eigenaar van de ruimte.",
} as const satisfies PartialTranslation<typeof source>;
