import {
  applyThreadSettlementPatch,
  THREAD_SETTLEMENT_MAIN_THREAD_ID,
  type ThreadSettlementPatch,
  type ThreadSettlementSnapshot,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import type { ChatSettledBy } from "@pokebots/team-client/chat-state";
import { useCallback, useMemo } from "react";
import { create } from "zustand";
import { snoozeKey } from "@/features/workspace/model/sidebar-layout";
import { threadSettledIndex } from "./thread-status";

interface ThreadSettlementStoreState {
  /** The states that each host gave last, by server id. Only servers with `thread-settlement-v1` have one. */
  byServer: Readonly<Record<string, ThreadSettlementSnapshot>>;
  /**
   * The servers whose host reads archived threads as settled (`thread-settlement-archived-v1`). Their
   * Settle and Unsettle change the settle state, and their settled threads show in the Settled section.
   */
  archivedSettled: Readonly<Record<string, true>>;
}

/**
 * Where the host puts each chat of the user (`thread-settlement-v1`): pinned, settled, reopened or
 * snoozed. A server whose host keeps them uses the host's states, so the phone shows what the desktop
 * and the web client show. A server without the capability keeps this phone's own snoozes.
 */
const useThreadSettlement = create<ThreadSettlementStoreState>(() => ({ byServer: {}, archivedSettled: {} }));

/**
 * This phone's settles of the agents' own chats, on servers whose host keeps no settle state, by
 * `<server id>:<agent id>:<thread id>`, with the time of the settle. In memory only, so no older app reads it.
 */
const useDeviceSettles = create<{ at: Readonly<Record<string, number>> }>(() => ({ at: {} }));

/** Keeps or removes a settle of this phone. `at` null removes it. */
export function setDeviceSettle(serverId: string, agentId: string, threadId: string, at: number | null): void {
  useDeviceSettles.setState((state) => {
    const key = `${serverId}:${agentId}:${threadId}`;
    const { [key]: _removed, ...rest } = state.at;
    return { at: at === null ? rest : { ...rest, [key]: at } };
  });
}

/**
 * Who settled a chat, for the shared rule. A host with `thread-settlement-v1` says it. On another host,
 * a settle of this phone counts while it is not older than the last change of the chat.
 */
export function useChatSettledBy(): (
  serverId: string,
  agentId: string,
  threadId: string,
  changedAt: number,
) => ChatSettledBy | undefined {
  const byServer = useThreadSettlement((state) => state.byServer);
  const device = useDeviceSettles((state) => state.at);
  const host = settledIndex(byServer);
  return useCallback(
    (serverId, agentId, threadId, changedAt) => {
      if (byServer[serverId]) return host(serverId, agentId, threadId);
      const at = device[`${serverId}:${agentId}:${threadId}`];
      return at !== undefined && at >= changedAt ? "user" : undefined;
    },
    [byServer, device, host],
  );
}

/** When the user brought a chat back from Settled, from the states of the hosts. */
export function useChatReopenedAt(): (serverId: string, agentId: string, threadId: string) => number | undefined {
  const byServer = useThreadSettlement((state) => state.byServer);
  return useMemo(() => {
    const times = new Map<string, number>();
    for (const [serverId, snapshot] of Object.entries(byServer)) {
      for (const { agentId, threadId, reopenedAt } of snapshot.threads) {
        if (reopenedAt !== undefined) times.set(`${serverId}:${threadSettlementKey(agentId, threadId)}`, reopenedAt);
      }
    }
    return (serverId, agentId, threadId) => times.get(`${serverId}:${threadSettlementKey(agentId, threadId)}`);
  }, [byServer]);
}

/** Keeps whether the host of a server reads archived threads as settled, from its capabilities at connect. */
export function setArchivedSettled(serverId: string, supported: boolean): void {
  useThreadSettlement.setState((state) => {
    if (Boolean(state.archivedSettled[serverId]) === supported) return state;
    const { [serverId]: _removed, ...rest } = state.archivedSettled;
    return { archivedSettled: supported ? { ...rest, [serverId]: true } : rest };
  });
}

/** Whether the host of a server reads archived threads as settled and keeps the settle state. */
export function useArchivedSettled(): (serverId: string) => boolean {
  const archivedSettled = useThreadSettlement((state) => state.archivedSettled);
  const byServer = useThreadSettlement((state) => state.byServer);
  return useCallback(
    (serverId: string) => archivedSettled[serverId] === true && byServer[serverId] !== undefined,
    [archivedSettled, byServer],
  );
}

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
    const { [serverId]: _archived, ...archivedSettled } = state.archivedSettled;
    return { byServer: rest, archivedSettled };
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
 * The hosts' snoozes of the side threads, as `<server id>:<agent id>:<thread id>` to the end, and whether
 * the host of a server keeps the snoozes. The own chats are in `useEffectiveSnoozes`.
 */
export function useThreadSnoozes(): {
  until: Readonly<Record<string, number>>;
  hostKeeps: (serverId: string) => boolean;
} {
  const byServer = useThreadSettlement((state) => state.byServer);
  return useMemo(() => {
    const until: Record<string, number> = {};
    for (const [serverId, snapshot] of Object.entries(byServer)) {
      for (const { agentId, threadId, snoozed } of snapshot.threads) {
        if (snoozed && threadId !== THREAD_SETTLEMENT_MAIN_THREAD_ID)
          until[`${serverId}:${agentId}:${threadId}`] = snoozed.until;
      }
    }
    return { until, hostKeeps: (serverId: string) => byServer[serverId] !== undefined };
  }, [byServer]);
}

// Every visible row uses this index. Build it once per immutable store snapshot.
const indexes = new WeakMap<ThreadSettlementStoreState["byServer"], ReturnType<typeof threadSettledIndex>>();

function settledIndex(byServer: ThreadSettlementStoreState["byServer"]) {
  const cached = indexes.get(byServer);
  if (cached) return cached;
  const index = threadSettledIndex(byServer);
  indexes.set(byServer, index);
  return index;
}

/**
 * Who settled a chat, by server, agent and thread. The host wakes a settled chat on new activity. Never
 * compare its clock to the phone's.
 */
export function useThreadSettled() {
  return settledIndex(useThreadSettlement((state) => state.byServer));
}

/** Who settled a chat now, for a callback that runs later. */
export function threadSettledNow(serverId: string, agentId: string, threadId: string) {
  return settledIndex(useThreadSettlement.getState().byServer)(serverId, agentId, threadId);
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
