import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "Поиск по теме",
} as const satisfies PartialTranslation<typeof source>;
