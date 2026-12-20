import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "Wachten tot de taken klaar zijn",
} as const satisfies PartialTranslation<typeof source>;
