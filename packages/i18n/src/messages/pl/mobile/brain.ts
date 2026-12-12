import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Szukaj według tematu",
  "mobile.brain.factsHint":
    "Wyszukaj fakty, z których mogą korzystać agenci. Otwórz fakt, aby sprawdzić źródło, zmienić go lub usunąć.",
  "mobile.brain.facts": "Fakty",
} as const satisfies PartialTranslation<typeof source>;
