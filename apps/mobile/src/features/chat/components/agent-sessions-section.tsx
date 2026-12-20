import { SETTLED_PAGE_SIZE, settledSection } from "@pokebots/team-client/chat-state";
import { Typography } from "heroui-native";
import type { LucideIcon } from "lucide-react-native";
import BookOpen from "lucide-react-native/icons/book-open";
import Briefcase from "lucide-react-native/icons/briefcase";
import Bug from "lucide-react-native/icons/bug";
import CalendarDays from "lucide-react-native/icons/calendar-days";
import ChartLine from "lucide-react-native/icons/chart-line";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import CircleCheck from "lucide-react-native/icons/circle-check";
import Code from "lucide-react-native/icons/code";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import FileText from "lucide-react-native/icons/file-text";
import Globe from "lucide-react-native/icons/globe";
import Lightbulb from "lucide-react-native/icons/lightbulb";
import List from "lucide-react-native/icons/list";
import LoaderCircle from "lucide-react-native/icons/loader-circle";
import Mail from "lucide-react-native/icons/mail";
import MessageCircle from "lucide-react-native/icons/message-circle";
import MessageSquareText from "lucide-react-native/icons/message-square-text";
import Palette from "lucide-react-native/icons/palette";
import Plus from "lucide-react-native/icons/plus";
import Rocket from "lucide-react-native/icons/rocket";
import Search from "lucide-react-native/icons/search";
import Users from "lucide-react-native/icons/users";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { pickThreadTopicIcon, type ThreadTopicIconKind } from "@/features/chat/model/thread-topic-icon";
import { chatStatus } from "@/features/servers/model/agent-task-text";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { useAgentChats } from "@/features/workspace/components/use-agent-chats";
import { useSettleChat } from "@/features/workspace/components/use-settle-chat";
import { type AgentChat, chatDays, settleAction } from "@/features/workspace/model/chats";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { MenuView } from "@/shared/components/menu-view";
import { useText } from "@/shared/lib/text";
import { useMinuteClock } from "@/shared/lib/use-minute-clock";

/** The icon of each topic of an idle side thread, as the desktop thread tabs draw it. */
const TOPIC_ICONS: Record<ThreadTopicIconKind, LucideIcon> = {
  bug: Bug,
  chart: ChartLine,
  launch: Rocket,
  users: Users,
  search: Search,
  design: Palette,
  code: Code,
  mail: Mail,
  plan: CalendarDays,
  sales: Briefcase,
  web: Globe,
  book: BookOpen,
  idea: Lightbulb,
  document: FileText,
  default: MessageSquareText,
};

/** A working chat shows a spinner icon; another one shows the icon of its topic. */
function chatIcon(chat: AgentChat): LucideIcon {
  if (chat.state === "working") return LoaderCircle;
  return chat.task ? TOPIC_ICONS[pickThreadTopicIcon(chat.task.title)] : MessageCircle;
}

interface AgentSessionsSectionProps {
  agent: MobileAgent;
  /** The main session: `MAIN_THREAD_ID` or a task id. */
  activeId: string;
  /** The agent's color, for the unread dot. */
  color: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  onAll: () => void;
}

function useChatsOf(agent: MobileAgent): AgentChat[] {
  const agents = useMemo(() => [agent], [agent]);
  return useAgentChats(agents);
}

/**
 * The newest open chats of an agent, for its profile: at most `limit`, then "New session" and "All N
 * sessions", which opens the list with the settled ones.
 */
export function AgentSessionsSection({
  agent,
  activeId,
  color,
  limit,
  title,
  onOpen,
  onNew,
  onAll,
}: AgentSessionsSectionProps & { limit: number; title: string }) {
  const { t } = useText();
  const chats = useChatsOf(agent);
  const open = chatDays(chats, Date.now()).flatMap((day) => day.chats);
  return (
    <SettingsSection title={title}>
      {open.slice(0, limit).map((chat) => (
        <ChatSettingsRow key={chat.key} chat={chat} active={chat.id === activeId} color={color} onOpen={onOpen} />
      ))}
      <NewChatRow onNew={onNew} />
      <SettingsRow leading={<RowIcon icon={List} />} onPress={onAll}>
        <Typography.Paragraph>{t("mobile.chat.sessions.allCount", { count: chats.length })}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * All chats of an agent, to switch between them: "New session", the open chats by the day of their last
 * change, then the settled ones, closed until the user opens them. Each chat is here once, also the
 * agent's own chat.
 */
export function AgentChatSwitcher({ agent, activeId, color, onOpen, onNew }: Omit<AgentSessionsSectionProps, "onAll">) {
  const { t, format } = useText();
  const chats = useChatsOf(agent);
  const now = useMinuteClock();
  const [pages, setPages] = useState(0);
  const settledCount = settledSection(chats, Number.POSITIVE_INFINITY).length;
  const settled = pages > 0 ? settledSection(chats, pages) : [];
  const row = (chat: AgentChat) => (
    <ChatSettingsRow
      key={chat.key}
      chat={chat}
      active={chat.id === activeId}
      color={color}
      onOpen={onOpen}
      // The state and the time of the chat on a day; the day itself is the title of the group.
      withTime
    />
  );
  return (
    <>
      <SettingsSection>
        <NewChatRow onNew={onNew} />
      </SettingsSection>
      {chatDays(chats, now).map((day) => (
        <SettingsSection
          key={day.day}
          title={
            day.name === "today"
              ? t("mobile.server.routines.today")
              : day.name === "yesterday"
                ? t("mobile.workspace.preview.yesterday")
                : format.date(new Date(day.day), { weekday: "short", month: "short", day: "numeric" })
          }
        >
          {day.chats.map(row)}
        </SettingsSection>
      ))}
      {settledCount > 0 ? (
        <SettingsSection>
          <SettingsRow
            leading={<RowIcon icon={CircleCheck} />}
            expanded={pages > 0}
            trailing={
              <View className="flex-row items-center gap-2">
                <Typography.Paragraph className="text-grouped-secondary">
                  {format.number(settledCount)}
                </Typography.Paragraph>
                <RowIcon icon={pages > 0 ? ChevronDown : ChevronRight} />
              </View>
            }
            onPress={() => setPages(pages > 0 ? 0 : 1)}
          >
            <Typography.Paragraph>{t("mobile.agent.list.settled.title")}</Typography.Paragraph>
          </SettingsRow>
          {settled.map(row)}
          {pages > 0 && settledCount > settled.length ? (
            <SettingsRow disclosure={false} onPress={() => setPages(pages + 1)}>
              <Typography.Paragraph className="text-accent-text">
                {t("mobile.agent.list.settled.more", {
                  count: Math.min(settledCount - settled.length, SETTLED_PAGE_SIZE),
                })}
              </Typography.Paragraph>
            </SettingsRow>
          ) : null}
        </SettingsSection>
      ) : null}
    </>
  );
}

function NewChatRow({ onNew }: { onNew: () => void }) {
  const { t } = useText();
  return (
    <SettingsRow leading={<RowIcon icon={Plus} tone="accent" />} disclosure={false} onPress={onNew}>
      <Typography.Paragraph className="text-accent-text">{t("mobile.chat.sessions.new")}</Typography.Paragraph>
    </SettingsRow>
  );
}

/** One chat of the agent, with a menu to settle it or bring it back. */
function ChatSettingsRow({
  chat,
  active,
  color,
  onOpen,
  withTime = false,
}: {
  chat: AgentChat;
  active: boolean;
  color: string;
  onOpen: (id: string) => void;
  withTime?: boolean;
}) {
  const { t, format } = useText();
  const { settle, restore } = useSettleChat();
  const title = chat.task ? chat.task.title.trim() || t("mobile.chat.threads.new") : t("mobile.chat.threads.main");
  const status = chatStatus(chat, t);
  const time =
    withTime && chat.changedAt
      ? format.date(
          new Date(chat.changedAt),
          chat.state === "settled" ? { month: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" },
        )
      : null;
  const line =
    status && time ? t("mobile.server.threads.rowMetaTimeOnly", { status, when: time }) : (status ?? time ?? undefined);
  const action = settleAction(chat);
  const label = t(action === "restore" ? "mobile.server.threads.reopen" : "mobile.server.threads.close");
  const run = () => (action === "restore" ? restore(chat) : settle(chat));
  return (
    <SettingsRow
      leading={
        chat.state === "doneUnread" || chat.state === "needsYou" ? (
          <View className="size-5 items-center justify-center">
            <View className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
          </View>
        ) : (
          <RowIcon icon={chatIcon(chat)} />
        )
      }
      supportingText={line}
      checked={active}
      onPress={() => onOpen(chat.id)}
      trailing={
        action && withTime ? (
          <MenuView
            actions={[{ id: action, title: label, image: action === "restore" ? "arrow.clockwise" : "archivebox" }]}
            onPressAction={run}
            style={{ height: 32, width: 32 }}
          >
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={t("mobile.server.threads.actions")}
              className="size-8 items-center justify-center"
            >
              <RowIcon icon={Ellipsis} />
            </View>
          </MenuView>
        ) : undefined
      }
      // VoiceOver and TalkBack read the row as one element, so the menu is an action of the row too.
      accessibilityActions={action ? [{ name: action, label }] : undefined}
      onAccessibilityAction={run}
    >
      <Typography.Paragraph
        numberOfLines={1}
        weight={active ? "semibold" : undefined}
        className={chat.state === "settled" ? "text-grouped-secondary" : undefined}
      >
        {title}
      </Typography.Paragraph>
    </SettingsRow>
  );
}
