import type { AgentTask } from "@pokebots/contracts/ipc";
import { isAgentTaskActive } from "./agent-tasks";

/** A chat of an agent: its own chat (`taskId` null) or a side thread. */
export interface LineageChat {
  agentId: string;
  taskId: string | null;
}

/** The workers that one chat started. Both lists are empty on a host without `agent-thread-lineage-v1`. */
export interface ChatLineage {
  /** The workers whose turn runs or waits to start, the oldest first. */
  running: AgentTask[];
  /** The workers that ended, the newest activity first. */
  previous: AgentTask[];
}

/**
 * The workers of one chat among the side threads of every agent: a worker can belong to another agent
 * than the chat that started it.
 */
export function chatLineage(tasks: readonly AgentTask[], chat: LineageChat): ChatLineage {
  const workers = tasks.filter(
    ({ parent }) => parent != null && parent.parentAgentId === chat.agentId && parent.parentTaskId === chat.taskId,
  );
  return {
    running: workers
      .filter(isAgentTaskActive)
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt)),
    previous: workers
      .filter((task) => !isAgentTaskActive(task))
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)),
  };
}
