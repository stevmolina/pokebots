import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Zoeken op onderwerp",
  "mobile.brain.factsHint":
    "Zoek feiten die je agenten kunnen gebruiken. Open een feit om de bron te bekijken of het feit te bewerken of te verwijderen.",
  "mobile.brain.facts": "Feiten",
} as const satisfies PartialTranslation<typeof source>;
