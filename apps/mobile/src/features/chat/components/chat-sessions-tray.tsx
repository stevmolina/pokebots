import { router } from "expo-router";
import { Typography } from "heroui-native";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { memo, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { RoutineMarker } from "@/features/chat/model/chat-messages";
import { previewType as type } from "@/features/design-preview/model/preview-tokens";
import { chatStatus } from "@/features/servers/model/agent-task-text";
import { useAgentChats } from "@/features/workspace/components/use-agent-chats";
import { type TaskChat, taskChats, workingChats } from "@/features/workspace/model/chats";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { ChatActivityMark } from "./chat-activity-mark";
import { useRevealChatListEnd } from "./chat-list-end";
import { RoutineMarkerRow } from "./chat-routine-marker";

/** The last routine and the active side chats share one line in the scrolling footer. */
export const ChatSessionsTray = memo(function ChatSessionsTray({
  agent,
  routine,
}: {
  agent: MobileAgent;
  routine: RoutineMarker | null;
}) {
  const { t } = useText();
  const colors = useCalmColors();
  const [open, setOpen] = useState(false);
  const revealEnd = useRevealChatListEnd();
  // Set on a tap that opens the list: the next layout, with the rows, scrolls the chat to its end.
  const revealOnLayout = useRef(false);
  const agents = useMemo(() => [agent], [agent]);
  const chats = useAgentChats(agents);
  const active = useMemo(() => taskChats(workingChats(chats)).filter((chat) => chat.place !== "doneUnread"), [chats]);
  const status = (chat: TaskChat) => chatStatus(chat, t) ?? t("mobile.server.threads.state.new");
  if (!routine && !active.length) return null;
  const Chevron = open ? ChevronDown : ChevronRight;
  const openTask = (taskId: string) => {
    void haptics.selection();
    router.replace({ pathname: "/task/[taskId]", params: { serverId: agent.serverId, agentId: agent.id, taskId } });
  };
  return (
    <View
      style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.groupSeparator }}
      onLayout={() => {
        if (!revealOnLayout.current) return;
        revealOnLayout.current = false;
        revealEnd();
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {routine ? (
          <View style={{ flex: 1 }}>
            <RoutineMarkerRow key={routine.id} message={routine} />
          </View>
        ) : null}
        {active.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={t("mobile.chat.sessionsTray.label", { count: active.length })}
            onPress={() => {
              void haptics.selection();
              revealOnLayout.current = !open;
              setOpen(!open);
            }}
            style={({ pressed }) => ({
              minHeight: 40,
              flexDirection: "row",
              alignItems: "center",
              maxWidth: routine ? "48%" : "100%",
              marginStart: "auto",
              gap: 6,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.accent }} />
            <Typography.Paragraph type="body-xs" style={{ color: colors.section, flexShrink: 1 }}>
              {t("mobile.chat.sessionsTray.title", { count: active.length })}
            </Typography.Paragraph>
            <Chevron size={14} color={colors.section} style={open ? undefined : MIRROR_IN_RTL} />
          </Pressable>
        ) : null}
      </View>
      {open
        ? active.map((chat) => (
            <Pressable
              key={chat.key}
              accessibilityRole="button"
              accessibilityLabel={t("mobile.chat.threads.open", { title: chat.task.title, status: status(chat) })}
              onPress={() => openTask(chat.id)}
              style={({ pressed }) => ({
                minHeight: 44,
                flexDirection: "row",
                alignItems: "center",
                paddingStart: 15,
                gap: 8,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Typography numberOfLines={2} style={[type.quietLine, { color: colors.title, flex: 1 }]}>
                {chat.task.title}
              </Typography>
              <ChatActivityMark chat={chat} />
            </Pressable>
          ))
        : null}
    </View>
  );
});
