import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "Warten auf das Ende der Aufgaben",
} as const satisfies PartialTranslation<typeof source>;
