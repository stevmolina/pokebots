import { type AgentTaskRuntime, AUTO_MACHINE_ID, HOME_MACHINE_ID } from "@pokebots/contracts/ipc";
import { useSyncExternalStore } from "react";
import { runOnOf } from "../../agents/model/run-on";

/**
 * The machine that a new thread of an agent starts on, when the person picked one in the Run on sheet
 * before the first message. It lives in memory only and clears after the start succeeds. An explicit
 * home pick is different from no pick, because a new host defaults to Auto.
 */
const picks = new Map<string, string>();
const listeners = new Set<() => void>();
const keyOf = (serverId: string, agentId: string, localId?: string) =>
  `${serverId}\u0000${agentId}\u0000${localId ?? ""}`;

export function draftRunOn(serverId: string, agentId: string, localId?: string): string | undefined {
  return picks.get(keyOf(serverId, agentId, localId));
}

/** The draft's effective choice. A saved Auto pick needs the host capability after reconnect too. */
export function draftMachineId(pick: string | undefined, supportsAuto: boolean): string {
  if (pick && pick !== AUTO_MACHINE_ID) return pick;
  return supportsAuto ? AUTO_MACHINE_ID : HOME_MACHINE_ID;
}

/** The placement for the first message or a live-voice reservation. Server accounts run on Home. */
export function draftStartRunOn(
  pick: string | undefined,
  runtime: AgentTaskRuntime | undefined,
  placement: { supported: boolean; auto: boolean },
): string | null {
  if (!placement.supported || runtime?.providerAccountId) return null;
  return runOnOf(draftMachineId(pick, placement.auto));
}

/** A machine id, Auto, or null to clear the choice. */
export function setDraftRunOn(serverId: string, agentId: string, runOn: string | null, localId?: string): void {
  if (runOn) picks.set(keyOf(serverId, agentId, localId), runOn);
  else picks.delete(keyOf(serverId, agentId, localId));
  for (const listener of listeners) listener();
}

export function useDraftRunOn(serverId: string, agentId: string, localId?: string): string | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => draftRunOn(serverId, agentId, localId),
  );
}

export function clearDraftMachines(servers?: ReadonlySet<string>): void {
  for (const key of picks.keys()) if (!servers || servers.has(key.split("\u0000")[0] ?? "")) picks.delete(key);
}
