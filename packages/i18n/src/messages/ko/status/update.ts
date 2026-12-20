import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "작업이 끝나기를 기다리는 중",
} as const satisfies PartialTranslation<typeof source>;
