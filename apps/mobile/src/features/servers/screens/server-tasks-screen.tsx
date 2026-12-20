import type { AgentTask, AgentTaskReadState } from "@pokebots/contracts/ipc";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import {
  TASKS_CLOSED_SHOWN,
  type TasksSection,
  type TasksSectionId,
  taskSections,
} from "@pokebots/team-client/agent-tasks";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useNavigationState, useRoute } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import Plus from "lucide-react-native/icons/plus";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { DRAFT_THREAD_ID } from "@/features/chat/components/chat-thread-menu";
import { useAllThreadReads, useServerThreadReads } from "@/features/chat/components/use-agent-thread-reads";
import { TaskListRow } from "@/features/servers/components/task-list-row";
import { useAllServerTasks, useServerTasks } from "@/features/servers/model/use-server-tasks";
import { useThreadActions } from "@/features/servers/model/use-thread-actions";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { useArchivedSettled, useThreadStatus } from "@/features/workspace/model/thread-settlement";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { LargeTitleScrollView } from "@/shared/components/large-title";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

const SECTION_TITLE = {
  needsYou: "mobile.server.threads.section.needsYou",
  working: "mobile.server.threads.section.working",
  waiting: "mobile.server.threads.section.waiting",
  unread: "mobile.server.threads.section.unread",
  read: "mobile.server.threads.section.read",
  closed: "mobile.server.threads.section.closed",
} as const satisfies Record<TasksSectionId, MobileTextKey>;

/** The first rows that the list renders: more than a phone screen holds. */
const INITIAL_ROWS = 16;

/** One row of the virtualized list: a section title, a thread, or the "Show all" button of the archive. */
type ThreadListItem =
  | { kind: "header"; key: string; section: TasksSectionId; count: number }
  | { kind: "task"; key: string; task: AgentTask; dimmed: boolean; unread: boolean }
  | { kind: "showAll"; key: string; count: number };

const itemKey = (item: ThreadListItem) => item.key;

/** The sections as one flat list, in the order of the screen. */
function listItems(
  sections: readonly TasksSection[],
  showAllClosed: boolean,
  taskKey: (task: AgentTask) => string,
  isUnread?: (task: AgentTask) => boolean,
): ThreadListItem[] {
  const items: ThreadListItem[] = [];
  for (const section of sections) {
    items.push({ kind: "header", key: `section:${section.id}`, section: section.id, count: section.count });
    for (const task of section.tasks) {
      items.push({
        kind: "task",
        key: taskKey(task),
        task,
        dimmed: section.id === "closed",
        unread: isUnread?.(task) ?? false,
      });
    }
    if (section.id === "closed" && !showAllClosed && section.count > TASKS_CLOSED_SHOWN) {
      items.push({ kind: "showAll", key: "show-all", count: section.count });
    }
  }
  return items;
}

/** The same threads in the same order. The task hooks give a new array on each render. */
function sameTasks(previous: readonly AgentTask[], next: readonly AgentTask[]): boolean {
  return previous.length === next.length && previous.every((task, index) => task === next[index]);
}

const taskIdentity = (serverOf: (task: AgentTask) => string, task: AgentTask) => `${serverOf(task)}:${task.id}`;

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
  const serverOf = useCallback((_task: AgentTask) => serverId, [serverId]);
  const actions = useThreadActions(serverId);
  const rawReads = useServerThreadReads(serverId, tasks).reads;
  const reads = useMemo(() => {
    if (!rawReads) return null;
    const mapped = new Map<string, AgentTaskReadState>();
    for (const [taskId, read] of rawReads) mapped.set(`${serverId}:${taskId}`, read);
    return mapped;
  }, [rawReads, serverId]);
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
      tasks={tasks}
      serverOf={serverOf}
      serverName={() => undefined}
      reads={reads}
      note={note}
      canStart={hasServer && online && supported && agents.length > 0}
      retry={retry}
      draft={{ serverId, agentId }}
      actions={actions}
    />
  );
}

/** The threads of every joined server that is online and serves tasks. */
function AllServerTasks() {
  const { t } = useText();
  const hasJoined = useMobileWorkspaceSelector((current) => current.servers.length > 0);
  const { agents, tasks, serverOf, online, supported, ready, retry, servers } = useAllServerTasks();
  const reads = useAllThreadReads(tasks, serverOf);
  const actions = useThreadActions(serverOf);
  const names = useMemo(() => new Map(servers.map((server) => [server.id, server.name])), [servers]);
  const many = servers.length > 1;
  const serverName = useCallback(
    (task: AgentTask) => (many ? names.get(serverOf(task)) : undefined),
    [many, names, serverOf],
  );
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
      tasks={tasks}
      serverOf={serverOf}
      serverName={serverName}
      reads={reads}
      note={note}
      canStart={agents.length > 0}
      retry={retry}
      draft={null}
      actions={actions}
    />
  );
}

interface ThreadListProps {
  title: string;
  caption?: string;
  agents: readonly MobileAgent[];
  /** Set on one agent's page, so each row leaves out the agent. */
  singleAgentId?: string;
  tasks: readonly AgentTask[];
  serverOf: (task: AgentTask) => string;
  /** The server name for a row, or undefined when the list has one server. */
  serverName: (task: AgentTask) => string | undefined;
  reads: ReadonlyMap<string, AgentTaskReadState> | null;
  note: string | null;
  canStart: boolean;
  retry: (() => void) | null;
  /** Set on one agent's page: plus starts a thread with that agent. */
  draft: { serverId: string; agentId: string } | null;
  actions: ReturnType<typeof useThreadActions>;
}

/** The shared list of a thread screen: the sections, the rows, and the plus button. */
function ThreadList({
  title,
  caption,
  agents,
  singleAgentId,
  tasks,
  serverOf,
  serverName,
  reads,
  note,
  canStart,
  retry,
  draft,
  actions,
}: ThreadListProps) {
  const { t } = useText();
  const [showAllClosed, setShowAllClosed] = useState(false);
  const agentById = useMemo(() => new Map(agents.map((item) => [`${item.serverId}:${item.id}`, item])), [agents]);
  const [listWidth, setListWidth] = useState<number>();
  const taskKey = useCallback((task: AgentTask) => taskIdentity(serverOf, task), [serverOf]);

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

  // Keeps the previous array while the threads are the same, so the sections are not made again.
  const [shownTasks, setShownTasks] = useState(tasks);
  if (shownTasks !== tasks && !sameTasks(shownTasks, tasks)) setShownTasks(tasks);
  // The unread threads as a string, because the read marks are a new map on each render.
  const unreadKey = reads
    ? shownTasks
        .filter((task) => (reads.get(taskKey(task))?.unreadCount ?? 0) > 0)
        .map((task) => taskKey(task))
        .join("\n")
    : null;
  // On a host where archived and settled are one state, a settled thread shows in the Settled section.
  const threadStatus = useThreadStatus();
  const archivedSettled = useArchivedSettled();
  const items = useMemo(() => {
    if (note) return [];
    const unread = unreadKey === null ? null : new Set(unreadKey ? unreadKey.split("\n") : []);
    const isUnread = unread ? (task: AgentTask) => unread.has(taskKey(task)) : undefined;
    const settled = (task: AgentTask) => {
      const taskServer = serverOf(task);
      return archivedSettled(taskServer) && threadStatus(taskServer, task.agentId, task.id) === "settled";
    };
    const sections = taskSections(shownTasks, showAllClosed, isUnread, undefined, settled).filter(
      (section) => section.tasks.length > 0,
    );
    return listItems(sections, showAllClosed, taskKey, isUnread);
  }, [note, shownTasks, showAllClosed, unreadKey, taskKey, serverOf, threadStatus, archivedSettled]);

  const renderItem = ({ item }: { item: ThreadListItem }) =>
    item.kind === "header" ? (
      <View className="flex-row items-center gap-1.5 px-5 pt-3.5 pb-1.5">
        <Typography.Paragraph accessibilityRole="header" className="font-medium text-muted" style={typeScale.caption}>
          {t(SECTION_TITLE[item.section])}
        </Typography.Paragraph>
        <Typography.Paragraph className="text-muted opacity-60" style={typeScale.caption}>
          {item.count}
        </Typography.Paragraph>
      </View>
    ) : item.kind === "task" ? (
      <TaskListRow
        task={item.task}
        agent={singleAgentId ? undefined : agentById.get(`${serverOf(item.task)}:${item.task.agentId}`)}
        serverName={serverName(item.task)}
        dimmed={item.dimmed}
        unread={item.unread}
        onPress={openTask}
        menu={{ actions: actions.menu(item.task), onAction: runAction }}
        slotWidth={listWidth}
      />
    ) : (
      <Pressable
        accessibilityRole="button"
        className="self-start px-5 py-2"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        onPress={() => {
          void haptics.selection();
          setShowAllClosed(true);
        }}
      >
        <Typography.Paragraph className="font-medium text-accent-text" style={typeScale.preview}>
          {t("mobile.server.threads.showAll", { count: item.count })}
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
