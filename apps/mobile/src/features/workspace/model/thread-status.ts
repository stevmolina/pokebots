import { type ThreadSettlementSnapshot, threadSettlementKey } from "@pokebots/contracts/ipc";
import { type ChatSettledBy, chatSettledBy } from "@pokebots/team-client/chat-state";

/** Who settled each chat, from the states of the hosts. Side threads use the task id, not the storage conversation id. */
export function threadSettledIndex(byServer: Readonly<Record<string, ThreadSettlementSnapshot>>) {
  const servers = new Map<string, Map<string, ChatSettledBy>>();
  for (const [serverId, snapshot] of Object.entries(byServer)) {
    const threads = new Map<string, ChatSettledBy>();
    for (const state of snapshot.threads) {
      const settledBy = chatSettledBy(state);
      if (settledBy) threads.set(threadSettlementKey(state.agentId, state.threadId), settledBy);
    }
    servers.set(serverId, threads);
  }
  return (serverId: string, agentId: string, threadId: string) =>
    servers.get(serverId)?.get(threadSettlementKey(agentId, threadId));
}
