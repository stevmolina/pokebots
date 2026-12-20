import type { AgentTask } from "@pokebots/contracts/ipc";
import type { AppFormat, MobileTranslate } from "@pokebots/i18n/mobile";
import { SETTLED_PAGE_SIZE, settledSection } from "@pokebots/team-client/chat-state";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useNavigationState, useRoute } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import Plus from "lucide-react-native/icons/plus";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { DRAFT_THREAD_ID } from "@/features/chat/components/chat-thread-menu";
import { TaskListRow } from "@/features/servers/components/task-list-row";
import { useAllServerTasks, useServerTasks } from "@/features/servers/model/use-server-tasks";
import { useThreadActions } from "@/features/servers/model/use-thread-actions";
import { SettleUndoBar } from "@/features/workspace/components/settle-undo-bar";
import { useAgentChats } from "@/features/workspace/components/use-agent-chats";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { chatDays, type TaskChat, taskChats, workingChats } from "@/features/workspace/model/chats";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { LargeTitleScrollView } from "@/shared/components/large-title";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

/** The first rows that the list renders: more than a phone screen holds. */
const INITIAL_ROWS = 16;

/** One row of the virtualized list: a section title, a thread, or the next page of the settled threads. */
type ThreadListItem =
  | { kind: "header"; key: string; title: string; count: number; settledOpen?: boolean }
  | { kind: "task"; key: string; chat: TaskChat }
  | { kind: "more"; key: string; count: number };

const itemKey = (item: ThreadListItem) => item.key;

/** Working, then the other threads by day, then Settled, as one flat list. Each thread is in it once. */
function listItems(
  chats: readonly TaskChat[],
  settledPages: number,
  { t, format }: { t: MobileTranslate; format: AppFormat },
): ThreadListItem[] {
  const items: ThreadListItem[] = [];
  const add = (key: string, title: string, shown: readonly TaskChat[], count = shown.length, open?: boolean) => {
    if (count === 0) return;
    items.push({ kind: "header", key, title, count, ...(open === undefined ? null : { settledOpen: open }) });
    for (const chat of shown) items.push({ kind: "task", key: chat.key, chat });
  };
  const working = taskChats(workingChats(chats));
  const inWorking = new Set(working.map((chat) => chat.key));
  add("section:working", t("mobile.server.threads.section.working"), working);
  const rest = chats.filter((chat) => !inWorking.has(chat.key));
  for (const day of chatDays(rest, Date.now())) {
    const title =
      day.name === "today"
        ? t("mobile.server.routines.today")
        : day.name === "yesterday"
          ? t("mobile.workspace.preview.yesterday")
          : format.date(new Date(day.day), { weekday: "short", month: "short", day: "numeric" });
    add(`day:${day.day}`, title, day.chats);
  }
  const count = settledSection(rest, Number.POSITIVE_INFINITY).length;
  const settled = settledPages > 0 ? settledSection(rest, settledPages) : [];
  add("section:settled", t("mobile.agent.list.settled.title"), settled, count, settledPages > 0);
  if (settledPages > 0 && count > settled.length)
    items.push({ kind: "more", key: "more", count: Math.min(count - settled.length, SETTLED_PAGE_SIZE) });
  return items;
}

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
      canStart={hasServer && online && supported && agents.length > 0}
      retry={retry}
      draft={{ serverId, agentId }}
    />
  );
}

/** The threads of every joined server that is online and serves tasks. */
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
  const { t, format } = useText();
  // The pages of the Settled section: 0 while it is closed.
  const [settledPages, setSettledPages] = useState(0);
  const insets = useSafeAreaInsets();
  const chats = useAgentChats(agents);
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
      params.agentId === singleAgentId
    );
  });
  const show = singleAgentId && overAgentChat ? router.replace : router.push;
  const newTask = () => {
    void haptics.impact("soft");
    if (draft) show({ pathname: "/task/[taskId]", params: { ...draft, taskId: DRAFT_THREAD_ID } });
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

  const items = useMemo(
    () => (note ? [] : listItems(taskChats(chats), settledPages, { t, format })),
    [note, chats, settledPages, t, format],
  );

  const renderItem = ({ item }: { item: ThreadListItem }) =>
    item.kind === "header" ? (
      <SectionHeader
        title={item.title}
        count={item.count}
        open={item.settledOpen}
        onToggle={() => setSettledPages((pages) => (pages > 0 ? 0 : 1))}
      />
    ) : item.kind === "task" ? (
      <TaskListRow
        chat={item.chat}
        agent={singleAgentId ? undefined : item.chat.agent}
        serverName={serverName(item.chat.agent.serverId)}
        onPress={openTask}
        menu={{ actions: actions.menu(item.chat.task, item.chat.state), onAction: runAction }}
        slotWidth={listWidth}
      />
    ) : (
      <Pressable
        accessibilityRole="button"
        className="self-start px-5 py-2"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        onPress={() => {
          void haptics.selection();
          setSettledPages((pages) => pages + 1);
        }}
      >
        <Typography.Paragraph className="font-medium text-accent-text" style={typeScale.preview}>
          {t("mobile.agent.list.settled.more", { count: item.count })}
        </Typography.Paragraph>
      </Pressable>
    );

  return (
    <>
      {isAndroid ? (
        <AndroidHeaderButton
          placement="right"
          glass
          icon={Plus}
          accessibilityLabel={t("mobile.server.threads.new")}
          hidden={!canStart}
          onPress={newTask}
        />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="plus"
            accessibilityLabel={t("mobile.server.threads.new")}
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
            data={items}
            keyExtractor={itemKey}
            renderItem={renderItem}
            initialNumToRender={INITIAL_ROWS}
            ListHeaderComponent={
              <>
                {largeTitle}
                <View className="pt-1">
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
                      text={t(canStart ? "mobile.server.threads.emptyStart" : "mobile.server.threads.emptyList")}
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

/** The title of a section. A tap on "Settled" opens or closes it. */
function SectionHeader({
  title,
  count,
  open,
  onToggle,
}: {
  title: string;
  count: number;
  /** Unset for a section that does not close. */
  open: boolean | undefined;
  onToggle: () => void;
}) {
  const { format } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <Pressable
      disabled={open === undefined}
      accessibilityRole={open === undefined ? "header" : "button"}
      accessibilityState={open === undefined ? undefined : { expanded: open }}
      className="flex-row items-center gap-1.5 px-5 pt-3.5 pb-1.5"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      onPress={() => {
        void haptics.selection();
        onToggle();
      }}
    >
      <Typography.Paragraph className="font-medium text-muted" style={typeScale.caption}>
        {title}
      </Typography.Paragraph>
      <Typography.Paragraph className="text-muted opacity-60" style={typeScale.caption}>
        {format.number(count)}
      </Typography.Paragraph>
      {open === undefined ? null : <Chevron size={14} color={muted} />}
    </Pressable>
  );
}
