import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "Ta kompilacja Pokebots nie zawiera GitHub App.",
  "error.connector.githubDenied": "Logowanie do GitHub zostało odrzucone.",
  "error.connector.githubCodeExpired": "Kod GitHub wygasł. Połącz GitHub ponownie.",
  "error.connector.githubDeviceFlowDisabled": "GitHub App nie zezwala na logowanie kodem urządzenia.",
  "error.connector.githubClientUnknown": "GitHub nie zna Client ID tej GitHub App.",
  "error.connector.githubUnexpected": "GitHub wysłał nieoczekiwaną odpowiedź: {detail}",
  "error.connector.githubUnreachable": "Pokebots nie może połączyć się z GitHub: {detail}",
  "error.connector.githubExpired": "Połączenie z GitHub wygasło. Połącz GitHub ponownie.",
  "error.connector.githubFileUnreadable": "Nie można odczytać pliku połączenia z GitHub.",
  "error.connector.githubFileTooLarge": "Plik połączenia z GitHub jest za duży.",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer nie jest połączony. Poproś właściciela serwera lub administratora o zalogowanie się do Pokebots albo dodanie klucza API w Ustawieniach serwera > Komputery w chmurze.",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer nie jest połączony. Zaloguj się do Pokebots lub dodaj klucz API w Ustawieniach serwera > Komputery w chmurze.",
  "error.connector.onePasswordCliMissing":
    "Pokebots nie może znaleźć 1Password CLI. Zainstaluj je i włącz jego integrację w aplikacji 1Password albo użyj tokenu konta usługi.",
  "error.connector.onePasswordCliInstallFailed":
    "Pokebots nie mógł zainstalować 1Password CLI. Sprawdź połączenie z internetem i spróbuj ponownie.",
  "error.connector.onePasswordCliSignedOut":
    "1Password CLI nie jest zalogowane. Włącz jego integrację w aplikacji 1Password, a potem połącz ponownie.",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots nie może połączyć się z aplikacją 1Password. Otwórz 1Password i odblokuj je. W Settings > Developer sprawdź, czy opcja „Integrate with 1Password CLI” jest włączona. Potem spróbuj ponownie.",
  "error.connector.onePasswordCliFailed": "Błąd 1Password CLI: {detail}",
  "error.connector.onePasswordCliForbidden":
    "Twoje konto 1Password nie pozwala Ci utworzyć udostępnionego sejfu ani konta usługi. Poproś właściciela lub administratora konta o to uprawnienie albo o token konta usługi, a potem kliknij „Użyj tokenu”.",
  "error.connector.onePasswordUnexpected": "1Password wysłał nieoczekiwaną odpowiedź: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password nie zaakceptował tokenu konta usługi.",
  "error.connector.onePasswordUnreachable":
    "Pokebots nie mógł połączyć się z 1Password. Sprawdź połączenie z internetem i spróbuj ponownie.",
  "error.connector.onePasswordRateLimited":
    "1Password otrzymał zbyt wiele żądań. Poczekaj kilka minut i spróbuj ponownie.",
  "error.connector.onePasswordNoVault":
    "Konto usługi nie może odczytać żadnego sejfu. Daj mu dostęp do sejfu i spróbuj ponownie.",
  "error.connector.onePasswordFileUnreadable": "Nie można odczytać pliku połączenia z 1Password.",
  "error.connector.onePasswordFileTooLarge": "Plik połączenia z 1Password jest za duży.",
  "error.connector.onePasswordMachineNeedsConnection": "Najpierw połącz 1Password na tym komputerze.",
  "error.connector.onePasswordMachineChooseAccount":
    "1Password CLI jest zalogowane do więcej niż jednego konta. Odłącz 1Password na tym komputerze, połącz je ponownie przez CLI i wybierz konto.",
  "error.connector.onePasswordMachineUnreachable":
    "Pokebots nie może połączyć się z serwerem. Upewnij się, że jest online, i spróbuj ponownie.",
  "error.connector.onePasswordMachineNotConnected": "Serwer nie połączył się z 1Password.",
  "error.connector.bitwardenFailed":
    "Nie udało się odczytać danych Bitwarden. Zainstaluj bw CLI, zaloguj się, odblokuj je i utwórz jeden folder o nazwie Shared with Pokebots. Połącz ponownie z nowym kluczem sesji.",
  "error.connector.bitwardenCliMissing":
    "Pokebots nie może znaleźć Bitwarden CLI. Zainstaluj bw, sprawdź, czy działa w nowym terminalu, a potem połącz ponownie.",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden musi mieć dokładnie jeden folder o nazwie Shared with Pokebots. Utwórz go lub usuń dodatkowy folder, a potem połącz ponownie.",
  "error.connector.bitwardenHostInput":
    "Wpisz adres serwera HTTPS, client_id i client_secret klucza API oraz hasło główne.",
  "error.connector.bitwardenHostFailed":
    "Nie udało się otworzyć Bitwarden na tym serwerze. Sprawdź adres serwera, klucz API i hasło główne oraz upewnij się, że jeden folder ma nazwę Shared with Pokebots. Następnie połącz ponownie.",
  "error.connector.bitwardenCliInstallFailed":
    "Nie udało się zainstalować Bitwarden CLI na tym serwerze. Sprawdź jego połączenie sieciowe, a następnie połącz ponownie.",
  "error.connector.bitwardenFileUnreadable": "Nie można odczytać pliku połączenia Bitwarden.",
  "error.connector.passwordManagerUnknown": "Pokebots nie zna tego menedżera haseł.",
  "error.connector.passwordManagerMethod": "Tego menedżera haseł nie można połączyć w ten sposób.",
  "error.connector.passwordManagerNoSignIn": "Żadna strona logowania nie jest otwarta. Połącz ponownie.",
  "error.connector.protonPassFailed": "Nie udało się połączyć Proton Pass. Połącz ponownie.",
  "error.connector.protonPassCliInstallFailed":
    "Nie udało się zainstalować Proton Pass CLI. Sprawdź połączenie sieciowe, a potem połącz ponownie.",
  "error.connector.protonPassPlan":
    "Twój plan Proton nie pozwala na Proton Pass CLI. Zmień plan, a potem połącz ponownie.",
  "error.connector.protonPassPlanMissing":
    "Twój plan Proton nie obejmuje Proton Pass CLI. Potrzebny jest plan Proton, który obejmuje Pass Plus. Zmień plan, a potem połącz ponownie.",
  "error.connector.protonPassExpired": "Dostęp do Proton Pass wygasł. Połącz ponownie.",
  "error.connector.protonPassKeyInvalid": "Wpisz klucz dostępu Proton Pass, który zaczyna się od pst_.",
  "error.connector.protonPassExtraPassword": "Dodatkowe hasło jest nieprawidłowe. Wpisz je ponownie.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass nie poprosił o dodatkowe hasło.",
  "error.connector.protonPassFileUnreadable": "Nie można odczytać pliku połączenia Proton Pass.",
  "error.connector.protonPassSignInTimeout": "Logowanie do Proton trwało zbyt długo. Połącz ponownie.",
  "error.connector.protonPassSetupFailed":
    "Nie udało się utworzyć sejfu Shared with Pokebots ani jego klucza dostępu w Proton Pass. Połącz ponownie.",
  "error.connector.keeperFailed": "Nie udało się połączyć Keeper. Połącz ponownie.",
  "error.connector.keeperCliInstallFailed":
    "Nie udało się zainstalować Keeper Commander. Sprawdź połączenie sieciowe, a potem połącz ponownie.",
  "error.connector.keeperPassword": "E-mail lub hasło główne jest nieprawidłowe.",
  "error.connector.keeperCode": "Kod jest nieprawidłowy. Wpisz go ponownie.",
  "error.connector.keeperCodeNotAsked": "Keeper nie poprosił o kod.",
  "error.connector.keeperNotApproved":
    "To urządzenie nie zostało jeszcze zatwierdzone w Keeper. Zatwierdź je, a potem naciśnij Dalej.",
  "error.connector.keeperExpired": "Sesja Keeper na tym komputerze wygasła. Połącz ponownie.",
  "error.connector.keeperPlan":
    "Administrator Keeper nie zezwala na Keeper Commander dla tego konta. Poproś go o zezwolenie, a potem połącz ponownie.",
  "error.connector.keeperSso": "Kont Keeper, które logują się przez SSO, nie można jeszcze połączyć.",
  "error.connector.keeperTwoFactorUnsupported":
    "Metoda weryfikacji dwuetapowej tego konta nie przyjmuje wpisanego kodu. Dodaj w Keeper aplikację uwierzytelniającą lub SMS-y, a potem połącz ponownie.",
  "error.connector.keeperLocked":
    "Keeper zablokował to konto lub to urządzenie. Otwórz Keeper, aby je odblokować, a potem połącz ponownie.",
  "error.connector.keeperThrottled":
    "Keeper prosi o odczekanie kilku minut przed kolejnym logowaniem. Połącz ponownie później.",
  "error.connector.keeperPersistentLogin":
    "Administrator Keeper wyłączył opcję „Stay logged in”, której potrzebuje Pokebots. Poproś o jej włączenie, a potem połącz ponownie.",
  "error.connector.keeperSignInTimeout": "Logowanie do Keeper trwało zbyt długo. Połącz ponownie.",
  "error.connector.keeperFileUnreadable": "Nie można odczytać pliku połączenia Keeper.",
  "error.connector.keeperKsmToken":
    "To nie jest jednorazowy token dostępu Keeper Secrets Manager. Utwórz nowy token dla tego urządzenia i wklej go.",
  "error.connector.keeperKsmTokenRejected":
    "Keeper nie przyjął jednorazowego tokenu dostępu. Token działa raz i wygasa po 60 minutach. Utwórz nowy token dla tego urządzenia.",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager usunął dostęp tego urządzenia. Utwórz dla niego nowy token na komputerze, który skonfigurował Keeper.",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager nie odpowiada. Spróbuj ponownie później.",
  "error.connector.keeperKsmOff":
    "Keeper Secrets Manager nie jest włączony dla tego konta. Administrator Keeper włącza dodatek Secrets Manager w Admin Console. Potem spróbuj ponownie.",
  "error.connector.keeperKsmPrivateFolder":
    "Twój sejf ma prywatny folder o nazwie „{folder}”. Zmień jego nazwę i spróbuj ponownie: Pokebots tworzy folder współdzielony o tej nazwie.",
  "error.connector.keeperAccountNeeded": "Najpierw zaloguj się do Keeper na tym komputerze swoim kontem.",
} as const satisfies PartialTranslation<typeof source>;
