import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Cerca per argomento",
  "mobile.brain.factsHint":
    "Cerca i dati che i tuoi agenti possono usare. Apri un dato per vedere la fonte, modificarlo o eliminarlo.",
  "mobile.brain.facts": "Dati",
} as const satisfies PartialTranslation<typeof source>;
