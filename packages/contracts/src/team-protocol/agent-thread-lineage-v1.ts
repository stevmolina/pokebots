// Frozen optional agent-thread-lineage-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: a member who can send a
// message to an agent can read, for each side thread of that agent that another chat started as a
// worker (`start_agent_task`), the chat that started it. The link stays after the turn of the worker
// ends, unlike `agent-workers-v1`, which names only the workers whose first turn runs now. A host that
// grants this also grants `agent-tasks-v1`, whose task shape stays as it is.
//
// `list` answers the parent of each worker among the tasks that the `agent-tasks-v1` list answers, at
// most 50. `parentTaskId` is null for the parent agent's own chat. `parentTitle` is the title of the
// parent side thread when the host answered: null for the own chat and for a deleted parent. The host
// leaves out a parent whose agent the member cannot send a message to, a hidden one and a deleted one.
// No prompt, requester or message id crosses this route. `agent-tasks-changed` carries no parent: a
// parent does not change, so a client keeps the one that it read, and reads `list` again when the task
// list has a task that it does not know. The route is a POST with its id in the body. Widening any of
// it needs a second capability string.
import { type AgentTaskParent, type AgentTasksSnapshot, isAgentTaskParent } from "../ipc-agent-tasks";
import { isIdentifier } from "../ipc-bounded-values";
import { isDynamicRecord } from "../runtime-values";
import { adminRoute, fields, identifier, list, nullable, type OptionalRouteCodec, string } from "./admin-wire";

export const AGENT_THREAD_LINEAGE_CAPABILITY = "agent-thread-lineage-v1";
export const AGENT_THREAD_LINEAGE_ROUTES = { list: "/v1/agent-thread-lineage/list" } as const;

/** The most links that one answer carries: the size of the `agent-tasks-v1` task list. */
export const AGENT_THREAD_LINEAGE_LIMIT = 50;

const agent = fields({ agentId: identifier });
const link = fields({
  taskId: identifier,
  parentAgentId: identifier,
  parentTaskId: nullable(identifier),
  parentThreadId: identifier,
  parentTitle: nullable(string(120)),
});

export const AGENT_THREAD_LINEAGE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_THREAD_LINEAGE_ROUTES.list,
    adminRoute(
      (input) => {
        if (!isDynamicRecord(input) || Object.keys(input).length !== 1)
          throw new Error("Invalid agent thread lineage list.");
        return agent(input);
      },
      fields({ agentId: identifier, parents: list(link, AGENT_THREAD_LINEAGE_LIMIT) }),
    ),
  ],
]);

/** The parent of one worker, as `list` answers it. */
export interface AgentThreadLineageLink extends AgentTaskParent {
  taskId: string;
}

/** The parent of each worker of one agent. */
export interface AgentThreadLineage {
  agentId: string;
  parents: AgentThreadLineageLink[];
}

export function isAgentThreadLineage(value: unknown): value is AgentThreadLineage {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.agentId) &&
    Array.isArray(value.parents) &&
    value.parents.length <= AGENT_THREAD_LINEAGE_LIMIT &&
    value.parents.every((entry) => isDynamicRecord(entry) && isIdentifier(entry.taskId) && isAgentTaskParent(entry))
  );
}

/** `snapshot` with the parent of each task: the one that `lineage` names, or null for a task that is no worker. */
export function withAgentThreadLineage(snapshot: AgentTasksSnapshot, lineage: AgentThreadLineage): AgentTasksSnapshot {
  const byTask = new Map(
    lineage.agentId === snapshot.agentId ? lineage.parents.map(({ taskId, ...parent }) => [taskId, parent]) : [],
  );
  return { ...snapshot, tasks: snapshot.tasks.map((task) => ({ ...task, parent: byTask.get(task.id) ?? null })) };
}
