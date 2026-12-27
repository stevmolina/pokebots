import type { AgentQueueWait, AgentTask } from "@pokebots/contracts/ipc";
import { ownChats, shownChatKey } from "@pokebots/team-client/chat-lineage";
import { chatActivity, taskChatPhase, taskQueueStatus } from "@pokebots/team-client/chat-state";
import { compareThreadItems, sideThreadItem } from "@pokebots/ui/features/conversation/threads/thread-items";
import { MAIN_THREAD_ID, type ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { sidebarEventTime } from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import type { SidebarAgentThreads, SidebarWaitReason } from "@pokebots/ui/features/sidebar/sidebar-types";
import type { AgentTasks } from "../agent-tasks/agent-tasks-state";
import { sidebarThreadMessageActivity } from "../sidebar/sidebar-active-threads";
import type { AgentThreadTabsState } from "./agent-thread-tabs";
import { type ThreadWaits, taskWaitsFor } from "./conversation-threads";

// Worker links use conversation IDs. Sidebar navigation uses task IDs.
export function sidebarSessionItems(
  tasks: readonly AgentTask[],
  project: (task: AgentTask) => ThreadItem,
): ThreadItem[] {
  const byThread = new Map(tasks.map((task) => [task.threadId, task.id]));
  return tasks.map((task) => {
    const item = project(task);
    const worker = task.state === "running" ? task.worker : undefined;
    const parent = worker
      ? worker.parentAgentId === task.agentId
        ? byThread.get(worker.parentThreadId)
        : undefined
      : task.branch?.sourceTaskId;
    if (parent) item.parentId = parent;
    if (task.state === "running" && task.progress?.trim()) item.progress = task.progress.trim();
    return item;
  });
}

export interface SidebarAgentThreadsInput {
  tasks: AgentTasks;
  tabs: AgentThreadTabsState;
  /** The agent whose chat is open, or an empty string. */
  activeAgentId: () => string;
  waits: () => ThreadWaits;
  /** What the internal work of each chat waits for (`raisedWaits`). */
  raisedWaits?: (() => ReadonlyMap<string, SidebarWaitReason>) | undefined;
  backgroundWorkSince?: (agentId: string, taskId: string) => number | undefined;
  /** The messages that wait for their turn on the open server. */
  queueWaits?: (() => readonly AgentQueueWait[]) | undefined;
  /** Opens the agent's chat at the thread. */
  openThread: (agentId: string, threadId: string) => void;
  reconnecting?: (() => boolean) | undefined;
  /** Missing where the sidebar does not start a thread, such as in a chat window. */
  onNew?: ((agentId: string) => void) | undefined;
}

/**
 * The side threads of each agent, for the sidebar. The desktop, also with a joined server, and the web
 * client give their own tasks and tabs. Undefined on a host without side threads.
 */
export function sidebarAgentThreads(input: SidebarAgentThreadsInput): SidebarAgentThreads | undefined {
  const { tasks, tabs } = input;
  if (!tasks.available() && !input.reconnecting?.()) return undefined;
  // A hover, a focus and an open list can all ask for one agent before its first list comes back.
  const reading = new Set<string>();
  const waitOf = (task: AgentTask, waits: ThreadWaits) =>
    taskWaitsFor(task, waits) ?? input.raisedWaits?.().get(shownChatKey({ agentId: task.agentId, taskId: task.id }));
  const openTasks = (agentId: string) => {
    const hidden = tabs.hidden();
    return ownChats(tasks.snapshot(agentId)?.tasks ?? []).filter(
      (task) => task.state !== "closed" && !hidden.has(task.id),
    );
  };
  return {
    // The closed threads too: the Settled section lists them.
    activity: (agentId) => {
      const waits = input.waits();
      const hidden = tabs.hidden();
      return ownChats(tasks.snapshot(agentId)?.tasks ?? [])
        .filter((task) => !hidden.has(task.id))
        .map((task) =>
          sidebarTaskActivity(task, {
            waiting: waitOf(task, waits),
            messages: tasks.conversation(task.id)?.messages,
            backgroundWorkSince: input.backgroundWorkSince?.(agentId, task.id),
            unread: tasks.unreadCount(task),
            sending: tasks.sendingToTask(task.id),
            reconnecting: input.reconnecting?.(),
            wait: input.queueWaits?.().find((wait) => wait.agentId === agentId && wait.taskId === task.id),
          }),
        );
    },
    threads: (agentId) => {
      const waits = input.waits();
      return sidebarSessionItems(openTasks(agentId), (task) => {
        const item = sideThreadItem(task, waitOf(task, waits), tasks.unreadCount(task));
        if (item.status.kind === "idle" && tasks.sendingToTask(task.id)) item.status = { kind: "working" };
        if (input.reconnecting?.()) item.reconnecting = true;
        return item;
      }).sort(compareThreadItems);
    },
    openId: (agentId) => {
      if (input.activeAgentId() !== agentId) return undefined;
      const id = tabs.activeId(agentId);
      return id === MAIN_THREAD_ID ? undefined : id;
    },
    // Events keep a read list current, so a list is read once. An agent with running threads and the open
    // agent are read already.
    load: (agentId) => {
      if (!tasks.available() || tasks.snapshot(agentId) || reading.has(agentId)) return;
      reading.add(agentId);
      void tasks.loadTasks(agentId).finally(() => reading.delete(agentId));
    },
    onOpen: input.openThread,
    onNew: input.onNew,
  };
}

/** Projects the same thread list on the open server and on servers in the background. */
export function sidebarTaskActivity(
  task: AgentTask,
  options: {
    waiting?: SidebarWaitReason | undefined;
    messages?: Parameters<typeof sidebarThreadMessageActivity>[0] | undefined;
    unread: number;
    sending?: boolean | undefined;
    backgroundWorkSince?: number | undefined;
    reconnecting?: boolean | undefined;
    /** The message of this thread that the host reports as waiting for its turn. */
    wait?: AgentQueueWait | undefined;
  },
): ReturnType<NonNullable<SidebarAgentThreads["activity"]>>[number] {
  const workId = task.activeTurnId ?? task.queuedMessages[0]?.deliveryId;
  const activity = sidebarThreadMessageActivity(options.messages ?? [], "user", workId, task.queue ?? []);
  const phase = (() => {
    const now = taskChatPhase(task, {
      waiting: options.waiting !== undefined,
      busy: options.sending || options.backgroundWorkSince !== undefined,
    });
    return now === "idle" && activity.completed ? "done" : now;
  })();
  const queue = phase === "working" ? taskQueueStatus(task, options.wait) : null;
  return {
    id: task.id,
    title: task.title,
    closed: task.state === "closed",
    activity: {
      ...activity,
      phase,
      queue,
      step: task.state === "running" && task.activeTurnId ? chatActivity(task.activity) : undefined,
      waitReason: options.waiting,
      workId,
      startedAt: activity.startedAt ?? options.backgroundWorkSince,
      userAt: Math.max(activity.userAt, sidebarEventTime(task.queuedMessages.at(-1)?.createdAt)),
      eventAt: sidebarEventTime(task.updatedAt),
      unread: options.unread > 0,
      reconnecting: options.reconnecting,
    },
  };
}
