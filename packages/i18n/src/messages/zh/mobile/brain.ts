import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "按主题搜索",
  "mobile.brain.factsHint": "搜索智能体可使用的事实。打开一条事实即可查看来源、编辑或删除。",
  "mobile.brain.facts": "事实",
} as const satisfies PartialTranslation<typeof source>;
