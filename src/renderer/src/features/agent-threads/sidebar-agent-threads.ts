import { compareThreadItems, sideThreadItem } from "@pokebots/ui/features/conversation/threads/thread-items";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { sidebarEventTime } from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import type { SidebarAgentThreads } from "@pokebots/ui/features/sidebar/sidebar-types";
import type { AgentTasks } from "../agent-tasks/agent-tasks-state";
import { sidebarThreadMessageActivity } from "../sidebar/sidebar-active-threads";
import type { AgentThreadTabsState } from "./agent-thread-tabs";
import { type ThreadWaits, taskWaitsFor } from "./conversation-threads";

export interface SidebarAgentThreadsInput {
  tasks: AgentTasks;
  tabs: AgentThreadTabsState;
  /** The agent whose chat is open, or an empty string. */
  activeAgentId: () => string;
  waits: () => ThreadWaits;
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
  const openTasks = (agentId: string) => {
    const hidden = tabs.hidden();
    return (tasks.snapshot(agentId)?.tasks ?? []).filter((task) => task.state !== "closed" && !hidden.has(task.id));
  };
  return {
    activity: (agentId) => {
      const waits = input.waits();
      return openTasks(agentId).map((task) => {
        const waiting = taskWaitsFor(task, waits);
        const workId = task.activeTurnId ?? task.queuedMessages[0]?.deliveryId;
        const activity = sidebarThreadMessageActivity(
          tasks.conversation(task.id)?.messages ?? [],
          "user",
          workId,
          task.queue ?? [],
        );
        const phase = (() => {
          if (waiting) return "waiting";
          if (task.hold === "usage-limit") return "limited";
          if (task.state === "running" || task.state === "queued" || tasks.sendingToTask(task.id) || activity.background || task.awaitedReplies?.length)
            return "working";
          if (task.outcome === "failed") return "failed";
          if (task.outcome === "completed" || task.outcome === "interrupted" || activity.completed) return "done";
          return "idle";
        })();
        return {
          id: task.id,
          title: task.title,
          activity: {
            ...activity,
            phase,
            workId,
            userAt: Math.max(activity.userAt, sidebarEventTime(task.queuedMessages.at(-1)?.createdAt)),
            eventAt: sidebarEventTime(task.updatedAt),
            unread: tasks.unreadCount(task) > 0,
          },
        };
      });
    },
    threads: (agentId) => {
      const waits = input.waits();
      return openTasks(agentId)
        .map((task) => sideThreadItem(task, taskWaitsFor(task, waits), tasks.unreadCount(task)))
        .sort(compareThreadItems);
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
