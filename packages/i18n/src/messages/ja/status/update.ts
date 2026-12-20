import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "作業の完了を待っています",
} as const satisfies PartialTranslation<typeof source>;
