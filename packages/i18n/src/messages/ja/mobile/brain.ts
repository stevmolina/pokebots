import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "トピックで検索",
  "mobile.brain.factsHint":
    "エージェントが利用できる情報を検索します。項目を開くと、出典の確認、編集、削除ができます。",
  "mobile.brain.facts": "情報",
} as const satisfies PartialTranslation<typeof source>;
