import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { useThemeColor } from "heroui-native/hooks";
import type { LucideIcon } from "lucide-react-native";
import MessageCircleQuestionMark from "lucide-react-native/icons/message-circle-question-mark";
import MousePointer2 from "lucide-react-native/icons/mouse-pointer-2";
import ShieldCheck from "lucide-react-native/icons/shield-check";
import { View } from "react-native";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";

/** One icon per wait reason, the same icons as the desktop sidebar. */
const WAIT_ICON = {
  question: MessageCircleQuestionMark,
  approval: ShieldCheck,
  takeover: MousePointer2,
} as const satisfies Record<MobileAgentWaitReason, LucideIcon>;

/** The action that resolves each wait. */
export const AGENT_WAIT_ACTION = {
  question: "mobile.agent.list.waiting.action.question",
  approval: "mobile.agent.list.waiting.action.approval",
  takeover: "mobile.agent.list.waiting.action.takeover",
} as const satisfies Record<MobileAgentWaitReason, MobileTextKey>;

export const AGENT_WAIT_STATE = {
  question: "mobile.agent.list.waiting.state.question",
  approval: "mobile.agent.list.waiting.state.approval",
  takeover: "mobile.agent.list.waiting.state.takeover",
} as const satisfies Record<MobileAgentWaitReason, MobileTextKey>;

/**
 * The activity mark on the avatar of an agent that waits for the user. It sits on the avatar's
 * lower edge, as on the desktop, so it is the first mark the eye finds in a busy list.
 */
export function AgentWaitBadge({ reason, size = 20 }: { reason: MobileAgentWaitReason; size?: number }) {
  const [background, accent, glyph] = useThemeColor(["background", "accent", "accent-foreground"]);
  const Icon = WAIT_ICON[reason];
  return (
    <View
      pointerEvents="none"
      className="absolute items-center justify-center rounded-full border-2"
      style={{
        right: -3,
        bottom: -3,
        width: size,
        height: size,
        borderColor: background,
        backgroundColor: String(accent),
      }}
    >
      <Icon color={String(glyph)} size={Math.round(size * 0.58)} strokeWidth={2.4} />
    </View>
  );
}
