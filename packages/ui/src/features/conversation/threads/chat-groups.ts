import { type ChatPhase, chatListText } from "@pokebots/team-client/chat-state";
import type { SidebarWaitReason } from "@pokebots/ui/features/sidebar/sidebar-types";
import type { TextValue } from "@pokebots/ui/text";

/** Opens the request in its chat. A failed turn has no pending decision. */
export function chatAttentionLabel(phase: ChatPhase, reason: SidebarWaitReason | undefined, t: TextValue["t"]): string {
  if (phase === "failed") return t(chatListText.failed);
  if (phase === "interrupted") return t(chatListText.interrupted);
  if (phase === "limited") return t(chatListText.limited);
  if (reason === "approval") return t(chatListText.approve);
  if (reason === "question") return t(chatListText.reply);
  if (reason === "takeover") return t("sidebar.waiting.action.takeover");
  return t(chatListText.needsYou);
}
