import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "Pokebots – المضيف المحلي",
  "window.localClientTitle": "Pokebots – العميل المحلي",
  "window.additionalTitle": "Pokebots · النافذة {number}",
  "window.computerUsePermissionTitle": "تشغيل التحكم في الحاسوب",
} as const satisfies PartialTranslation<typeof source>;
