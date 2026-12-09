import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "Diese Version von Pokebots hat keine GitHub App.",
  "error.connector.githubDenied": "Die GitHub-Anmeldung wurde abgelehnt.",
  "error.connector.githubCodeExpired": "Der GitHub-Code ist abgelaufen. Verbinde GitHub erneut.",
  "error.connector.githubDeviceFlowDisabled": "Die GitHub App erlaubt keine Geräteanmeldung.",
  "error.connector.githubClientUnknown": "GitHub kennt die Client ID dieser GitHub App nicht.",
  "error.connector.githubUnexpected": "GitHub hat eine unerwartete Antwort gesendet: {detail}",
  "error.connector.githubUnreachable": "Pokebots kann GitHub nicht erreichen: {detail}",
  "error.connector.githubExpired": "Die GitHub-Verbindung ist abgelaufen. Verbinde GitHub erneut.",
  "error.connector.githubFileUnreadable": "Die GitHub-Verbindungsdatei ist nicht lesbar.",
  "error.connector.githubFileTooLarge": "Die GitHub-Verbindungsdatei ist zu groß.",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer ist nicht verbunden. Bitte den Serverinhaber oder einen Admin, sich bei Pokebots anzumelden oder in den Servereinstellungen unter Cloud-Computer einen API-Schlüssel hinzuzufügen.",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer ist nicht verbunden. Melden Sie sich bei Pokebots an oder fügen Sie unter Servereinstellungen > Cloud-Computer einen API-Schlüssel hinzu.",
  "error.connector.onePasswordCliMissing":
    "Pokebots kann die 1Password CLI nicht finden. Installiere sie und aktiviere ihre Integration in der 1Password-App oder verwende ein Dienstkonto-Token.",
  "error.connector.onePasswordCliInstallFailed":
    "Pokebots konnte die 1Password CLI nicht installieren. Prüfe die Internetverbindung und versuche es erneut.",
  "error.connector.onePasswordCliSignedOut":
    "Die 1Password CLI ist nicht angemeldet. Aktiviere ihre Integration in der 1Password-App und verbinde sie erneut.",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots erreicht die 1Password-App nicht. Öffne 1Password und entsperre es. Prüfe unter Einstellungen > Entwickler, dass „In 1Password CLI integrieren“ aktiv ist. Versuche es dann erneut.",
  "error.connector.onePasswordCliFailed": "Die 1Password CLI ist fehlgeschlagen: {detail}",
  "error.connector.onePasswordCliForbidden":
    "Dein 1Password-Konto erlaubt dir nicht, den geteilten Tresor oder ein Dienstkonto zu erstellen. Bitte einen Inhaber oder Administrator des Kontos um diese Berechtigung, oder bitte ihn um ein Dienstkonto-Token und klicke auf „Token verwenden“.",
  "error.connector.onePasswordUnexpected": "1Password hat eine unerwartete Antwort gesendet: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password hat das Dienstkonto-Token nicht akzeptiert.",
  "error.connector.onePasswordUnreachable":
    "Pokebots konnte keine Verbindung zu 1Password herstellen. Prüfe die Internetverbindung und versuche es erneut.",
  "error.connector.onePasswordRateLimited":
    "1Password hat zu viele Anfragen erhalten. Warte ein paar Minuten und versuche es erneut.",
  "error.connector.onePasswordNoVault":
    "Das Dienstkonto kann keinen Tresor lesen. Gib ihm Zugriff auf einen Tresor und versuche es erneut.",
  "error.connector.onePasswordFileUnreadable": "Die 1Password-Verbindungsdatei ist nicht lesbar.",
  "error.connector.onePasswordFileTooLarge": "Die 1Password-Verbindungsdatei ist zu groß.",
  "error.connector.onePasswordMachineNeedsConnection": "Verbinde zuerst 1Password auf diesem Computer.",
  "error.connector.onePasswordMachineChooseAccount":
    "Die 1Password CLI ist bei mehr als einem Konto angemeldet. Trenne 1Password auf diesem Computer, verbinde es erneut mit der CLI und wähle ein Konto.",
  "error.connector.onePasswordMachineUnreachable":
    "Pokebots erreicht den Server nicht. Stelle sicher, dass er online ist, und versuche es dann erneut.",
  "error.connector.onePasswordMachineNotConnected": "Der Server hat sich nicht mit 1Password verbunden.",
  "error.connector.bitwardenFailed":
    "Bitwarden konnte nicht gelesen werden. Installiere die bw CLI, melde dich an, entsperre sie und erstelle einen Ordner mit dem Namen „Shared with Pokebots“. Verbinde dich mit einem neuen Sitzungsschlüssel.",
  "error.connector.bitwardenCliMissing":
    "Pokebots findet die Bitwarden CLI nicht. Installiere bw, prüfe, dass es in einem neuen Terminal funktioniert, und verbinde dich dann erneut.",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden muss genau einen Ordner mit dem Namen „Shared with Pokebots“ haben. Erstelle ihn oder entferne den zusätzlichen Ordner und verbinde dich dann erneut.",
  "error.connector.bitwardenHostInput":
    "Gib eine HTTPS-Serveradresse, client_id und client_secret des API-Schlüssels und das Master-Passwort ein.",
  "error.connector.bitwardenHostFailed":
    "Bitwarden konnte auf diesem Server nicht geöffnet werden. Prüfe die Serveradresse, den API-Schlüssel und das Master-Passwort und stelle sicher, dass ein Ordner Shared with Pokebots heißt. Verbinde dann erneut.",
  "error.connector.bitwardenCliInstallFailed":
    "Die Bitwarden CLI konnte auf diesem Server nicht installiert werden. Prüfe seine Netzwerkverbindung und verbinde dann erneut.",
  "error.connector.bitwardenFileUnreadable": "Die Bitwarden-Verbindungsdatei ist nicht lesbar.",
  "error.connector.passwordManagerUnknown": "Pokebots kennt diesen Passwortmanager nicht.",
  "error.connector.passwordManagerMethod": "Dieser Passwortmanager kann sich so nicht verbinden.",
  "error.connector.passwordManagerNoSignIn": "Keine Anmeldeseite ist offen. Verbinde erneut.",
  "error.connector.protonPassFailed": "Proton Pass konnte nicht verbunden werden. Verbinde erneut.",
  "error.connector.protonPassCliInstallFailed":
    "Die Proton Pass CLI konnte nicht installiert werden. Prüfe die Netzwerkverbindung und verbinde dann erneut.",
  "error.connector.protonPassPlan":
    "Dein Proton-Tarif erlaubt die Proton Pass CLI nicht. Ändere den Tarif und verbinde dann erneut.",
  "error.connector.protonPassPlanMissing":
    "Dein Proton-Tarif enthält die Proton Pass CLI nicht. Sie braucht einen Proton-Tarif, der Pass Plus enthält. Ändere den Tarif und verbinde dann erneut.",
  "error.connector.protonPassExpired": "Der Zugriff auf Proton Pass ist abgelaufen. Verbinde erneut.",
  "error.connector.protonPassKeyInvalid": "Gib einen Proton Pass-Zugriffsschlüssel ein, der mit pst_ beginnt.",
  "error.connector.protonPassExtraPassword": "Das zusätzliche Passwort ist nicht korrekt. Gib es erneut ein.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass hat nicht nach einem zusätzlichen Passwort gefragt.",
  "error.connector.protonPassFileUnreadable": "Die Proton Pass-Verbindungsdatei ist nicht lesbar.",
  "error.connector.protonPassSignInTimeout": "Die Proton-Anmeldung hat zu lange gedauert. Verbinde erneut.",
  "error.connector.protonPassSetupFailed":
    "Der Tresor Shared with Pokebots oder sein Zugriffsschlüssel konnte in Proton Pass nicht erstellt werden. Verbinde erneut.",
  "error.connector.keeperFailed": "Keeper konnte nicht verbunden werden. Verbinde erneut.",
  "error.connector.keeperCliInstallFailed":
    "Keeper Commander konnte nicht installiert werden. Prüfe die Netzwerkverbindung und verbinde dann erneut.",
  "error.connector.keeperPassword": "Die E-Mail-Adresse oder das Master-Passwort ist nicht korrekt.",
  "error.connector.keeperCode": "Der Code ist nicht korrekt. Gib ihn erneut ein.",
  "error.connector.keeperCodeNotAsked": "Keeper hat nicht nach einem Code gefragt.",
  "error.connector.keeperNotApproved":
    "Keeper hat dieses Gerät noch nicht genehmigt. Genehmige es und wähle dann Weiter.",
  "error.connector.keeperExpired": "Die Keeper-Sitzung auf diesem Computer wurde beendet. Verbinde erneut.",
  "error.connector.keeperPlan":
    "Dein Keeper-Administrator erlaubt Keeper Commander für dieses Konto nicht. Bitte ihn, es zu erlauben, und verbinde dann erneut.",
  "error.connector.keeperSso": "Keeper-Konten, die sich per SSO anmelden, können noch nicht verbunden werden.",
  "error.connector.keeperTwoFactorUnsupported":
    "Die Zwei-Faktor-Methode dieses Kontos akzeptiert keinen eingegebenen Code. Füge in Keeper eine Authenticator-App oder SMS hinzu und verbinde dann erneut.",
  "error.connector.keeperLocked":
    "Keeper hat dieses Konto oder dieses Gerät gesperrt. Öffne Keeper, um es zu entsperren, und verbinde dann erneut.",
  "error.connector.keeperThrottled":
    "Keeper bittet, vor der nächsten Anmeldung ein paar Minuten zu warten. Verbinde dich später erneut.",
  "error.connector.keeperPersistentLogin":
    "Dein Keeper-Administrator hat „Stay logged in“ deaktiviert, das Pokebots braucht. Bitte ihn, es zu erlauben, und verbinde dich dann erneut.",
  "error.connector.keeperSignInTimeout": "Die Keeper-Anmeldung hat zu lange gedauert. Verbinde erneut.",
  "error.connector.keeperFileUnreadable": "Die Keeper-Verbindungsdatei ist nicht lesbar.",
  "error.connector.keeperKsmToken":
    "Das ist kein Einmal-Zugriffstoken von Keeper Secrets Manager. Erstellen Sie ein neues Token für dieses Gerät und fügen Sie es ein.",
  "error.connector.keeperKsmTokenRejected":
    "Keeper hat das Einmal-Zugriffstoken nicht angenommen. Ein Token gilt einmal und läuft nach 60 Minuten ab. Erstellen Sie ein neues Token für dieses Gerät.",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager hat den Zugriff dieses Geräts entfernt. Erstellen Sie auf dem Computer, der Keeper eingerichtet hat, ein neues Token dafür.",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager antwortet nicht. Versuchen Sie es später erneut.",
  "error.connector.keeperKsmOff":
    "Keeper Secrets Manager ist für dieses Konto nicht aktiv. Ein Keeper-Admin aktiviert das Secrets-Manager-Add-on in der Admin Console. Versuchen Sie es danach erneut.",
  "error.connector.keeperKsmPrivateFolder":
    "Ihr Tresor hat einen privaten Ordner namens „{folder}“. Benennen Sie ihn um und versuchen Sie es erneut: Pokebots erstellt einen geteilten Ordner mit diesem Namen.",
  "error.connector.keeperAccountNeeded": "Melden Sie sich zuerst auf diesem Computer mit Ihrem Konto bei Keeper an.",
} as const satisfies PartialTranslation<typeof source>;
