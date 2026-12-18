import { type ThreadSettlementSnapshot, threadSettlementKey } from "@pokebots/contracts/ipc";

export type ThreadStatus = "settled" | "reopened" | undefined;

/** Side threads use the task id, not the storage conversation id. */
export function threadStatusIndex(byServer: Readonly<Record<string, ThreadSettlementSnapshot>>) {
  const servers = new Map<string, Map<string, ThreadStatus>>();
  for (const [serverId, snapshot] of Object.entries(byServer)) {
    const threads = new Map<string, ThreadStatus>();
    for (const state of snapshot.threads) {
      const key = threadSettlementKey(state.agentId, state.threadId);
      if (state.settledAt !== undefined) threads.set(key, "settled");
      else if (state.reopenedAt !== undefined) threads.set(key, "reopened");
    }
    servers.set(serverId, threads);
  }
  return (serverId: string, agentId: string, threadId: string) =>
    servers.get(serverId)?.get(threadSettlementKey(agentId, threadId));
}

export function inDone(status: ThreadStatus, unread: boolean): boolean {
  return status === "reopened" || (status !== "settled" && unread);
}
