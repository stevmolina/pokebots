import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/update";

export const messages = {
  "error.update.unsupported": "Gli aggiornamenti sono disponibili nelle versioni desktop installate.",
  "error.update.notReady": "Nessun aggiornamento è pronto da installare.",
  "error.update.restartFailed": "Pokebots non è riuscito a riavviarsi per installare l'aggiornamento.",
  "error.update.restartRequired":
    "Riprova o esci da Pokebots al termine delle attività per installare l’aggiornamento.",
  "error.update.downloadStalled": "Il download dell'aggiornamento ha smesso di rispondere. Riprova.",
  "error.update.installFailed": "Impossibile installare l'aggiornamento. Chiudi e riapri Pokebots, poi riprova.",
  "error.update.jobOff": "Aggiornamenti disattivati.",
  "error.update.jobStartFailed":
    "Impossibile riattivare gli aggiornamenti. Esegui scripts/custom-auto-update-setup.sh nella copia di Pokebots.",
  "error.update.buildRetrying": "Connessione alla rete non riuscita. Pokebots riproverà automaticamente.",
  "error.update.buildFailed": "Compilazione non riuscita. L’app installata è rimasta invariata.",
  "error.update.launchFailed": "La nuova versione non si è avviata. È stata ripristinata la versione precedente.",
  "error.update.notInstalled": "L'ultimo riavvio non ha installato l'aggiornamento. Riavvia per riprovare.",
  "error.update.downloadFailed": "Impossibile scaricare l'aggiornamento. Riprova.",
  "error.update.checkFailed": "Impossibile cercare aggiornamenti. Riprova.",
  "error.update.checkStalled": "La ricerca di aggiornamenti ha smesso di rispondere. Riprova.",
  "error.update.checkOffline":
    "Impossibile raggiungere il servizio di aggiornamento. Controlla la connessione a internet, poi riprova.",
  "error.update.checkUnavailable":
    "Il servizio di aggiornamento non ha risposto. Pokebots riprova da solo tra qualche minuto.",
  "error.update.checkNoRelease":
    "Non è stato trovato nessun aggiornamento pubblicato per questa piattaforma. Pokebots riprova da solo tra qualche minuto.",
  "error.update.managedByNix": "Nix installa gli aggiornamenti di questa copia di Pokebots. Aggiornala con Nix.",
  "error.update.managedByHost":
    "Su questo Mac gli aggiornamenti vengono installati dall'host. L'aggiornamento resta pronto fino alla manutenzione dell'host.",
  "error.update.siblingSession":
    "Un'altra sessione di Pokebots è ancora attiva da questa applicazione. Ferma prima Pokebots in tutti gli altri account utente di macOS, poi installa di nuovo l'aggiornamento.",
  "error.update.siblingSessionSameAccount":
    "Un altro processo di Pokebots è ancora attivo in questo account utente. Chiudilo, poi installa di nuovo l'aggiornamento.",
  "error.update.siblingCheckFailed":
    "Impossibile verificare le altre sessioni di Pokebots. Riprova prima di installare.",
  "error.update.readOnlyLocation":
    "Pokebots non può installare aggiornamenti da questa posizione. Esci da Pokebots. Nel Finder, trascina Pokebots nella cartella Applicazioni (se è già lì, trascinalo fuori e poi di nuovo dentro). Quindi apri Pokebots e installa di nuovo l’aggiornamento.",
  "error.update.appImageMissing":
    "Pokebots non può installare l'aggiornamento perché il suo file AppImage è stato spostato, rinominato o sostituito. Chiudi Pokebots, poi apri di nuovo il file AppImage.",
  "error.update.appImageReadOnly":
    "Pokebots non può installare aggiornamenti nella cartella del suo file AppImage. Chiudi Pokebots, sposta il file AppImage in una cartella della tua cartella home, poi aprilo e installa di nuovo l'aggiornamento.",
  "error.update.remoteDisabled":
    "Gli aggiornamenti dagli amministratori del server sono disattivati su questo computer.",
  "error.update.restartStarted": "Pokebots si sta già riavviando per installare l'aggiornamento.",
  "error.update.alreadyRestarting": "Pokebots si sta già riavviando.",
} as const satisfies PartialTranslation<typeof source>;
