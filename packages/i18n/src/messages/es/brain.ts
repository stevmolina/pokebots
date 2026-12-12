import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "Buscar por tema",
} as const satisfies PartialTranslation<typeof source>;
