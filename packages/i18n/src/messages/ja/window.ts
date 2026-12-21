import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  // Native window titles.
  "window.localHostTitle": "Pokebots ローカルホスト",
  "window.localClientTitle": "Pokebots ローカルクライアント",
  "window.additionalTitle": "Pokebots · ウィンドウ {number}",
  "window.computerUsePermissionTitle": "Computer Use をオンにする",
} as const satisfies PartialTranslation<typeof source>;
