import type { AgentTaskRuntime } from "@pokebots/contracts/ipc";
import { useSyncExternalStore } from "react";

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
  for (const listener of listeners) listener();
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
