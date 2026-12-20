import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "בהמתנה לסיום המשימות",
} as const satisfies PartialTranslation<typeof source>;
