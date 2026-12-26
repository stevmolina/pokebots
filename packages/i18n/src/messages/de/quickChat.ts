import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Schnellchat",
  "quickChat.agent.switch": "Agenten wechseln. Aktuell: {name}",
  "quickChat.agent.search": "Agenten suchen",
  "quickChat.agent.noMatch": "Kein Agent namens „{query}“",
  "quickChat.agent.none": "Dieser Server hat noch keine Agenten",
  "quickChat.agent.nonePlaceholder": "Nachricht an deinen Agenten",
  "quickChat.openInApp": "In Pokebots öffnen",
  "quickChat.point.start": "Zeigen und chatten",
  "quickChat.point.stop": "Zeigen beenden",
  "quickChat.picks.label": "Von deinem Bildschirm ausgewählt",
  "quickChat.picks.remove": "{name} entfernen",
  "quickChat.picks.region": "Teil des Bildschirms",
  "quickChat.picks.pending": "Bild wird aufgenommen…",
  "quickChat.picks.sendsWith": "Geht mit deiner Nachricht mit: {parts}",
  "quickChat.picks.picture": "ein Bild dieses Teils",
  "quickChat.picks.appName": "der App-Name",
  "quickChat.picks.windowTitle": "der Fenstertitel",
  "quickChat.picks.page": "Titel und Adresse der Seite",
  "quickChat.picks.selectedText": "der markierte Text",
  "quickChat.pickError.failed": "Auswahl vom Bildschirm fehlgeschlagen. Versuche es erneut.",
  "quickChat.pickError.limit": {
    one: "Du kannst {count} Teil deines Bildschirms auswählen.",
    other: "Du kannst bis zu {count} Teile deines Bildschirms auswählen.",
  },
  "quickChat.permission.screen": "Pokebots braucht die Bildschirmaufnahme, um ein Bild deiner Auswahl zu machen.",
  "quickChat.permission.accessibility":
    "Pokebots braucht die Bedienungshilfen, um das Element unter dem Zeiger zu finden.",
  "quickChat.permission.open": "Systemeinstellungen öffnen",
} as const satisfies PartialTranslation<typeof source>;
