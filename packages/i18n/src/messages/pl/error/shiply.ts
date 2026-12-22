import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Czat z innej aplikacji nie może używać urządzeń.",
  "error.shiply.agentNotLinked":
    "Osoba, która o to prosi, nie ma połączonego konta Shiply. Może je połączyć w sekcji Urządzenia.",
  "error.shiply.agentSeveralPeople":
    "W tej turze prosiło kilka osób, więc agent nie może użyć konta Shiply. Prośbę musi wysłać jedna osoba.",
  "error.shiply.badAnswer": "Shiply wysłało odpowiedź, której ta aplikacja nie może odczytać.",
  "error.shiply.codeExpired": "Kod łączenia wygasł. Rozpocznij łączenie od nowa.",
  "error.shiply.costChanged": "Koszt urządzenia się zmienił. Przeczytaj go ponownie przed zatwierdzeniem.",
  "error.shiply.failed": "Operacja Shiply nie powiodła się.",
  "error.shiply.linkDenied": "Połączenie odrzucono na stronie Shiply.",
  "error.shiply.linkExpired": "Połączenie z Shiply się zakończyło. Połącz konto ponownie.",
  "error.shiply.linkFailed": "Nie można zapisać połączenia z Shiply na tym komputerze.",
  "error.shiply.linkRevoked": "To połączenie usunięto w Shiply. Połącz konto ponownie.",
  "error.shiply.notLinked": "Żadne konto Shiply nie jest połączone.",
  "error.shiply.offerOff": "Ten komputer nie udostępnia swoich urządzeń. Włącz to w sekcji Urządzenia.",
  "error.shiply.offerUnsupported": "Ten komputer nie ma symulatorów do udostępnienia.",
  "error.shiply.offline": "Nie można połączyć się z Shiply. Spróbuj później.",
  "error.shiply.ownerOnly": "Tylko właściciel tego komputera może udostępniać jego urządzenia.",
  "error.shiply.refused": "Shiply odrzuciło żądanie ({code}).",
  "error.shiply.replayNotReady": "Nagranie nie jest gotowe.",
  "error.shiply.requestEnded": "Ta prośba o zatwierdzenie się zakończyła. Uruchom urządzenie ponownie.",
  "error.shiply.requestNotFound": "Nie znaleziono tej prośby o zatwierdzenie.",
  "error.shiply.unavailable": "Shiply nie jest dostępne na tym serwerze.",
} as const satisfies PartialTranslation<typeof source>;
