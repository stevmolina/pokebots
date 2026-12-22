import {
  applyThreadSettlementPatch,
  type ThreadSettlementPatch,
  type ThreadSettlementSnapshot,
  threadSettlementKey,
  type UpdateThreadSettlementInput,
} from "@pokebots/contracts/ipc";
import { createEffect, createMemo, createSignal } from "solid-js";
import { localThreadSettlementSeed, type ServerThreadSettlementSource } from "./sidebar-active-threads";

/** The states that each host gave last, by the key of its server. One store for the window. */
const [snapshots, setSnapshots] = createSignal<ReadonlyMap<string, ThreadSettlementSnapshot>>(new Map());

function serverKey(serverId: string | undefined): string {
  return serverId ?? "";
}

/** Whether `next` is not older than `held`: an answer that comes after a newer event does not undo it. */
function newer(next: ThreadSettlementSnapshot, held: ThreadSettlementSnapshot | undefined): boolean {
  if (!held || held.updatedAt === null) return true;
  return next.updatedAt !== null && next.updatedAt >= held.updatedAt;
}

/** Keeps the states that a host sent, from a read, an answer or a `thread-settlement-changed` event. */
export function receiveThreadSettlement(serverId: string | undefined, snapshot: ThreadSettlementSnapshot): void {
  setSnapshots((held) => {
    if (!newer(snapshot, held.get(serverKey(serverId)))) return held;
    const next = new Map(held);
    next.set(serverKey(serverId), snapshot);
    return next;
  });
}

/** Shows changes before the host answers. The host's answer replaces them. */
function applyOptimistic(serverId: string | undefined, patches: readonly ThreadSettlementPatch[]): void {
  setSnapshots((held) => {
    const current = held.get(serverKey(serverId)) ?? { threads: [], updatedAt: null };
    const states = new Map(current.threads.map((state) => [threadSettlementKey(state.agentId, state.threadId), state]));
    for (const patch of patches) {
      const id = threadSettlementKey(patch.agentId, patch.threadId);
      const next = applyThreadSettlementPatch(states.get(id), patch, Date.now(), null);
      if (next) states.set(id, next);
      else states.delete(id);
    }
    const next = new Map(held);
    next.set(serverKey(serverId), { threads: [...states.values()], updatedAt: current.updatedAt });
    return next;
  });
}

export interface ServerThreadSettlementOptions {
  /** Whether the host of this server keeps the preferences (`thread-settlement-v1`). */
  supported: (serverId: string | undefined) => boolean;
  /** The server that a row names, as `receiveThreadSettlement` keys it. Rows of the open server may name none. */
  server?: ((serverId: string | undefined) => string | undefined) | undefined;
  /** All machines also shows these hosts. Only the open host can seed preferences. */
  background?: () => readonly {
    id: string;
    connection: number | undefined;
    /** Keep the last snapshot while this host reconnects. */
    read: (() => Promise<ThreadSettlementSnapshot>) | undefined;
    update?: ((input: UpdateThreadSettlementInput) => Promise<ThreadSettlementSnapshot>) | undefined;
  }[];
  /** The servers whose states the sidebar shows now. */
  servers: () => readonly (string | undefined)[];
  /** Changes when the connection of a server starts again, so the states are read again. */
  connection: (serverId: string | undefined) => unknown;
  /** The local scope of a server, as the device kept its preferences before the host did. */
  scope: (serverId: string | undefined) => string;
  read: (serverId: string | undefined) => Promise<ThreadSettlementSnapshot>;
  update: (serverId: string | undefined, input: UpdateThreadSettlementInput) => Promise<ThreadSettlementSnapshot>;
  seed: (serverId: string | undefined, input: UpdateThreadSettlementInput) => Promise<ThreadSettlementSnapshot>;
}

/**
 * Reads the states of each shown server whose host keeps them, at start and after each reconnect, and
 * sends changes to the host. The first read on a host with no saved states sends the preferences that
 * this device kept before, so nothing that the user settled or pinned is lost.
 */
export function createServerThreadSettlement(options: ServerThreadSettlementOptions): ServerThreadSettlementSource {
  const resolve = (serverId: string | undefined) => (options.server ? options.server(serverId) : serverId);
  const background = createMemo(() => new Map(options.background?.().map((host) => [host.id, host])));
  const load = async (serverId: string | undefined) => {
    // On web the selected host can change before the reply arrives.
    const key = resolve(serverId);
    try {
      let snapshot = await options.read(serverId);
      if (key !== resolve(serverId)) return;
      if (snapshot.updatedAt === null) {
        const patches = localThreadSettlementSeed(options.scope(serverId));
        if (patches.length > 0) snapshot = await options.seed(serverId, { patches });
      }
      receiveThreadSettlement(key, snapshot);
    } catch {
      // The sidebar keeps the states it has. The next reconnect reads them again.
    }
  };
  // Keep these reads separate: on selection the host must run the first-read seed check,
  // even if the background connection was handed over without a reconnect.
  createEffect(background, (hosts, previous) => {
    for (const [id, host] of hosts) {
      const before = previous?.get(id);
      if (!host.read || (before?.read && before.connection === host.connection)) continue;
      const key = resolve(id);
      void host
        .read()
        .then((snapshot) => receiveThreadSettlement(key, snapshot))
        .catch(() => undefined);
    }
  });
  // The connection of each server at its last read.
  let read = new Map<string, unknown>();
  createEffect(
    () =>
      options
        .servers()
        .filter((serverId) => options.supported(serverId))
        .map((serverId) => [serverId, options.connection(serverId)] as const),
    (shown) => {
      const next = new Map<string, unknown>();
      for (const [serverId, connection] of shown) {
        next.set(serverKey(serverId), connection);
        if (!read.has(serverKey(serverId)) || read.get(serverKey(serverId)) !== connection) void load(serverId);
      }
      read = next;
    },
  );
  return {
    canUpdateBackground: (id) => Boolean(background().get(id)?.update),
    supported: (id) => {
      if (options.supported(id)) return true;
      const host = id === undefined ? undefined : background().get(id);
      return Boolean(host && (host.read || snapshots().has(serverKey(resolve(id)))));
    },
    snapshot: (serverId) => snapshots().get(serverKey(resolve(serverId))),
    update: (rowServerId, patches) => {
      const host = rowServerId === undefined ? undefined : background().get(rowServerId);
      if (host?.update && host.read) {
        const key = resolve(rowServerId);
        applyOptimistic(key, patches);
        void host
          .update({ patches })
          .catch(() => host.read?.())
          .then((snapshot) => {
            if (snapshot) receiveThreadSettlement(key, snapshot);
          })
          .catch(() => undefined);
        return;
      }
      if (!options.supported(rowServerId)) return;
      const serverId = resolve(rowServerId);
      applyOptimistic(serverId, patches);
      void options
        .update(serverId, { patches })
        .then((snapshot) => receiveThreadSettlement(serverId, snapshot))
        // The host did not take the change: show its states again.
        .catch(() => {
          if (resolve(rowServerId) === serverId && options.supported(rowServerId)) return load(rowServerId);
        });
    },
  };
}
