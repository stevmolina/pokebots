import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "주제별 검색",
} as const satisfies PartialTranslation<typeof source>;
