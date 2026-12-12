import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Rechercher par sujet",
  "mobile.brain.factsHint":
    "Recherchez les faits que vos agents peuvent utiliser. Ouvrez un fait pour voir sa source, le modifier ou le supprimer.",
  "mobile.brain.facts": "Faits",
} as const satisfies PartialTranslation<typeof source>;
