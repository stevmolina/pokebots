// Frozen optional agent-thread-purpose-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: a member who can send a message
// to an agent can read what an agent made each side thread of that agent for, with the chat that asked,
// and can make an internal thread a chat of its own. A host that grants this also grants `agent-tasks-v1`,
// whose task shape stays as it is, and `agent-thread-lineage-v1`, whose meaning stays as it is.
//
// `list` answers only the threads with a recorded purpose, at most 50. `internal` always has a parent: the
// host leaves out an internal thread whose parent chat is gone, or whose parent agent the member cannot
// send a message to, so that the member still finds the thread in the chat list. `independent` has a null
// parent in those cases. `promote` has an empty answer and changes nothing for a thread that is not
// internal. No prompt, requester or message id crosses these routes. `agent-tasks-changed` carries no
// purpose: a client keeps the one that it read, and reads `list` again when the task list has an
// agent-started task that it does not know. Widening any of it needs a second capability string.
import {
  AGENT_TASK_PURPOSES,
  type AgentTaskParent,
  type AgentTaskPurpose,
  type AgentTasksSnapshot,
  isAgentTaskParent,
} from "../ipc-agent-tasks";
import { isDynamicRecord, isOneOf, isString } from "../runtime-values";
import {
  adminRoute,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const AGENT_THREAD_PURPOSE_CAPABILITY = "agent-thread-purpose-v1";
export const AGENT_THREAD_PURPOSE_ROUTES = {
  list: "/v1/agent-thread-purpose/list",
  promote: "/v1/agent-thread-purpose/promote",
} as const;

/** The most threads that one answer carries: the size of the `agent-tasks-v1` task list. */
export const AGENT_THREAD_PURPOSE_LIMIT = 50;

export interface AgentThreadPurposeEntry {
  taskId: string;
  purpose: AgentTaskPurpose;
  parent: AgentTaskParent | null;
}

export const AGENT_THREAD_PURPOSE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_THREAD_PURPOSE_ROUTES.list,
    adminRoute(
      fields({ agentId: identifier }),
      fields({
        agentId: identifier,
        threads: list(
          fields({
            taskId: identifier,
            purpose: oneOf(...AGENT_TASK_PURPOSES),
            parent: nullable(
              fields({
                parentAgentId: identifier,
                parentTaskId: nullable(identifier),
                parentThreadId: identifier,
                parentTitle: nullable(string(120)),
              }),
            ),
          }),
          AGENT_THREAD_PURPOSE_LIMIT,
        ),
      }),
    ),
  ],
  [AGENT_THREAD_PURPOSE_ROUTES.promote, adminRoute(fields({ agentId: identifier, taskId: identifier }), empty)],
]);

/**
 * `snapshot` with the purpose of each task, and its parent when the answer names one. A task with no
 * entry has no purpose. An internal entry with no parent is not shown anywhere else, so it stays a
 * visible chat.
 */
export function withAgentThreadPurposes(snapshot: AgentTasksSnapshot, value: unknown): AgentTasksSnapshot {
  if (!isDynamicRecord(value) || value.agentId !== snapshot.agentId || !Array.isArray(value.threads))
    throw new Error("Invalid agent thread purposes.");
  const threads: unknown[] = value.threads;
  const byTask = new Map(
    threads.flatMap((entry) => {
      if (!isDynamicRecord(entry) || !isString(entry.taskId) || !isOneOf(AGENT_TASK_PURPOSES, entry.purpose)) return [];
      const parent = isAgentTaskParent(entry.parent) ? entry.parent : null;
      return entry.purpose === "internal" && !parent
        ? []
        : [[entry.taskId, { purpose: entry.purpose, parent }] as const];
    }),
  );
  return {
    ...snapshot,
    tasks: snapshot.tasks.map((task) => {
      const known = byTask.get(task.id);
      return { ...task, purpose: known?.purpose ?? null, ...(known?.parent ? { parent: known.parent } : {}) };
    }),
  };
}
