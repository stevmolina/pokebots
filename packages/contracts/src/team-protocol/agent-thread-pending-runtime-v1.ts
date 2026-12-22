import { type AgentTasksSnapshot, isAgentTaskRuntime } from "../ipc-agent-tasks";
import { isDynamicRecord } from "../runtime-values";
import { adminRoute, empty, fields, identifier, list, nullable, type OptionalRouteCodec } from "./admin-wire";
import {
  AGENT_THREAD_RUNTIME_CODECS,
  AGENT_THREAD_RUNTIME_LIMIT,
  AGENT_THREAD_RUNTIME_ROUTES,
  THREAD_RUNTIME_FIELDS,
} from "./agent-thread-runtime-v1";

export const AGENT_THREAD_PENDING_RUNTIME_CAPABILITY = "agent-thread-pending-runtime-v1";

export const AGENT_THREAD_PENDING_RUNTIME_ROUTES = {
  list: "/v1/agent-thread-pending-runtime/list",
  update: "/v1/agent-thread-pending-runtime/update",
} as const;

const listCodec = AGENT_THREAD_RUNTIME_CODECS.get(AGENT_THREAD_RUNTIME_ROUTES.list);
const updateCodec = AGENT_THREAD_RUNTIME_CODECS.get(AGENT_THREAD_RUNTIME_ROUTES.update);
if (!listCodec || !updateCodec) throw new Error("Missing thread runtime codecs.");

const decodeUpdate =
  (previous: OptionalRouteCodec): OptionalRouteCodec["request"] =>
  (input) => {
    if (!isDynamicRecord(input) || input.cancelPending !== true) return previous.request(input);
    if (Object.keys(input).some((key) => key !== "agentId" && key !== "taskId" && key !== "cancelPending"))
      throw new Error("Invalid pending thread runtime cancellation.");
    return { agentId: identifier(input.agentId), taskId: identifier(input.taskId), cancelPending: true };
  };

/** Null in an entry returns that thread to its agent. A thread with no entry has no waiting change. */
export const AGENT_THREAD_PENDING_RUNTIME_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_THREAD_PENDING_RUNTIME_ROUTES.list,
    {
      request: listCodec.request,
      response: adminRoute(
        empty,
        fields({
          agentId: identifier,
          threads: list(
            fields({ taskId: identifier, pendingRuntime: nullable(fields(THREAD_RUNTIME_FIELDS)) }),
            AGENT_THREAD_RUNTIME_LIMIT,
          ),
        }),
      ).response,
    },
  ],
  [AGENT_THREAD_PENDING_RUNTIME_ROUTES.update, { ...updateCodec, request: decodeUpdate(updateCodec) }],
]);

export function withPendingThreadRuntimes(snapshot: AgentTasksSnapshot, value: unknown): AgentTasksSnapshot {
  if (!isDynamicRecord(value) || value.agentId !== snapshot.agentId || !Array.isArray(value.threads))
    throw new Error("Invalid pending thread runtimes.");
  const threads: unknown[] = value.threads;
  const byTask = new Map(
    threads.flatMap((entry) =>
      isDynamicRecord(entry) &&
      typeof entry.taskId === "string" &&
      (entry.pendingRuntime === null || isAgentTaskRuntime(entry.pendingRuntime))
        ? [[entry.taskId, entry.pendingRuntime] as const]
        : [],
    ),
  );
  return {
    ...snapshot,
    tasks: snapshot.tasks.map((task) => {
      const pendingRuntime = byTask.get(task.id);
      return pendingRuntime === undefined ? task : { ...task, pendingRuntime };
    }),
  };
}
