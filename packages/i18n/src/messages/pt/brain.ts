import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "Buscar por assunto",
} as const satisfies PartialTranslation<typeof source>;
