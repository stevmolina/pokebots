import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "البحث حسب الموضوع",
  "mobile.brain.factsHint": "ابحث في الحقائق التي يمكن لوكلائك استخدامها. افتح حقيقة لعرض مصدرها أو تعديلها أو حذفها.",
  "mobile.brain.facts": "حقائق",
} as const satisfies PartialTranslation<typeof source>;
