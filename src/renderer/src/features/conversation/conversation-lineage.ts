import type { AgentTask } from "@pokebots/contracts/ipc";
import {
  type ChatLineage,
  chatLineage,
  type DelegatedWork,
  delegatedWork,
  isInternalTask,
} from "@pokebots/team-client/chat-lineage";
import type { AgentProfile } from "@pokebots/ui/data";
import type { ParentChat } from "@pokebots/ui/features/conversation/threads/ParentChatBar";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import type { SidebarWaitReason } from "@pokebots/ui/features/sidebar/sidebar-types";
import type { AgentTasks } from "../agent-tasks/agent-tasks-state";
import type { AgentThreadTabsState } from "../agent-threads/agent-thread-tabs";
import { type ThreadWaits, taskWaitsFor } from "../agent-threads/conversation-threads";

/** The workers of the chat on screen, and the chat that started it. A side thread has its task id, the own chat null. */
export interface ConversationLineage {
  /** The workers whose first turn runs for this chat now. A host without the stored parents names them too. */
  workersOf: (taskId: string | null) => AgentTask[];
  /** Every worker of this chat that the host still lists. Empty on a host without `agent-thread-lineage-v1`. */
  of: (taskId: string | null) => ChatLineage;
  /**
   * The work that this chat started and the work below it, with what each one does now. Ended work shows
   * when it changed after `since`, in milliseconds. A worker of a host without the stored parents is not in it.
   */
  work: (taskId: string | null, since: number) => DelegatedWork;
  /** What a thread waits for from the person. */
  waitOf: (task: AgentTask) => SidebarWaitReason | undefined;
  /** The name of the agent that does the work. */
  agentName: (agentId: string) => string | undefined;
  /** The server is away, so the states are the last known ones. */
  offline: () => boolean;
  /** The chat that started this thread. Undefined for a thread that no chat started, and for a deleted parent. */
  parentOf: (task: AgentTask) => ParentChat | undefined;
  /** Opens the thread of a worker. An archived one is restored, as in the session list. */
  open: (agentId: string, taskId: string) => void;
}

export interface ConversationLineageInput {
  agent: () => AgentProfile | undefined;
  agents: () => readonly AgentProfile[];
  tasks: Pick<AgentTasks, "snapshot" | "conversation" | "loadTasks" | "promoteTask">;
  tabs: Pick<AgentThreadTabsState, "hidden" | "open" | "restore">;
  waits: () => ThreadWaits;
  offline: () => boolean;
  /** Shows the chat of an agent, on its open tab. */
  selectAgent: (agentId: string) => void;
}

/** The lineage of the open agent's chats, from the thread lists of every agent of the server. */
export function conversationLineage(input: ConversationLineageInput): ConversationLineage {
  const { tasks, tabs } = input;
  // A deleted thread waits for the end of its Undo time, and shows nowhere meanwhile.
  const listed = (agentId: string) =>
    (tasks.snapshot(agentId)?.tasks ?? []).filter((task) => !tabs.hidden().has(task.id));
  const allTasks = () => input.agents().flatMap((agent) => listed(agent.id));
  const find = (agentId: string, taskId: string) => listed(agentId).find((task) => task.id === taskId);
  const open = async (agentId: string, taskId: string | null): Promise<void> => {
    if (taskId !== null) {
      // The list of an agent that was not open can still load.
      if (!find(agentId, taskId)) await tasks.loadTasks(agentId);
      if (find(agentId, taskId)?.state === "closed") await tabs.restore(agentId, taskId);
      // Not listed, not restored, or the server changed meanwhile: there is no thread to open.
      if ((find(agentId, taskId)?.state ?? "closed") === "closed") return;
    }
    // The tab is written first, so a chat window that opens for the agent reads it.
    tabs.open(agentId, taskId ?? MAIN_THREAD_ID);
    input.selectAgent(agentId);
  };
  return {
    workersOf: (taskId) => {
      const agent = input.agent();
      const threadId = agent && (taskId === null ? agent.threadId : find(agent.id, taskId)?.threadId);
      if (!agent || !threadId) return [];
      return allTasks().flatMap((task) => {
        const { worker } = task;
        if (task.state !== "running" || !task.activeTurnId || !worker) return [];
        if (worker.parentAgentId !== agent.id || worker.parentThreadId !== threadId) return [];
        const steps = tasks
          .conversation(task.id)
          ?.messages.findLast((message) => message.turnId === task.activeTurnId && message.plan)?.plan?.steps;
        if (!steps) return [task];
        const step = steps.findIndex((entry) => entry.status === "inProgress") + 1;
        return [{ ...task, worker: { ...worker, step, total: steps.length } }];
      });
    },
    of: (taskId) => {
      const agent = input.agent();
      return agent ? chatLineage(allTasks(), { agentId: agent.id, taskId }) : { running: [], previous: [] };
    },
    work: (taskId, since) => {
      const agent = input.agent();
      return delegatedWork(
        agent ? allTasks() : [],
        { agentId: agent?.id ?? "", taskId },
        {
          waiting: (task) => taskWaitsFor(task, input.waits()) !== undefined,
          since,
        },
      );
    },
    waitOf: (task) => taskWaitsFor(task, input.waits()),
    agentName: (agentId) => input.agents().find((agent) => agent.id === agentId)?.name,
    offline: input.offline,
    parentOf: (task) => {
      const { parent } = task;
      if (!parent) return undefined;
      const { parentAgentId, parentTaskId } = parent;
      // The list has the current title; the host's answer can be older than a rename.
      const title =
        parentTaskId === null
          ? input.agents().find((agent) => agent.id === parentAgentId)?.name
          : (find(parentAgentId, parentTaskId)?.title ?? parent.parentTitle);
      if (!title) return undefined;
      // The list has only the newest threads. A parent past its end shows its title, with no way to it.
      const unlisted = parentTaskId !== null && tasks.snapshot(parentAgentId) && !find(parentAgentId, parentTaskId);
      return {
        title,
        onOpen: unlisted ? undefined : () => void open(parentAgentId, parentTaskId),
        onPromote: isInternalTask(task) ? () => void tasks.promoteTask(task.agentId, task.id) : undefined,
      };
    },
    open: (agentId, taskId) => void open(agentId, taskId),
  };
}
