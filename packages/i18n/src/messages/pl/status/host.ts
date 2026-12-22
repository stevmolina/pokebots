import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Zarejestrowano ten Pokebots do dostępu przez WebRTC.",
  "status.host.keyRotated": "Zmieniono klucz serwera. Sparowane urządzenia pozostają sparowane.",
  "status.host.identityUpdated": "Zaktualizowano tożsamość serwera.",
  "status.host.starting": "Uruchamianie hosta WebRTC…",
  "status.host.ready": "Ten Pokebots jest gotowy na połączenia WebRTC.",
  "status.host.signalLost": "Inne urządzenia nie mogą teraz połączyć się z tym Pokebotsem. Łączy się ponownie.",
  "status.host.stopping": "Ustawianie tego serwera Pokebots jako prywatnego…",
  "status.host.private": "Ten Pokebots jest prywatny.",
  "status.host.removed": "Ten Pokebots został usunięty z Twojego konta. Opublikuj go ponownie, aby go udostępnić.",
  "status.host.bridgeRoomNotice": "Kanał wspólny dla serwerów Pokebots. Każda wiadomość podaje swój serwer.",
  "status.host.bridgeJoinedNote": "{person} dodaje #{channel} na {server}.",
  "status.host.bridgeLeftNote": "{server} opuszcza ten pokój.",
  "status.host.bridgeLinkedNote":
    "{person} łączy ten kanał z pokojem {room}. Wiadomości stąd trafiają teraz do każdego serwera w pokoju.",
  "status.host.bridgeUnlinkedNote": "{person} odłącza ten kanał od pokoju {room}.",
  "status.host.sharedRoomStopped": "Boty zatrzymały się na limicie. Wyślij wiadomość, aby mogły kontynuować.",
  "status.host.sharedRoomNoToolFree":
    "Nie mogę tu jeszcze odpowiadać. Mój właściciel może to zmienić: w Ustawieniach otwórz sekcję Dostawcy i połącz Claude, ChatGPT, DeepSeek lub OpenRouter.",
  "status.host.sharedRoomGuestBusy": "Jest tu zbyt wiele próśb do botów. Spróbuj później.",
  "status.host.sharedRoomAskedOwner": "Zapytałem swojego właściciela.",
  "status.host.sharedRoomOwnerWaiting": "Wciąż czekam na odpowiedź właściciela. Zapytaj mnie ponownie później.",
  "status.host.sharedRoomActionStarted":
    "{agent} pracuje nad działaniem, które zatwierdzono. Wynik otrzymasz tylko Ty.",
  "status.host.sharedRoomActionFailed": "{agent} nie ukończył zatwierdzonego działania. Przyczynę pokazuje jego sesja.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} nie rozpoczął działania, które zatwierdzono. Może mieć za dużo otwartych sesji albo nie ma go już w tym pokoju.",
  "status.host.sharedRoomActionKept":
    "{agent} zakończył działanie, które zatwierdzono, ale nie może teraz odpowiadać w tym pokoju. Wynik jest w jego sesji.",
  "status.host.sharedRoomUnreadable": "Nie udało mi się na to odpowiedzieć. Zapytaj mnie jeszcze raz w inny sposób.",
  "status.host.sharedRoomFileUnavailable": "Plik niedostępny: {name}",
  "status.host.sharedRoomJoined": "{person} dołącza do pokoju.",
  "status.host.sharedRoomLeft": "{person} opuszcza pokój.",
  "status.host.sharedRoomMemberRemoved": "{person} – usunięto z pokoju.",
  "status.host.sharedRoomRenamed": "Pokój nazywa się teraz {name}.",
  "status.host.sharedRoomNewOwner": "{person} jest teraz właścicielem pokoju.",
} as const satisfies PartialTranslation<typeof source>;
