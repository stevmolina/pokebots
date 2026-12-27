import {
  applyThreadSettlementPatch,
  type ThreadSettlementPatch,
  type ThreadSettlementSnapshot,
  threadSettlementKey,
  type UpdateThreadSettlementInput,
} from "@pokebots/contracts/ipc";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { transientReadError } from "../servers/machines-store";
import { localThreadSettlementSeed, type ServerThreadSettlementSource } from "./sidebar-active-threads";
import { heldSettlementPatches, holdSettlementPatches, releaseSettlementPatches } from "./thread-settlement-outbox";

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

/** The states with changes that the host did not answer yet. */
function withPatches(
  snapshot: ThreadSettlementSnapshot,
  patches: readonly ThreadSettlementPatch[],
): ThreadSettlementSnapshot {
  if (patches.length === 0) return snapshot;
  const states = new Map(snapshot.threads.map((state) => [threadSettlementKey(state.agentId, state.threadId), state]));
  for (const patch of patches) {
    const id = threadSettlementKey(patch.agentId, patch.threadId);
    const next = applyThreadSettlementPatch(states.get(id), patch, Date.now(), null);
    if (next) states.set(id, next);
    else states.delete(id);
  }
  return { threads: [...states.values()], updatedAt: snapshot.updatedAt };
}

/**
 * Keeps the states that a host sent, from a read, an answer or a `thread-settlement-changed` event. The
 * changes that still wait for this host stay on top.
 */
export function receiveThreadSettlement(serverId: string | undefined, snapshot: ThreadSettlementSnapshot): void {
  const key = serverKey(serverId);
  setSnapshots((held) => {
    if (!newer(snapshot, held.get(key))) return held;
    return new Map(held).set(key, withPatches(snapshot, heldSettlementPatches(key)));
  });
}

/** Shows changes before the host answers. The host's answer replaces them. */
function applyOptimistic(key: string, patches: readonly ThreadSettlementPatch[]): void {
  setSnapshots((held) =>
    new Map(held).set(key, withPatches(held.get(key) ?? { threads: [], updatedAt: null }, patches)),
  );
}

/** One host, for the time of one request. */
interface SettlementHost {
  read: () => Promise<ThreadSettlementSnapshot>;
  update: (input: UpdateThreadSettlementInput) => Promise<ThreadSettlementSnapshot>;
}

/**
 * Sends the changes that wait for a host. A host that refuses them shows its own states again. A host that
 * is slow or away refused nothing: this throws, and the changes stay here.
 */
async function sendHeld(key: string, host: SettlementHost): Promise<void> {
  const patches = heldSettlementPatches(key);
  if (patches.length === 0) return;
  const snapshot = await host.update({ patches }).catch((error) => {
    if (transientReadError(error)) throw error;
    return host.read();
  });
  releaseSettlementPatches(key, patches);
  receiveThreadSettlement(key, snapshot);
}

/** A busy host can miss a change and stay connected, so no new connection sends the change again. */
const RESEND_DELAY_MS = 10_000;

export interface ServerThreadSettlementOptions {
  /** Whether the host of this server keeps the preferences (`thread-settlement-v1`). */
  supported: (serverId: string | undefined) => boolean;
  /**
   * The host did not say yet what it can do, such as after a reconnect. A change goes to this device and
   * waits for the host too, because the host can turn out to keep the preferences.
   */
  unanswered: (serverId: string | undefined) => boolean;
  /** The server that a row names, as `receiveThreadSettlement` keys it. Rows of the open server may name none. */
  server?: ((serverId: string | undefined) => string | undefined) | undefined;
  /** All machines also shows these hosts. Only the open host can seed preferences. */
  background?: () => readonly {
    id: string;
    connection: number | undefined;
    /** Undefined while this host cannot answer: its last snapshot stays, and changes wait for it. */
    host: SettlementHost | undefined;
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
  const openHost = (serverId: string | undefined): SettlementHost => ({
    read: () => options.read(serverId),
    update: (input) => options.update(serverId, input),
  });
  const hostFor = (serverId: string | undefined): SettlementHost | undefined => {
    const entry = serverId === undefined ? undefined : background().get(serverId);
    if (entry) return entry.host;
    return options.supported(serverId) ? openHost(serverId) : undefined;
  };
  const resends = new Map<string, ReturnType<typeof setTimeout>>();
  onCleanup(() => {
    for (const timer of resends.values()) clearTimeout(timer);
  });
  /** Sends what waits for a host that answers now. A host that is away gets it at its next connection. */
  const send = async (serverId: string | undefined): Promise<void> => {
    const host = hostFor(serverId);
    if (!host) return;
    const key = serverKey(resolve(serverId));
    clearTimeout(resends.get(key));
    resends.delete(key);
    await sendHeld(key, host).catch(() => {
      clearTimeout(resends.get(key));
      resends.set(
        key,
        setTimeout(() => {
          // On web the row can name no server, and another host can be open by now.
          if (serverKey(resolve(serverId)) === key) void send(serverId);
        }, RESEND_DELAY_MS),
      );
    });
  };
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
      await send(serverId);
    } catch {
      // The sidebar keeps the states it has and the changes that wait. The next reconnect tries again.
    }
  };
  // Keep these reads separate: on selection the host must run the first-read seed check,
  // even if the background connection was handed over without a reconnect.
  createEffect(background, (hosts, previous) => {
    for (const [id, { connection, host }] of hosts) {
      const before = previous?.get(id);
      if (!host || (before?.host && before.connection === connection)) continue;
      const key = resolve(id);
      void host
        .read()
        .then((snapshot) => {
          receiveThreadSettlement(key, snapshot);
          return send(id);
        })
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
    supported: (id) => {
      if (options.supported(id)) return true;
      const entry = id === undefined ? undefined : background().get(id);
      // The last states of a host stay while it reconnects.
      return Boolean(entry?.host) || (options.unanswered(id) && snapshots().has(serverKey(resolve(id))));
    },
    snapshot: (serverId) => snapshots().get(serverKey(resolve(serverId))),
    update: (serverId, patches) => {
      const key = serverKey(resolve(serverId));
      holdSettlementPatches(key, patches);
      applyOptimistic(key, patches);
      void send(serverId);
    },
    holdUnanswered: (serverId, patches) => {
      if (options.unanswered(serverId)) holdSettlementPatches(serverKey(resolve(serverId)), patches);
    },
  };
}
