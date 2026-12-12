import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "Konuya göre ara",
} as const satisfies PartialTranslation<typeof source>;
