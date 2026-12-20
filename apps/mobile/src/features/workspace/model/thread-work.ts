import type { AgentTask, AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import { guardedDecoder } from "@pokebots/contracts/ipc-decoding";
import {
  type AgentThreadRequests,
  isAgentThreadRequests,
  withAgentThreadRequests,
} from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import { isAgentWorkers } from "@pokebots/contracts/team-protocol/agent-workers-v1";
import type { QueryClient } from "@tanstack/react-query";
import { type QueryScope, queryKeys } from "./query-keys";

export const decodeThreadRequests = guardedDecoder(isAgentThreadRequests, "agent thread requests response");
export const decodeAgentWorkers = guardedDecoder(isAgentWorkers, "agent workers response");

export function threadWorking(task: AgentTask): boolean {
  return task.state === "running" || (task.state === "idle" && !!task.awaitedReplies?.length);
}

// The task list event omits pending replies. Coalesce progress events while a read is in flight.
const pending = new WeakMap<QueryClient, Map<string, (() => void) | null>>();
export function refreshThreadWork(
  client: QueryClient,
  scope: QueryScope,
  serverId: string,
  agentId: string,
  load: () => Promise<AgentThreadRequests>,
): void {
  const key = queryKeys.agentTasks(scope, serverId, agentId);
  const id = JSON.stringify(key);
  const reads = pending.get(client) ?? new Map<string, (() => void) | null>();
  pending.set(client, reads);
  if (reads.has(id)) {
    reads.set(id, () => refreshThreadWork(client, scope, serverId, agentId, load));
    return;
  }
  reads.set(id, null);
  void load()
    .then((result) => {
      if (result.agentId !== agentId) return;
      client.setQueryData<AgentTasksSnapshot>(key, (current) => current && withAgentThreadRequests(current, result));
    })
    .catch(() => undefined)
    .finally(() => {
      const next = reads.get(id);
      reads.delete(id);
      next?.();
    });
}
