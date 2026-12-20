import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/update";

export const messages = {
  "status.update.waitingForWork": "正在等待任务完成",
} as const satisfies PartialTranslation<typeof source>;
