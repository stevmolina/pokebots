// Optional Pokebots capability. Only chat access to both agents grants a link.
// No prompt, plan text, requester or message id crosses this route.
import type { AgentTask, AgentTasksSnapshot } from "../ipc-agent-tasks";
import { isDynamicRecord } from "../runtime-values";
import { adminRoute, count, fields, identifier, list, type OptionalRouteCodec } from "./admin-wire";
export const AGENT_WORKERS_CAPABILITY = "agent-workers-v1";
export const AGENT_WORKERS_ROUTES = { list: "/v1/agent-workers/list" } as const;
const worker = fields({
  taskId: identifier,
  turnId: identifier,
  parentAgentId: identifier,
  parentThreadId: identifier,
  step: count,
  total: count,
});
export const AGENT_WORKERS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_WORKERS_ROUTES.list,
    adminRoute(
      (input) => {
        if (!isDynamicRecord(input) || Object.keys(input).length !== 1) throw new Error("Invalid worker list");
        return fields({ agentId: identifier })(input);
      },
      fields({ agentId: identifier, workers: list(worker, 50) }),
    ),
  ],
]);
interface Workers {
  agentId: string;
  workers: Array<NonNullable<AgentTask["worker"]> & { taskId: string; turnId: string }>;
}
export function isAgentWorkers(value: unknown): value is Workers {
  return (
    isDynamicRecord(value) &&
    typeof value.agentId === "string" &&
    Array.isArray(value.workers) &&
    value.workers.length <= 50 &&
    value.workers.every(
      (w) =>
        isDynamicRecord(w) &&
        typeof w.taskId === "string" &&
        typeof w.turnId === "string" &&
        typeof w.parentAgentId === "string" &&
        typeof w.parentThreadId === "string" &&
        typeof w.step === "number" &&
        typeof w.total === "number" &&
        Number.isSafeInteger(w.step) &&
        Number.isSafeInteger(w.total) &&
        w.step >= 0 &&
        w.step <= w.total &&
        w.total <= 10000,
    )
  );
}
export function withAgentWorkers(snapshot: AgentTasksSnapshot, result: Workers): AgentTasksSnapshot {
  return {
    ...snapshot,
    tasks: snapshot.tasks.map((task) => {
      const match =
        result.agentId === snapshot.agentId &&
        result.workers.find((w) => w.taskId === task.id && w.turnId === task.activeTurnId);
      return {
        ...task,
        worker: match
          ? {
              parentAgentId: match.parentAgentId,
              parentThreadId: match.parentThreadId,
              step: match.step,
              total: match.total,
            }
          : null,
      };
    }),
  };
}
