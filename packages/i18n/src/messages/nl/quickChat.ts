import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Snelle chat",
  "quickChat.agent.switch": "Van agent wisselen. Nu: {name}",
  "quickChat.agent.search": "Agenten zoeken",
  "quickChat.agent.noMatch": "Geen agent met de naam “{query}”",
  "quickChat.agent.none": "Deze server heeft nog geen agenten",
  "quickChat.agent.nonePlaceholder": "Stuur je agent een bericht",
  "quickChat.openInApp": "Openen in Pokebots",
  "quickChat.point.start": "Aanwijzen en chatten",
  "quickChat.point.stop": "Stoppen met aanwijzen",
  "quickChat.picks.label": "Gekozen van je scherm",
  "quickChat.picks.remove": "{name} verwijderen",
  "quickChat.picks.region": "Deel van het scherm",
  "quickChat.picks.pending": "Afbeelding wordt gemaakt…",
  "quickChat.picks.sendsWith": "Gaat mee met je bericht: {parts}",
  "quickChat.picks.picture": "een afbeelding van dit deel",
  "quickChat.picks.appName": "de naam van de app",
  "quickChat.picks.windowTitle": "de venstertitel",
  "quickChat.picks.page": "de titel en het adres van de pagina",
  "quickChat.picks.selectedText": "de geselecteerde tekst",
  "quickChat.pickError.failed": "Kiezen van je scherm is niet gelukt. Probeer het opnieuw.",
  "quickChat.pickError.limit": {
    one: "Je kunt {count} deel van je scherm kiezen.",
    other: "Je kunt maximaal {count} delen van je scherm kiezen.",
  },
  "quickChat.sendFailed": "Je bericht aan {name} is niet verzonden.",
  "quickChat.permission.screen": "Pokebots heeft Schermopname nodig om een afbeelding te maken van wat je kiest.",
  "quickChat.permission.accessibility":
    "Zet Toegankelijkheid aan om één knop, afbeelding of tekst te kiezen. Zonder kies je hele vensters.",
  "quickChat.permission.restart": "Werkt het daarna nog niet? Start Pokebots opnieuw.",
  "quickChat.permission.open": "Systeeminstellingen openen",
} as const satisfies PartialTranslation<typeof source>;
