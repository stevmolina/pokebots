import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Поиск по теме",
  "mobile.brain.factsHint":
    "Найдите факты, которые могут использовать ваши агенты. Откройте факт, чтобы увидеть источник, изменить или удалить его.",
  "mobile.brain.facts": "Факты",
} as const satisfies PartialTranslation<typeof source>;
