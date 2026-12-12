import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Nach Thema suchen",
  "mobile.brain.factsHint":
    "Suche nach Fakten, die deine Agenten nutzen können. Öffne einen Fakt, um die Quelle zu sehen, ihn zu ändern oder zu löschen.",
  "mobile.brain.facts": "Fakten",
} as const satisfies PartialTranslation<typeof source>;
