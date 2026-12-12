import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Konuya göre ara",
  "mobile.brain.factsHint":
    "Ajanlarınızın kullanabileceği bilgileri arayın. Kaynağını görmek, düzenlemek veya silmek için bilgiyi açın.",
  "mobile.brain.facts": "Bilgiler",
} as const satisfies PartialTranslation<typeof source>;
