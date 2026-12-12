import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "주제별 검색",
  "mobile.brain.factsHint":
    "에이전트가 사용할 수 있는 정보를 검색하세요. 항목을 열면 출처를 확인하거나 내용을 수정 또는 삭제할 수 있습니다.",
  "mobile.brain.facts": "정보",
} as const satisfies PartialTranslation<typeof source>;
