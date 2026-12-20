import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "Oczekiwanie na zakończenie zadań",
} as const satisfies PartialTranslation<typeof source>;
