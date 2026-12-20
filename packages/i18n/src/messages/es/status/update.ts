import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "Esperando a que terminen las tareas",
} as const satisfies PartialTranslation<typeof source>;
