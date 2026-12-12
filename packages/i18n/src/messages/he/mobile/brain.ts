import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "חיפוש לפי נושא",
  "mobile.brain.factsHint":
    "חיפוש בעובדות שהסוכנים שלך יכולים להשתמש בהן. אפשר לפתוח עובדה כדי לראות את המקור שלה, לערוך או להסיר אותה.",
  "mobile.brain.facts": "עובדות",
} as const satisfies PartialTranslation<typeof source>;
