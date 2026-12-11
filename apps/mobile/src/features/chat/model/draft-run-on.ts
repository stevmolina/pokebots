import { useSyncExternalStore } from "react";

/**
 * The machine that a new thread of an agent starts on, when the person picked one in the Run on sheet
 * before the first message. It lives in memory only: the first message of the new thread sends it with
 * the start, then it clears. A new thread without a pick runs on the home server.
 */
const picks = new Map<string, string>();
const listeners = new Set<() => void>();
const keyOf = (serverId: string, agentId: string) => `${serverId}\u0000${agentId}`;

export function draftRunOn(serverId: string, agentId: string): string | undefined {
  return picks.get(keyOf(serverId, agentId));
}

/** A runner id, or null to clear the pick (the home server). */
export function setDraftRunOn(serverId: string, agentId: string, runOn: string | null): void {
  if (runOn) picks.set(keyOf(serverId, agentId), runOn);
  else picks.delete(keyOf(serverId, agentId));
  for (const listener of listeners) listener();
}

export function useDraftRunOn(serverId: string, agentId: string): string | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => draftRunOn(serverId, agentId),
  );
}
