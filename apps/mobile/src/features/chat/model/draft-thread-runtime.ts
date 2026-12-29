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
const keyOf = (serverId: string, agentId: string) => `${serverId}\u0000${agentId}`;

export function draftThreadRuntime(serverId: string, agentId: string): AgentTaskRuntime | undefined {
  return picks.get(keyOf(serverId, agentId));
}

export function setDraftThreadRuntime(serverId: string, agentId: string, runtime: AgentTaskRuntime | null): void {
  if (runtime) picks.set(keyOf(serverId, agentId), runtime);
  else picks.delete(keyOf(serverId, agentId));
  // An account is signed in on the server, so a thread with its own account runs there.
  if (runtime?.providerAccountId && draftRunOn(serverId, agentId) !== HOME_MACHINE_ID)
    setDraftRunOn(serverId, agentId, HOME_MACHINE_ID);
  for (const listener of listeners) listener();
}

/** Picks the machine of a new thread. Only the server has its accounts, so another machine clears the account. */
export function chooseDraftRunOn(serverId: string, agentId: string, runOn: string): void {
  const picked = draftThreadRuntime(serverId, agentId);
  if (runOn !== HOME_MACHINE_ID && picked?.providerAccountId) {
    const { provider, model, reasoningEffort } = picked;
    setDraftThreadRuntime(serverId, agentId, { provider, model, reasoningEffort });
  }
  setDraftRunOn(serverId, agentId, runOn);
}

export function useDraftThreadRuntime(serverId: string, agentId: string): AgentTaskRuntime | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => draftThreadRuntime(serverId, agentId),
  );
}
