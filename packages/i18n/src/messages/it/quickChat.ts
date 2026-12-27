import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Chat rapida",
  "quickChat.agent.switch": "Cambia agente. Ora: {name}",
  "quickChat.agent.search": "Cerca agenti",
  "quickChat.agent.noMatch": "Nessun agente di nome “{query}”",
  "quickChat.agent.none": "Questo server non ha ancora agenti",
  "quickChat.agent.nonePlaceholder": "Scrivi al tuo agente",
  "quickChat.openInApp": "Apri in Pokebots",
  "quickChat.point.start": "Indica e chatta",
  "quickChat.point.stop": "Smetti di indicare",
  "quickChat.picks.label": "Scelto dal tuo schermo",
  "quickChat.picks.remove": "Rimuovi {name}",
  "quickChat.picks.region": "Parte dello schermo",
  "quickChat.picks.pending": "Acquisizione dell’immagine…",
  "quickChat.picks.sendsWith": "Va con il tuo messaggio: {parts}",
  "quickChat.picks.picture": "un’immagine di questa parte",
  "quickChat.picks.appName": "il nome dell’app",
  "quickChat.picks.windowTitle": "il titolo della finestra",
  "quickChat.picks.page": "il titolo e l’indirizzo della pagina",
  "quickChat.picks.selectedText": "il testo selezionato",
  "quickChat.pickError.failed": "Impossibile scegliere dallo schermo. Riprova.",
  "quickChat.pickError.limit": {
    one: "Puoi scegliere {count} parte del tuo schermo.",
    many: "Puoi scegliere fino a {count} di parti del tuo schermo.",
    other: "Puoi scegliere fino a {count} parti del tuo schermo.",
  },
  "quickChat.sendFailed": "Il tuo messaggio a {name} non è stato inviato.",
  "quickChat.permission.screen": "Pokebots ha bisogno di Registrazione schermo per acquisire ciò che scegli.",
  "quickChat.permission.accessibility":
    "Attiva Accessibilità per scegliere un pulsante, un’immagine o un testo. Senza, scegli finestre intere.",
  "quickChat.permission.restart": "Se non funziona ancora dopo l’attivazione, riavvia Pokebots.",
  "quickChat.permission.open": "Apri Impostazioni di Sistema",
} as const satisfies PartialTranslation<typeof source>;
