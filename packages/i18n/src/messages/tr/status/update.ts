import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "İşlerin bitmesi bekleniyor",
} as const satisfies PartialTranslation<typeof source>;
