import type { AgentTask } from "@pokebots/contracts/ipc";
import * as Crypto from "expo-crypto";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useNavigationState, useRoute } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import Plus from "lucide-react-native/icons/plus";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatSettingsRow, chatTitle } from "@/features/chat/components/agent-sessions-section";
import {
  ChatListHeader,
  type ChatListItem,
  ChatListSearch,
  useChatListItems,
  useChatListPages,
} from "@/features/chat/components/chat-list-groups";
import { createLocalSessionId } from "@/features/chat/model/local-session";
import { setMainSession } from "@/features/chat/model/main-session";
import { TaskListRow } from "@/features/servers/components/task-list-row";
import { useAllServerTasks, useServerTasks } from "@/features/servers/model/use-server-tasks";
import { useThreadActions } from "@/features/servers/model/use-thread-actions";
import { SettleUndoBar } from "@/features/workspace/components/settle-undo-bar";
import { useAgentChats } from "@/features/workspace/components/use-agent-chats";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { type AgentChat, type TaskChat, taskChats } from "@/features/workspace/model/chats";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { LargeTitleScrollView } from "@/shared/components/large-title";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid, isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

/** The first rows that the list renders: more than a phone screen holds. */
const INITIAL_ROWS = 16;

const itemKey = (item: ChatListItem<AgentChat>) => item.key;

/**
 * The threads of all agents of one server, or of one agent. An old link that names a server and no
 * agent opens the threads of every joined server.
 */
export function ServerTasksScreen() {
  const { serverId, agentId } = useLocalSearchParams<{ serverId?: string; agentId?: string }>();
  if (typeof serverId === "string" && serverId && typeof agentId === "string" && agentId) {
    return <OneAgentTasks serverId={serverId} agentId={agentId} />;
  }
  return <AllServerTasks />;
}

/** The threads of one agent. The route names that agent and its server. */
function OneAgentTasks({ serverId, agentId }: { serverId: string; agentId: string }) {
  const { t } = useText();
  const serverName = useMobileWorkspaceSelector(
    (workspace) => workspace.servers.find((item) => item.id === serverId)?.name,
  );
  const hasServer = serverName !== undefined;
  const { agents, tasks, online, supported, ready, retry } = useServerTasks(serverId, { agentId });
  const agent = agents.find((item) => item.id === agentId);
  const note = !hasServer
    ? t("mobile.server.unavailable")
    : !supported
      ? t(online ? "mobile.server.threads.unsupported" : "mobile.server.threads.offline")
      : agents.length === 0
        ? t("mobile.server.threads.noAgents")
        : !online && tasks.length === 0
          ? t("mobile.server.threads.offline")
          : !ready && tasks.length === 0
            ? t("mobile.server.threads.loading")
            : null;
  return (
    <ThreadList
      title={agent ? t("mobile.server.threads.agentTitle", { name: agent.name }) : t("mobile.app.route.threads")}
      caption={serverName}
      agents={agents}
      singleAgentId={agentId}
      serverName={() => undefined}
      note={note}
      canStart={hasServer && supported && agents.length > 0}
      retry={retry}
      draft={{ serverId, agentId }}
    />
  );
}

/** The threads of every joined server that supports tasks. */
function AllServerTasks() {
  const { t } = useText();
  const hasJoined = useMobileWorkspaceSelector((current) => current.servers.length > 0);
  const { agents, tasks, online, supported, ready, retry, servers } = useAllServerTasks();
  const names = useMemo(() => new Map(servers.map((server) => [server.id, server.name])), [servers]);
  const many = servers.length > 1;
  const serverName = useCallback((serverId: string) => (many ? names.get(serverId) : undefined), [many, names]);
  const note = !hasJoined
    ? t("mobile.server.unavailable")
    : !supported
      ? t(online ? "mobile.server.threads.unsupported" : "mobile.server.threads.offline")
      : agents.length === 0
        ? t("mobile.server.threads.noAgents")
        : !online && tasks.length === 0
          ? t("mobile.server.threads.offline")
          : !ready && tasks.length === 0
            ? t("mobile.server.threads.loading")
            : null;
  return (
    <ThreadList
      title={t("mobile.app.route.threads")}
      agents={agents}
      serverName={serverName}
      note={note}
      canStart={agents.length > 0}
      retry={retry}
      draft={null}
    />
  );
}

interface ThreadListProps {
  title: string;
  caption?: string;
  agents: readonly MobileAgent[];
  /** Set on one agent's page, so each row leaves out the agent. */
  singleAgentId?: string;
  /** The server name for a row, or undefined when the list has one server. */
  serverName: (serverId: string) => string | undefined;
  note: string | null;
  canStart: boolean;
  retry: (() => void) | null;
  /** Set on one agent's page: plus starts a thread with that agent. */
  draft: { serverId: string; agentId: string } | null;
}

/** The shared list of a thread screen: the sections, the rows, and the plus button. */
function ThreadList({
  title,
  caption,
  agents,
  singleAgentId,
  serverName,
  note,
  canStart,
  retry,
  draft,
}: ThreadListProps) {
  const { t } = useText();
  const [search, setSearch] = useState("");
  const pages = useChatListPages();
  const insets = useSafeAreaInsets();
  // Without the visits: the list gives them to the shared rule.
  const chats = useAgentChats(agents, false);
  const sideChats = useMemo(() => new Map(taskChats(chats).map((chat) => [chat.key, chat])), [chats]);
  // A task has no server id, and the same task id can exist on two servers.
  const serverOf = useCallback(
    (task: AgentTask) => chats.find((chat) => chat.task === task)?.agent.serverId ?? "",
    [chats],
  );
  const actions = useThreadActions(serverOf);
  const [listWidth, setListWidth] = useState<number>();

  // One agent's page that opened on top of that agent's chat, from its thread menu or its swipe: a
  // thread from it takes the place of the page, so Back from the thread returns to the chat, as a
  // thread from the menu does. Elsewhere, such as over a thread, the page stays under the thread.
  const route = useRoute();
  const overAgentChat = useNavigationState((state) => {
    if (!singleAgentId) return false;
    const below = state.routes[state.routes.findIndex((candidate) => candidate.key === route.key) - 1];
    const params = below?.params;
    return (
      below?.name === "chat/[agentId]" &&
      params !== undefined &&
      "agentId" in params &&
      params.agentId === singleAgentId &&
      "serverId" in params &&
      params.serverId === draft?.serverId
    );
  });
  const show = singleAgentId && overAgentChat ? router.replace : router.push;
  const newTask = () => {
    void haptics.impact("soft");
    if (draft)
      show({
        pathname: "/task/[taskId]",
        params: { ...draft, taskId: createLocalSessionId(Crypto.randomUUID) },
      });
    else router.push({ pathname: "/new-task" });
  };
  const open = (task: AgentTask) =>
    show({
      pathname: "/task/[taskId]",
      params: { serverId: serverOf(task), agentId: task.agentId, taskId: task.id },
    });
  // The rows get handlers that do not change, so a memoized row does not render again. The handlers
  // read the current navigation and actions when the person touches the row.
  const latest = useRef({ open, run: actions.run });
  useLayoutEffect(() => {
    latest.current = { open, run: actions.run };
  });
  const openTask = useCallback((task: AgentTask) => latest.current.open(task), []);
  const runAction = useCallback((task: AgentTask, id: string) => latest.current.run(task, id), []);

  const openOwnChat = (chat: AgentChat) => {
    const { serverId, id: agentId } = chat.agent;
    setMainSession(serverId, agentId, null);
    if (overAgentChat) router.back();
    else router.push({ pathname: "/chat/[agentId]", params: { agentId, serverId, mainChat: "1" } });
  };
  const items = useChatListItems(
    chats,
    search,
    (chat) => [chatTitle(chat, t), chat.agent.name, serverName(chat.agent.serverId)].filter(Boolean).join(" "),
    pages,
    Boolean(singleAgentId),
  );

  const renderSideChat = (chat: TaskChat) => (
    <TaskListRow
      chat={chat}
      agent={singleAgentId ? undefined : chat.agent}
      serverName={serverName(chat.agent.serverId)}
      onPress={openTask}
      menu={{ actions: actions.menu(chat.task, chat.state), onAction: runAction }}
      slotWidth={listWidth}
    />
  );
  const renderItem = ({ item }: { item: ChatListItem<AgentChat> }) => {
    if (item.kind === "header")
      return (
        <ChatListHeader section={item.section} count={item.count} expanded={item.expanded} onToggle={item.onToggle} />
      );
    const sideChat = sideChats.get(item.chat.key);
    // The state of the row comes from the shared rule, with the visits of this phone.
    if (sideChat)
      return renderSideChat(sideChat.state === item.chat.state ? sideChat : { ...sideChat, state: item.chat.state });
    return (
      <ChatSettingsRow
        chat={item.chat}
        onOpen={() => openOwnChat(item.chat)}
        showAgent={!singleAgentId}
        serverName={serverName(item.chat.agent.serverId)}
      />
    );
  };

  return (
    <>
      {isIOS && chats.length > 0 && !note ? (
        <Stack.SearchBar
          placeholder={t("common.chatActivity.search")}
          autoCapitalize="none"
          hideWhenScrolling={false}
          hideNavigationBar={false}
          onChangeText={(event) => setSearch(event.nativeEvent.text)}
          onCancelButtonPress={() => setSearch("")}
        />
      ) : null}
      {isAndroid ? (
        <AndroidHeaderButton
          placement="right"
          glass
          icon={Plus}
          accessibilityLabel={t("common.chatActivity.newChat")}
          hidden={!canStart}
          onPress={newTask}
        />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="plus"
            accessibilityLabel={t("common.chatActivity.newChat")}
            hidden={!canStart}
            onPress={newTask}
          />
        </Stack.Toolbar>
      )}
      {/* A virtualized list in place of the scroll view, so a long list of threads does not mount at once. */}
      <LargeTitleScrollView
        title={title}
        caption={caption}
        renderScroll={(scrollProps, largeTitle) => (
          <Animated.FlatList
            {...scrollProps}
            // Android clips off-screen rows by default. With Fabric, a clipped row that mounts again can
            // crash with "The specified child already has a parent". iOS does not clip by default.
            removeClippedSubviews={false}
            onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}
            data={note ? [] : items}
            keyExtractor={itemKey}
            renderItem={renderItem}
            initialNumToRender={INITIAL_ROWS}
            onEndReached={pages.more}
            ListHeaderComponent={
              <>
                {largeTitle}
                <View className="pt-1">
                  {!isIOS && !note && chats.length > 0 ? (
                    // The Android large title header cannot display the native search bar.
                    <View className="px-4 pb-2">
                      <ChatListSearch value={search} onChange={setSearch} />
                    </View>
                  ) : null}
                  {note ? <EmptyNote text={note} /> : null}
                  {retry ? (
                    <Pressable accessibilityRole="button" className="px-5 py-2" onPress={retry}>
                      <Typography.Paragraph className="text-muted" style={typeScale.preview}>
                        {t("mobile.server.threads.loadFailed")}{" "}
                        <Typography.Paragraph className="font-medium text-accent-text" style={typeScale.preview}>
                          {t("common.retry")}
                        </Typography.Paragraph>
                      </Typography.Paragraph>
                    </Pressable>
                  ) : null}
                  {!note && items.length === 0 && !retry ? (
                    <EmptyNote
                      text={
                        search.trim()
                          ? t("mobile.search.emptyTitle")
                          : t(canStart ? "mobile.server.threads.emptyStart" : "mobile.server.threads.emptyList")
                      }
                    />
                  ) : null}
                </View>
              </>
            }
          />
        )}
      />
      <SettleUndoBar bottom={insets.bottom + 16} />
    </>
  );
}

function EmptyNote({ text }: { text: string }) {
  return (
    <Typography.Paragraph className="px-5 py-4 text-muted" style={typeScale.preview}>
      {text}
    </Typography.Paragraph>
  );
}
