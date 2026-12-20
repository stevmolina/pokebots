import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "In attesa che terminino le attività",
} as const satisfies PartialTranslation<typeof source>;
