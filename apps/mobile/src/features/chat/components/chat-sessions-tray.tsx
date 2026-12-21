import { router } from "expo-router";
import { Typography } from "heroui-native";
import { memo, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { previewType as type } from "@/features/design-preview/model/preview-tokens";
import { chatStatus } from "@/features/servers/model/agent-task-text";
import { useAgentChats } from "@/features/workspace/components/use-agent-chats";
import { type TaskChat, taskChats, workingChats } from "@/features/workspace/model/chats";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { ChatActivityMark } from "./chat-activity-mark";
import { useRevealChatListEnd } from "./chat-list-end";

/**
 * The side chats of the agent that need the user or work, above the composer. Closed, it is one quiet row under a small divider pill: the count and what the
 * newest chat does now. A tap opens the list; each row opens its chat. It shows nothing with no such chat.
 * The tray sits at the end of the chat list, so an open list scrolls the chat to its end and shows in
 * full above the composer, with or without the keyboard.
 */
export const ChatSessionsTray = memo(function ChatSessionsTray({ agent }: { agent: MobileAgent }) {
  const { t } = useText();
  const colors = useCalmColors();
  const [open, setOpen] = useState(false);
  const revealEnd = useRevealChatListEnd();
  // Set on a tap that opens the list: the next layout, with the rows, scrolls the chat to its end.
  const revealOnLayout = useRef(false);
  const agents = useMemo(() => [agent], [agent]);
  const chats = useAgentChats(agents);
  const active = useMemo(() => taskChats(workingChats(chats)).filter((chat) => chat.state !== "doneUnread"), [chats]);
  const status = (chat: TaskChat) => chatStatus(chat, t) ?? t("mobile.server.threads.state.new");
  const first = active[0];
  if (!first) return null;
  const openTask = (taskId: string) => {
    void haptics.selection();
    router.replace({ pathname: "/task/[taskId]", params: { serverId: agent.serverId, agentId: agent.id, taskId } });
  };
  return (
    <View
      style={{ paddingHorizontal: 16, paddingBottom: 8 }}
      onLayout={() => {
        if (!revealOnLayout.current) return;
        revealOnLayout.current = false;
        revealEnd();
      }}
    >
      <View
        style={{
          alignSelf: "center",
          width: 36,
          height: 4,
          borderRadius: 2,
          backgroundColor: colors.groupSeparator,
          marginBottom: 6,
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityValue={open ? undefined : { text: status(first) }}
        accessibilityLabel={t("mobile.chat.sessionsTray.label", { count: active.length })}
        onPress={() => {
          void haptics.selection();
          revealOnLayout.current = !open;
          setOpen(!open);
        }}
        style={({ pressed }) => ({
          minHeight: 36,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.accent }} />
        <Typography style={[type.quietLine, { color: colors.section }]}>
          {t("mobile.chat.sessionsTray.title", { count: active.length })}
        </Typography>
        {!open ? (
          <Typography numberOfLines={1} style={[type.quietLine, { color: colors.quietLine, flex: 1 }]}>
            {first.task.title}
          </Typography>
        ) : null}
        {!open ? <ChatActivityMark chat={first} /> : null}
      </Pressable>
      {open
        ? active.map((chat) => (
            <Pressable
              key={chat.key}
              accessibilityRole="button"
              accessibilityLabel={t("mobile.chat.threads.open", { title: chat.task.title, status: status(chat) })}
              onPress={() => openTask(chat.id)}
              style={({ pressed }) => ({
                minHeight: 36,
                flexDirection: "row",
                alignItems: "center",
                paddingLeft: 15,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Typography numberOfLines={1} style={[type.quietLine, { color: colors.title, flex: 1 }]}>
                {chat.task.title}
              </Typography>
              <ChatActivityMark chat={chat} />
            </Pressable>
          ))
        : null}
    </View>
  );
});
