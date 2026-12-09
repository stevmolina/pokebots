import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "Questa build di Pokebots non ha una GitHub App.",
  "error.connector.githubDenied": "L'accesso a GitHub è stato rifiutato.",
  "error.connector.githubCodeExpired": "Il codice di GitHub è scaduto. Connetti di nuovo GitHub.",
  "error.connector.githubDeviceFlowDisabled": "La GitHub App non consente l'accesso tramite dispositivo.",
  "error.connector.githubClientUnknown": "GitHub non riconosce il Client ID di questa GitHub App.",
  "error.connector.githubUnexpected": "GitHub ha inviato una risposta inattesa: {detail}",
  "error.connector.githubUnreachable": "Pokebots non riesce a raggiungere GitHub: {detail}",
  "error.connector.githubExpired": "La connessione a GitHub è scaduta. Connetti di nuovo GitHub.",
  "error.connector.githubFileUnreadable": "Il file di connessione a GitHub non è leggibile.",
  "error.connector.githubFileTooLarge": "Il file di connessione a GitHub è troppo grande.",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer non è connesso. Chiedi al proprietario del server o a un amministratore di accedere a Pokebots o di aggiungere una chiave API in Impostazioni del server > Computer cloud.",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer non è connesso. Accedi a Pokebots o aggiungi una chiave API in Impostazioni server > Computer cloud.",
  "error.connector.onePasswordCliMissing":
    "Pokebots non trova la CLI di 1Password. Installala e attiva la sua integrazione nell'app 1Password, oppure usa un token di service account.",
  "error.connector.onePasswordCliInstallFailed":
    "Pokebots non è riuscito a installare la CLI di 1Password. Controlla la connessione a internet e riprova.",
  "error.connector.onePasswordCliSignedOut":
    "La CLI di 1Password non ha effettuato l'accesso. Attiva la sua integrazione nell'app 1Password, poi connetti di nuovo.",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots non riesce a raggiungere l'app 1Password. Apri 1Password e sbloccalo. In Impostazioni > Sviluppatore, verifica che «Integra con la CLI di 1Password» sia attivo. Poi riprova.",
  "error.connector.onePasswordCliFailed": "La CLI di 1Password è fallita: {detail}",
  "error.connector.onePasswordCliForbidden":
    "Il tuo account 1Password non ti permette di creare il vault condiviso o un service account. Chiedi questo permesso a un proprietario o a un amministratore dell'account, oppure chiedigli un token del service account e fai clic su «Usa token».",
  "error.connector.onePasswordUnexpected": "1Password ha inviato una risposta inattesa: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password non ha accettato il token del service account.",
  "error.connector.onePasswordUnreachable":
    "Pokebots non è riuscito a connettersi a 1Password. Controlla la connessione a internet e riprova.",
  "error.connector.onePasswordRateLimited": "1Password ha ricevuto troppe richieste. Attendi qualche minuto e riprova.",
  "error.connector.onePasswordNoVault":
    "Il service account non può leggere nessun vault. Dagli accesso a un vault e riprova.",
  "error.connector.onePasswordFileUnreadable": "Il file di connessione a 1Password non è leggibile.",
  "error.connector.onePasswordFileTooLarge": "Il file di connessione a 1Password è troppo grande.",
  "error.connector.onePasswordMachineNeedsConnection": "Prima collega 1Password su questo computer.",
  "error.connector.onePasswordMachineChooseAccount":
    "La CLI di 1Password ha effettuato l’accesso a più di un account. Scollega 1Password su questo computer, ricollegalo con la CLI e scegli un account.",
  "error.connector.onePasswordMachineUnreachable":
    "Pokebots non riesce a raggiungere il server. Verifica che sia online, poi riprova.",
  "error.connector.onePasswordMachineNotConnected": "Il server non si è collegato a 1Password.",
  "error.connector.bitwardenFailed":
    "Impossibile leggere Bitwarden. Installa la CLI bw, accedi, sbloccala e crea una cartella chiamata Shared with Pokebots. Connetti con una nuova chiave di sessione.",
  "error.connector.bitwardenCliMissing":
    "Pokebots non trova la CLI di Bitwarden. Installa bw, verifica che funzioni in un nuovo terminale, poi connetti di nuovo.",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden deve avere esattamente una cartella chiamata Shared with Pokebots. Creala o rimuovi quella in più, poi connetti di nuovo.",
  "error.connector.bitwardenHostInput":
    "Inserisci un indirizzo del server HTTPS, client_id e client_secret della chiave API e la password principale.",
  "error.connector.bitwardenHostFailed":
    "Impossibile aprire Bitwarden su questo server. Controlla l’indirizzo del server, la chiave API e la password principale, e verifica che una cartella si chiami Shared with Pokebots. Poi connetti di nuovo.",
  "error.connector.bitwardenCliInstallFailed":
    "Impossibile installare la CLI di Bitwarden su questo server. Controlla la sua connessione di rete, poi connetti di nuovo.",
  "error.connector.bitwardenFileUnreadable": "Il file di connessione di Bitwarden non è leggibile.",
  "error.connector.passwordManagerUnknown": "Pokebots non conosce questo gestore di password.",
  "error.connector.passwordManagerMethod": "Questo gestore di password non può connettersi in questo modo.",
  "error.connector.passwordManagerNoSignIn": "Nessuna pagina di accesso è aperta. Connetti di nuovo.",
  "error.connector.protonPassFailed": "Impossibile connettere Proton Pass. Connetti di nuovo.",
  "error.connector.protonPassCliInstallFailed":
    "Impossibile installare la CLI di Proton Pass. Controlla la connessione di rete, poi connetti di nuovo.",
  "error.connector.protonPassPlan":
    "Il tuo piano Proton non consente la CLI di Proton Pass. Cambia piano, poi connetti di nuovo.",
  "error.connector.protonPassPlanMissing":
    "Il tuo piano Proton non include la CLI di Proton Pass. Serve un piano Proton che includa Pass Plus. Cambia piano, poi connetti di nuovo.",
  "error.connector.protonPassExpired": "L’accesso a Proton Pass è terminato. Connetti di nuovo.",
  "error.connector.protonPassKeyInvalid": "Inserisci una chiave di accesso di Proton Pass che inizia con pst_.",
  "error.connector.protonPassExtraPassword": "La password aggiuntiva non è corretta. Inseriscila di nuovo.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass non ha chiesto una password aggiuntiva.",
  "error.connector.protonPassFileUnreadable": "Il file di connessione di Proton Pass non è leggibile.",
  "error.connector.protonPassSignInTimeout": "L’accesso a Proton ha richiesto troppo tempo. Connetti di nuovo.",
  "error.connector.protonPassSetupFailed":
    "Impossibile creare la cassaforte Shared with Pokebots o la sua chiave di accesso in Proton Pass. Connetti di nuovo.",
  "error.connector.keeperFailed": "Impossibile connettere Keeper. Connetti di nuovo.",
  "error.connector.keeperCliInstallFailed":
    "Impossibile installare Keeper Commander. Controlla la connessione di rete, poi connetti di nuovo.",
  "error.connector.keeperPassword": "L’email o la password principale non è corretta.",
  "error.connector.keeperCode": "Il codice non è corretto. Inseriscilo di nuovo.",
  "error.connector.keeperCodeNotAsked": "Keeper non ha chiesto un codice.",
  "error.connector.keeperNotApproved":
    "Keeper non ha ancora approvato questo dispositivo. Approvalo, poi seleziona Continua.",
  "error.connector.keeperExpired": "La sessione Keeper su questo computer è terminata. Connetti di nuovo.",
  "error.connector.keeperPlan":
    "Il tuo amministratore di Keeper non consente Keeper Commander per questo account. Chiedigli di consentirlo, poi connetti di nuovo.",
  "error.connector.keeperSso": "Gli account Keeper che accedono con SSO non possono ancora connettersi.",
  "error.connector.keeperTwoFactorUnsupported":
    "Il metodo in due passaggi di questo account non accetta un codice digitato. Aggiungi un’app di autenticazione o i messaggi di testo in Keeper, poi connetti di nuovo.",
  "error.connector.keeperLocked":
    "Keeper ha bloccato questo account o questo dispositivo. Apri Keeper per sbloccarlo, poi connetti di nuovo.",
  "error.connector.keeperThrottled":
    "Keeper chiede di attendere qualche minuto prima del prossimo accesso. Riconnetti più tardi.",
  "error.connector.keeperPersistentLogin":
    'L’amministratore di Keeper ha disattivato "Stay logged in", che serve a Pokebots. Chiedigli di consentirlo, poi riconnetti.',
  "error.connector.keeperSignInTimeout": "L’accesso a Keeper ha richiesto troppo tempo. Connetti di nuovo.",
  "error.connector.keeperFileUnreadable": "Il file di connessione di Keeper non è leggibile.",
  "error.connector.keeperKsmToken":
    "Questo non è un token di accesso monouso di Keeper Secrets Manager. Crea un nuovo token per questa macchina e incollalo.",
  "error.connector.keeperKsmTokenRejected":
    "Keeper non ha accettato il token di accesso monouso. Un token vale una volta e scade dopo 60 minuti. Crea un nuovo token per questa macchina.",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager ha rimosso l’accesso di questa macchina. Crea un nuovo token per lei sul computer che ha configurato Keeper.",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager non ha risposto. Riprova più tardi.",
  "error.connector.keeperKsmOff":
    "Keeper Secrets Manager non è attivo per questo account. Un amministratore di Keeper attiva il componente aggiuntivo Secrets Manager nella Admin Console. Poi riprova.",
  "error.connector.keeperKsmPrivateFolder":
    "La tua cassaforte ha una cartella privata chiamata “{folder}”. Rinominala e riprova: Pokebots crea una cartella condivisa con questo nome.",
  "error.connector.keeperAccountNeeded": "Prima accedi a Keeper con il tuo account su questo computer.",
} as const satisfies PartialTranslation<typeof source>;
