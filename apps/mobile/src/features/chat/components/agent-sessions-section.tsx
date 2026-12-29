import { Typography } from "heroui-native";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import List from "lucide-react-native/icons/list";
import Plus from "lucide-react-native/icons/plus";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { BloubAvatar } from "@/features/agents/components/bloub-avatar";
import { ChatActivityMark } from "@/features/chat/components/chat-activity-mark";
import {
  ChatListHeader,
  type ChatListPages,
  ChatListSearch,
  useChatListItems,
} from "@/features/chat/components/chat-list-groups";
import { chatStatus } from "@/features/servers/model/agent-task-text";
import { SettingsNote, SettingsRow } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { useAgentChats } from "@/features/workspace/components/use-agent-chats";
import { useSettleChat } from "@/features/workspace/components/use-settle-chat";
import { type AgentChat, settleAction } from "@/features/workspace/model/chats";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { MenuView } from "@/shared/components/menu-view";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { useText } from "@/shared/lib/text";

interface AgentChatSwitcherProps {
  agent: MobileAgent;
  activeId: string;
  onOpen: (id: string) => void;
  onNew: (() => void) | undefined;
  onAll?: (() => void) | undefined;
  /** Sessions that exist only on this phone, shown so their unsent text can be opened again. */
  pending?: readonly { id: string; title: string }[];
  /** When set, the screen owns search in its native navigation header. */
  search?: string | undefined;
  /** The pages of Settled and the search results. The screen adds one at the end of its scroll. */
  pages: ChatListPages;
}

function useChatsOf(agent: MobileAgent): AgentChat[] {
  const agents = useMemo(() => [agent], [agent]);
  // Without the visits: the list gives them to the shared rule.
  return useAgentChats(agents, false);
}

export function AgentChatSwitcher({
  agent,
  activeId,
  onOpen,
  onNew,
  onAll,
  search,
  pages,
  pending,
}: AgentChatSwitcherProps) {
  const { t } = useText();
  const [localSearch, setLocalSearch] = useState("");
  const query = search ?? localSearch;
  const chats = useChatsOf(agent);
  const items = useChatListItems(chats, query, (chat) => chatTitle(chat, t), pages, true);
  return (
    <View className="gap-1">
      {search === undefined ? <ChatListSearch value={localSearch} onChange={setLocalSearch} /> : null}
      {onNew ? <NewChatRow onNew={onNew} /> : null}
      {pending?.map((session) => (
        <SettingsRow
          key={session.id}
          disclosure={false}
          checked={session.id === activeId}
          onPress={() => onOpen(session.id)}
        >
          <Typography.Paragraph numberOfLines={1}>{session.title}</Typography.Paragraph>
        </SettingsRow>
      ))}
      {query.trim() && items.length === 0 ? <SettingsNote>{t("mobile.search.emptyTitle")}</SettingsNote> : null}
      {items.map((item) => {
        if (item.kind === "header")
          return (
            <ChatListHeader
              key={item.key}
              section={item.section}
              count={item.count}
              expanded={item.expanded}
              onToggle={item.onToggle}
            />
          );
        return <ChatSettingsRow key={item.key} chat={item.chat} active={item.chat.id === activeId} onOpen={onOpen} />;
      })}
      {onAll && !query.trim() ? (
        <SettingsRow leading={<RowIcon icon={List} />} onPress={onAll}>
          <Typography.Paragraph>{t("mobile.chat.sessions.allCount", { count: chats.length })}</Typography.Paragraph>
        </SettingsRow>
      ) : null}
    </View>
  );
}

function NewChatRow({ onNew }: { onNew: () => void }) {
  const { t } = useText();
  return (
    <SettingsRow leading={<RowIcon icon={Plus} tone="accent" />} disclosure={false} onPress={onNew}>
      <Typography.Paragraph className="font-medium text-accent-text">
        {t("common.chatActivity.newChat")}
      </Typography.Paragraph>
    </SettingsRow>
  );
}

export function chatTitle(chat: AgentChat, t: ReturnType<typeof useText>["t"]): string {
  return chat.task ? chat.task.title.trim() || t("mobile.chat.threads.new") : t("mobile.chat.threads.main");
}

/** A chat in the switcher, or an agent's own chat on the server list. */
export function ChatSettingsRow({
  chat,
  active,
  onOpen,
  showAgent = false,
  serverName,
}: {
  chat: AgentChat;
  active?: boolean;
  onOpen: (id: string) => void;
  showAgent?: boolean;
  serverName?: string;
}) {
  const { t, format } = useText();
  const { settle, restore } = useSettleChat();
  const title = showAgent ? chat.agent.name : chatTitle(chat, t);
  const status = chatStatus(chat, t);
  const when = chat.changedAt ? formatUpdatedAt(new Date(chat.changedAt).toISOString(), format) : "";
  const action = settleAction(chat);
  const label = t(action === "restore" ? "mobile.server.threads.reopen" : "mobile.server.threads.close");
  const run = () => (action === "restore" ? restore(chat) : settle(chat));
  return (
    <SettingsRow
      leading={
        showAgent ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <BloubAvatar
              agentId={chat.agent.id}
              serverId={chat.agent.serverId}
              hue={chat.agent.avatarHue}
              color={chat.agent.avatarColor}
              seed={chat.agent.avatarSeed}
              size={36}
              animateIdle={false}
            />
          </View>
        ) : undefined
      }
      supportingText={serverName}
      checked={active}
      disclosure={false}
      accessibilityLabel={status ? t("mobile.chat.threads.open", { title, status }) : undefined}
      onPress={() => onOpen(chat.id)}
      trailing={
        <View className="flex-row items-center gap-2">
          {when && chat.state !== "needsYou" && chat.state !== "working" ? (
            <Typography.Paragraph type="body-xs" className="text-muted">
              {when}
            </Typography.Paragraph>
          ) : null}
          <ChatActivityMark chat={chat} />
          {action ? (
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
          ) : null}
        </View>
      }
      accessibilityActions={action ? [{ name: action, label }] : undefined}
      onAccessibilityAction={action ? run : undefined}
    >
      <Typography.Paragraph
        numberOfLines={1}
        weight={chat.state === "doneUnread" ? "semibold" : undefined}
        className={chat.place === "settled" ? "text-grouped-secondary" : undefined}
      >
        {title}
      </Typography.Paragraph>
    </SettingsRow>
  );
}
