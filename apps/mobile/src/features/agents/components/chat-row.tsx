import type { ChatQueueStatus } from "@pokebots/team-client/chat-state";
import { Link } from "expo-router";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import RotateCcw from "lucide-react-native/icons/rotate-ccw";
import Sun from "lucide-react-native/icons/sun";
import { type ComponentProps, memo } from "react";
import { Pressable, View } from "react-native";
import { SwipeActionRow } from "@/features/agents/components/agent-pin-swipe-row";
import { BloubAvatar } from "@/features/agents/components/bloub-avatar";
import { ChatLinkPressable } from "@/features/agents/components/chat-link-pressable";
import { useListRowChrome } from "@/features/agents/components/use-list-row-chrome";
import { ChatActivityMark } from "@/features/chat/components/chat-activity-mark";
import { previewSize, previewType } from "@/features/design-preview/model/preview-tokens";
import { chatStatus } from "@/features/servers/model/agent-task-text";
import { unsnoozeChat } from "@/features/settings/model/chat-list-view";
import { useQueueStatusText } from "@/features/workspace/components/queue-wait-line";
import { useSettleChat } from "@/features/workspace/components/use-settle-chat";
import { type AgentChat, settleAction } from "@/features/workspace/model/chats";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

interface ChatRowProps {
  chat: AgentChat;
  /** The list is moving. A row that mounts then waits to add its swipe. */
  scrolling?: boolean;
  index?: number;
  /** Runs before the chat opens, such as the change of server in All machines. */
  onOpen?: ((chat: AgentChat) => void) | undefined;
}

const href = ({ agent, task }: AgentChat) =>
  task
    ? ({
        pathname: "/task/[taskId]",
        params: { agentId: agent.id, serverId: agent.serverId, taskId: task.id },
      } as const)
    : ({
        pathname: "/chat/[agentId]",
        params: { agentId: agent.id, serverId: agent.serverId, mainChat: "1" },
      } as const);

/**
 * One chat in a section of home. A swipe settles the chat, brings it back, or ends its snooze.
 */
export const ChatRow = memo(
  ChatRowContent,
  (previous, next) =>
    sameChat(previous.chat, next.chat) &&
    previous.scrolling === next.scrolling &&
    previous.index === next.index &&
    previous.onOpen === next.onOpen,
);

/** The chats are made again when one of them changes, so a row compares what it shows. */
function sameChat(previous: AgentChat, next: AgentChat): boolean {
  return (
    previous.key === next.key &&
    previous.agent === next.agent &&
    previous.task === next.task &&
    previous.phase === next.phase &&
    previous.state === next.state &&
    previous.place === next.place &&
    previous.wait === next.wait &&
    previous.activity === next.activity &&
    previous.queue?.state === next.queue?.state &&
    previous.queue?.reason === next.queue?.reason &&
    previous.queue?.since === next.queue?.since &&
    previous.changedAt === next.changedAt &&
    previous.snoozedUntil === next.snoozedUntil &&
    previous.live === next.live
  );
}

function ChatRowContent({ chat, scrolling = false, index = 0, onOpen }: ChatRowProps) {
  const { t } = useText();
  const chrome = useListRowChrome(true, scrolling, index);
  const { settle, restore } = useSettleChat();
  const { task } = chat;
  const title = task ? task.title.trim() || t("mobile.chat.threads.new") : t("mobile.chat.threads.main");
  const snoozed = chat.live && chat.place !== "settled" && chat.snoozedUntil !== undefined;
  const action = snoozed ? "wake" : settleAction(chat);
  const actionLabel =
    action &&
    (action === "wake"
      ? t("mobile.agent.snooze.wake")
      : t(action === "settle" ? "mobile.agent.list.settleNamed" : "mobile.agent.list.restoreNamed", { name: title }));
  const run = () => {
    if (action === "wake") unsnoozeChat(chat.agent.serverId, chat.agent.id, chat.id);
    else if (action === "settle") settle(chat);
    else restore(chat);
  };
  const row = (
    <Link href={href(chat)} asChild>
      <Link.Trigger>
        <ChatRowBody
          chat={chat}
          title={title}
          beforeOpen={onOpen ? () => onOpen(chat) : undefined}
          // The swipe is a gesture, so a screen reader gets it as an action of the row.
          accessibilityActions={action && actionLabel ? [{ name: action, label: actionLabel }] : undefined}
          onAccessibilityAction={run}
        />
      </Link.Trigger>
    </Link>
  );
  if (!chrome || !action || !actionLabel) return row;
  return (
    <SwipeActionRow
      // The row of a chat that comes back must not keep the swipe position of the settle.
      key={action}
      name={title}
      action={{
        icon: action === "wake" ? Sun : action === "settle" ? Check : RotateCcw,
        text:
          action === "wake"
            ? actionLabel
            : t(action === "settle" ? "mobile.server.threads.close" : "mobile.server.threads.reopen"),
        label: actionLabel,
      }}
      onAction={run}
    >
      {row}
    </SwipeActionRow>
  );
}

function ChatRowBody({
  chat,
  title,
  beforeOpen,
  onPress,
  accessibilityActions,
  onAccessibilityAction,
}: {
  chat: AgentChat;
  title: string;
  beforeOpen: (() => void) | undefined;
  onPress?: ComponentProps<typeof ChatLinkPressable>["onPress"];
  accessibilityActions: ComponentProps<typeof ChatLinkPressable>["accessibilityActions"];
  onAccessibilityAction: () => void;
}) {
  const { t, format } = useText();
  const colors = useCalmColors();
  const { agent, task } = chat;
  const settled = chat.place === "settled";
  const status = settled ? null : chatStatus(chat, t);
  const name = chat.live
    ? agent.name
    : t("mobile.agent.list.chatMeta", { agent: agent.name, state: t("mobile.workspace.status.offline") });
  const line = status ? t("mobile.agent.list.chatMeta", { agent: name, state: status }) : name;
  const at = chat.changedAt ? new Date(chat.changedAt).toISOString() : null;
  return (
    <ChatLinkPressable
      chatId={task ? undefined : agent.id}
      accessibilityRole="button"
      accessibilityLabel={t("mobile.agent.list.withState", { label: title, state: line })}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      className="w-full"
      // Link injects its navigation into this component.
      onPress={(event) => {
        beforeOpen?.();
        onPress?.(event);
      }}
    >
      {({ pressed }) => (
        <View
          style={{
            minHeight: previewSize.rowHeight,
            width: "100%",
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: colors.background,
            opacity: pressed ? 0.58 : 1,
            paddingLeft: previewSize.rowAvatarInset,
            paddingRight: previewSize.rowTrailingInset,
          }}
        >
          <View style={{ opacity: settled ? 0.6 : 1 }}>
            <BloubAvatar
              agentId={agent.id}
              serverId={agent.serverId}
              hue={agent.avatarHue}
              color={agent.avatarColor}
              seed={agent.avatarSeed}
              avatarUrl={agent.avatarUrl}
              size={previewSize.rowAvatar}
              animateIdle={false}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0, marginLeft: previewSize.rowTextGap }}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: previewSize.rowTrailingGap }}>
              <Typography
                numberOfLines={1}
                style={[
                  previewType.rowTitle,
                  {
                    flex: 1,
                    color: settled ? colors.section : colors.title,
                    // Semibold marks an unread chat. Opening the chat makes it regular.
                    fontWeight: chat.state === "doneUnread" ? "600" : "400",
                  },
                ]}
              >
                {title}
              </Typography>
              {settled ? (
                <Typography style={[previewType.rowTime, { color: colors.time }]}>
                  {formatUpdatedAt(at, format)}
                </Typography>
              ) : (
                <ChatActivityMark chat={chat} />
              )}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: previewSize.rowTrailingGap }}>
              <Typography numberOfLines={1} style={[previewType.rowPreview, { flex: 1, color: colors.preview }]}>
                {chat.queue && !settled && chat.live ? <QueueRowText queue={chat.queue} agent={agent.name} /> : name}
              </Typography>
            </View>
          </View>
        </View>
      )}
    </ChatLinkPressable>
  );
}

/** The second line of a row whose message waits, with the time and the reason. */
function QueueRowText({ queue, agent }: { queue: ChatQueueStatus; agent: string }) {
  const { t } = useText();
  const state = useQueueStatusText(queue);
  return t("mobile.agent.list.chatMeta", { agent, state });
}

/** Adds the next page of the Settled section. */
export function ShowMoreSettled({ count, onPress }: { count: number; onPress: () => void }) {
  const { t } = useText();
  const colors = useCalmColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        void haptics.selection();
        onPress();
      }}
      style={({ pressed }) => ({
        minHeight: previewSize.sectionPitch,
        justifyContent: "center",
        paddingHorizontal: previewSize.sectionInset,
        backgroundColor: colors.background,
        opacity: pressed ? 0.5 : 1,
      })}
    >
      <Typography style={[previewType.section, { color: colors.accent }]}>
        {t("mobile.agent.list.settled.more", { count })}
      </Typography>
    </Pressable>
  );
}
