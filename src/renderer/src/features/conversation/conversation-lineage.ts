import type { AgentTask } from "@pokebots/contracts/ipc";
import { type ChatLineage, chatLineage } from "@pokebots/team-client/chat-lineage";
import type { AgentProfile } from "@pokebots/ui/data";
import type { ParentChat } from "@pokebots/ui/features/conversation/threads/ParentChatBar";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import type { AgentTasks } from "../agent-tasks/agent-tasks-state";
import type { AgentThreadTabsState } from "../agent-threads/agent-thread-tabs";

/** The workers of the chat on screen, and the chat that started it. A side thread has its task id, the own chat null. */
export interface ConversationLineage {
  /** The workers whose first turn runs for this chat now. A host without the stored parents names them too. */
  workersOf: (taskId: string | null) => AgentTask[];
  /** Every worker of this chat that the host still lists. Empty on a host without `agent-thread-lineage-v1`. */
  of: (taskId: string | null) => ChatLineage;
  /** The chat that started this thread. Undefined for a thread that no chat started, and for a deleted parent. */
  parentOf: (task: AgentTask) => ParentChat | undefined;
  /** Opens the thread of a worker. An archived one is restored, as in the session list. */
  open: (agentId: string, taskId: string) => void;
}

export interface ConversationLineageInput {
  agent: () => AgentProfile | undefined;
  agents: () => readonly AgentProfile[];
  tasks: Pick<AgentTasks, "snapshot" | "conversation" | "loadTasks">;
  tabs: Pick<AgentThreadTabsState, "open" | "restore">;
  /** Shows the chat of an agent. False when another screen keeps the window. */
  selectAgent: (agentId: string) => boolean;
}

/** The lineage of the open agent's chats, from the thread lists of every agent of the server. */
export function conversationLineage(input: ConversationLineageInput): ConversationLineage {
  const { tasks, tabs } = input;
  const allTasks = () => input.agents().flatMap((agent) => tasks.snapshot(agent.id)?.tasks ?? []);
  const find = (agentId: string, taskId: string) => tasks.snapshot(agentId)?.tasks.find((task) => task.id === taskId);
  const open = async (agentId: string, taskId: string | null): Promise<void> => {
    if (!input.selectAgent(agentId)) return;
    if (taskId === null) {
      tabs.open(agentId, MAIN_THREAD_ID);
      return;
    }
    // The list of an agent that was not open can still load.
    if (!find(agentId, taskId)) await tasks.loadTasks(agentId);
    if (find(agentId, taskId)?.state === "closed") await tabs.restore(agentId, taskId);
    else tabs.open(agentId, taskId);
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
    parentOf: (task) => {
      const { parent } = task;
      if (!parent) return undefined;
      const { parentAgentId, parentTaskId } = parent;
      // The list has the current title; the host's answer can be older than a rename.
      const title =
        parentTaskId === null
          ? input.agents().find((agent) => agent.id === parentAgentId)?.name
          : (find(parentAgentId, parentTaskId)?.title ?? parent.parentTitle);
      return title ? { title, onOpen: () => void open(parentAgentId, parentTaskId) } : undefined;
    },
    open: (agentId, taskId) => void open(agentId, taskId),
  };
}
