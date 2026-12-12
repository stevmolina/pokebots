import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "Nach Thema suchen",
} as const satisfies PartialTranslation<typeof source>;
