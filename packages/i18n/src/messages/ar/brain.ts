import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "البحث حسب الموضوع",
} as const satisfies PartialTranslation<typeof source>;
