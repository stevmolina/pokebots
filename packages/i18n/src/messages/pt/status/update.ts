import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "Aguardando o fim das tarefas",
} as const satisfies PartialTranslation<typeof source>;
