import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/brain";

export const messages = {
  "brain.topics": "按主题搜索",
} as const satisfies PartialTranslation<typeof source>;
