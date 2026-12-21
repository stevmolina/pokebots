import { type ChatActivity, chatListText } from "@pokebots/team-client/chat-state";
import { useIsFocused } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import BookOpen from "lucide-react-native/icons/book-open";
import CircleDashed from "lucide-react-native/icons/circle-dashed";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import LoaderCircle from "lucide-react-native/icons/loader-circle";
import Search from "lucide-react-native/icons/search";
import Terminal from "lucide-react-native/icons/terminal";
import TextAlignStart from "lucide-react-native/icons/text-align-start";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import type { AgentChat } from "@/features/workspace/model/chats";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";

const icons = {
  working: CircleDashed,
  thinking: Ellipsis,
  searching: Search,
  reading: BookOpen,
  editing: TextAlignStart,
  testing: LoaderCircle,
  running: Terminal,
};

const rotate = { from: { transform: [{ rotate: "0deg" }] }, to: { transform: [{ rotate: "360deg" }] } };
const pulse = { from: { opacity: 0.45 }, to: { opacity: 1 } };

function WorkingIcon({ activity }: { activity: ChatActivity }) {
  const { t } = useText();
  const color = String(useThemeColor("accent"));
  const label = t(chatListText[activity]);
  const Icon = icons[activity];
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), 1800);
    return () => clearTimeout(timer);
  }, [shown]);
  const spin = activity === "testing" || activity === "working";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={10}
      className="h-6 min-w-6 flex-row items-center justify-center gap-1"
      onPress={(event) => {
        event.stopPropagation();
        setShown((visible) => !visible);
      }}
    >
      {shown ? (
        <Typography.Paragraph className="text-accent-text" type="body-xs">
          {label}
        </Typography.Paragraph>
      ) : null}
      <Animated.View
        style={
          focused && !reduced
            ? {
                animationName: spin ? rotate : pulse,
                animationIterationCount: "infinite",
                animationDuration: spin ? 1400 : 850,
                animationDirection: spin ? "normal" : "alternate",
                animationTimingFunction: spin ? "linear" : "ease-in-out",
              }
            : undefined
        }
      >
        <Icon size={16} color={color} strokeWidth={2} />
      </Animated.View>
    </Pressable>
  );
}

export function ChatActivityMark({ chat }: { chat: AgentChat }) {
  const { t } = useText();
  if (chat.state === "working") return <WorkingIcon activity={chat.activity ?? "working"} />;
  if (chat.state === "doneUnread")
    return <View accessibilityLabel={t("common.chatActivity.done")} className="size-1.5 rounded-full bg-accent" />;
  if (chat.state !== "needsYou") return null;
  const label =
    chat.wait === "takeover"
      ? t("mobile.agent.list.waiting.action.takeover")
      : chat.wait === "approval"
        ? t("common.chatActivity.approve")
        : chat.wait === "question"
          ? t("common.chatActivity.reply")
          : chat.phase === "limited"
            ? t("common.chatActivity.limited")
            : chat.phase === "interrupted"
              ? t("common.chatActivity.interrupted")
              : t("common.chatActivity.failed");
  return (
    <Typography.Paragraph type="body-sm" className={chat.wait ? "text-accent-text" : "text-danger-text"}>
      {label}
    </Typography.Paragraph>
  );
}
