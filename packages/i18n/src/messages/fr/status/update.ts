import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "En attente de la fin des tâches",
} as const satisfies PartialTranslation<typeof source>;
