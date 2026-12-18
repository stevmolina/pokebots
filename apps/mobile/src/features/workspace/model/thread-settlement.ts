import {
  applyThreadSettlementPatch,
  THREAD_SETTLEMENT_MAIN_THREAD_ID,
  type ThreadSettlementPatch,
  type ThreadSettlementSnapshot,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import { useMemo } from "react";
import { create } from "zustand";
import { snoozeKey } from "@/features/workspace/model/sidebar-layout";

interface ThreadSettlementStoreState {
  /** The states that each host gave last, by server id. Only servers with `thread-settlement-v1` have one. */
  byServer: Readonly<Record<string, ThreadSettlementSnapshot>>;
}

/**
 * Where the host puts each chat of the user (`thread-settlement-v1`): pinned, settled, reopened or
 * snoozed. A server whose host keeps them uses the host's states, so the phone shows what the desktop
 * and the web client show. A server without the capability keeps this phone's own snoozes.
 */
const useThreadSettlement = create<ThreadSettlementStoreState>(() => ({ byServer: {} }));

/** Whether `next` is not older than `held`: an answer after a newer event does not undo the event. */
function newer(next: ThreadSettlementSnapshot, held: ThreadSettlementSnapshot | undefined): boolean {
  if (!held || held.updatedAt === null) return true;
  return next.updatedAt !== null && next.updatedAt >= held.updatedAt;
}

/** Keeps the states that a host sent: a read at connect, an answer, or a `thread-settlement-changed` event. */
export function receiveThreadSettlement(serverId: string, snapshot: ThreadSettlementSnapshot): void {
  useThreadSettlement.setState((state) =>
    newer(snapshot, state.byServer[serverId]) ? { byServer: { ...state.byServer, [serverId]: snapshot } } : state,
  );
}

/** A server whose host no longer keeps the states, or that the user removed, shows this phone's own again. */
export function forgetThreadSettlement(serverId: string): void {
  useThreadSettlement.setState((state) => {
    if (!state.byServer[serverId]) return state;
    const { [serverId]: _removed, ...rest } = state.byServer;
    return { byServer: rest };
  });
}

type Sender = (serverId: string, patches: ThreadSettlementPatch[]) => Promise<ThreadSettlementSnapshot>;
let sender: Sender | null = null;

/** The workspace sends the changes to the host of each server. */
export function setThreadSettlementSender(next: Sender | null): void {
  sender = next;
}

/**
 * Shows the changes at once and sends them to the host. Returns false for a server whose host does not
 * keep the states, so the caller keeps its own behavior. A refused change reads the host's states again.
 */
export function sendThreadSettlement(serverId: string, patches: ThreadSettlementPatch[]): boolean {
  const held = useThreadSettlement.getState().byServer[serverId];
  if (!held || !sender || patches.length === 0) return false;
  const states = new Map(held.threads.map((state) => [threadSettlementKey(state.agentId, state.threadId), state]));
  for (const patch of patches) {
    const id = threadSettlementKey(patch.agentId, patch.threadId);
    const next = applyThreadSettlementPatch(states.get(id), patch, Date.now(), null);
    if (next) states.set(id, next);
    else states.delete(id);
  }
  useThreadSettlement.setState((state) => ({
    byServer: { ...state.byServer, [serverId]: { threads: [...states.values()], updatedAt: held.updatedAt } },
  }));
  void sender(serverId, patches)
    .then((snapshot) => receiveThreadSettlement(serverId, snapshot))
    .catch(() => {
      // Show the host's states again: the next read or event replaces the change that did not land.
      useThreadSettlement.setState((state) => ({ byServer: { ...state.byServer, [serverId]: held } }));
    });
  return true;
}

/**
 * The snoozes the lists show, as `<server id>:<agent id>` to the end: the host's snooze of each agent's
 * main chat on a server that keeps them, and this phone's own snoozes on every other server.
 */
function effectiveSnoozes(
  local: Readonly<Record<string, number>>,
  byServer: Readonly<Record<string, ThreadSettlementSnapshot>>,
): Readonly<Record<string, number>> {
  const servers = Object.keys(byServer);
  if (servers.length === 0) return local;
  const kept = Object.fromEntries(
    Object.entries(local).filter(([key]) => !servers.some((serverId) => key.startsWith(`${serverId}:`))),
  );
  for (const [serverId, snapshot] of Object.entries(byServer)) {
    for (const state of snapshot.threads) {
      if (state.threadId === THREAD_SETTLEMENT_MAIN_THREAD_ID && state.snoozed)
        kept[snoozeKey(serverId, state.agentId)] = state.snoozed.until;
    }
  }
  return kept;
}

/** The snoozes of the lists, with the host's snoozes on the servers that keep them. */
export function useEffectiveSnoozes(local: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
  const byServer = useThreadSettlement((state) => state.byServer);
  return useMemo(() => effectiveSnoozes(local, byServer), [local, byServer]);
}

/**
 * The agents, as `<server id>:<agent id>`, whose main chat the host settled for the user. Such an agent
 * leaves "Done" for its main chat, also when it was settled on another device without a read.
 */
export function useSettledMainChats(): ReadonlySet<string> {
  const byServer = useThreadSettlement((state) => state.byServer);
  return useMemo(
    () =>
      new Set(
        Object.entries(byServer).flatMap(([serverId, snapshot]) =>
          snapshot.threads.flatMap((state) =>
            state.threadId === THREAD_SETTLEMENT_MAIN_THREAD_ID && state.settledAt !== undefined
              ? [snoozeKey(serverId, state.agentId)]
              : [],
          ),
        ),
      ),
    [byServer],
  );
}

/** The changes that this phone's snoozes of a server become, the first time its host keeps the states. */
export function localSnoozeSeed(serverId: string, local: Readonly<Record<string, number>>): ThreadSettlementPatch[] {
  const now = Date.now();
  return Object.entries(local).flatMap(([key, until]) => {
    if (!key.startsWith(`${serverId}:`) || until <= now) return [];
    const agentId = key.slice(serverId.length + 1);
    return agentId ? [{ agentId, threadId: THREAD_SETTLEMENT_MAIN_THREAD_ID, snoozed: { at: now, until } }] : [];
  });
}
