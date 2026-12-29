import { type AgentTaskRuntime, HOME_MACHINE_ID } from "@pokebots/contracts/ipc";
import { useSyncExternalStore } from "react";
import { draftRunOn, setDraftRunOn } from "@/features/chat/model/draft-run-on";

/**
 * The model that a new thread of an agent starts on, when the person picked one in the model sheet
 * before the first message. It lives in memory only: the first message of the new thread sends it with
 * the start, then it clears. A new thread without a pick follows its agent.
 */
const picks = new Map<string, AgentTaskRuntime>();
const listeners = new Set<() => void>();
const keyOf = (serverId: string, agentId: string, localId?: string) =>
  `${serverId}\u0000${agentId}\u0000${localId ?? ""}`;

export function draftThreadRuntime(serverId: string, agentId: string, localId?: string): AgentTaskRuntime | undefined {
  return picks.get(keyOf(serverId, agentId, localId));
}

export function setDraftThreadRuntime(
  serverId: string,
  agentId: string,
  runtime: AgentTaskRuntime | null,
  localId?: string,
): void {
  if (runtime) picks.set(keyOf(serverId, agentId, localId), runtime);
  else picks.delete(keyOf(serverId, agentId, localId));
  // An account is signed in on the server, so a thread with its own account runs there.
  if (runtime?.providerAccountId && draftRunOn(serverId, agentId, localId) !== HOME_MACHINE_ID)
    setDraftRunOn(serverId, agentId, HOME_MACHINE_ID, localId);
  for (const listener of listeners) listener();
}

/** Picks the machine of a new thread. Only the server has its accounts, so another machine clears the account. */
export function chooseDraftRunOn(serverId: string, agentId: string, runOn: string, localId?: string): void {
  const picked = draftThreadRuntime(serverId, agentId, localId);
  if (runOn !== HOME_MACHINE_ID && picked?.providerAccountId) {
    const { provider, model, reasoningEffort } = picked;
    setDraftThreadRuntime(serverId, agentId, { provider, model, reasoningEffort }, localId);
  }
  setDraftRunOn(serverId, agentId, runOn, localId);
}

export function useDraftThreadRuntime(
  serverId: string,
  agentId: string,
  localId?: string,
): AgentTaskRuntime | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => draftThreadRuntime(serverId, agentId, localId),
  );
}

export function clearDraftModels(servers?: ReadonlySet<string>): void {
  for (const key of picks.keys()) if (!servers || servers.has(key.split("\u0000")[0] ?? "")) picks.delete(key);
}
