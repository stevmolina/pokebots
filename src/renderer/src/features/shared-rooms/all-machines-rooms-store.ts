import type { ServerSummary } from "@pokebots/contracts/ipc";
import { createEffect, createSignal, createStore, onSettled, untrack } from "solid-js";
import { serversPort } from "../servers/servers-port";
import { joinedRooms, type MachineRooms, sharedRoomsReachable } from "./all-machines-rooms";

/** How often a visible window reads the servers again, as the open server's rooms do. */
const POLL_MS = 20_000;

/**
 * The invitations and rooms of each of my servers, for the "All machines" view. It lives above the server
 * scope, so a switch keeps them. It reads nothing while the view is off, and skips a server that is offline
 * or has no shared rooms. A server that fails keeps what it gave before.
 */
export function createMachineRooms(options: {
  servers: () => readonly ServerSummary[];
  enabled: () => boolean;
  accountId: () => string | null;
  activeServerId: () => string;
}) {
  const [entries, setEntries] = createStore<Record<string, MachineRooms>>({});
  const [answered, setAnswered] = createSignal<ReadonlySet<string>>(new Set<string>());
  /** The newest read of each server. An older answer is dropped. */
  const reads = new Map<string, symbol>();

  const reachableIds = () =>
    options
      .servers()
      .filter(sharedRoomsReachable)
      .map((server) => server.id);

  async function refreshServer(serverId: string): Promise<void> {
    if (!untrack(options.enabled) || !untrack(reachableIds).includes(serverId)) return;
    const read = Symbol();
    reads.set(serverId, read);
    const port = serversPort();
    const [state, channels] = await Promise.allSettled([
      port.sharedRooms.execute({ kind: "state" }, serverId),
      port.agent.listChannels(serverId),
    ]);
    if (reads.get(serverId) !== read) return;
    setEntries((draft) => {
      const previous = draft[serverId];
      draft[serverId] = {
        invitations: state.status === "fulfilled" ? (state.value.invitations ?? []) : (previous?.invitations ?? []),
        rooms: channels.status === "fulfilled" ? joinedRooms(channels.value) : (previous?.rooms ?? []),
      };
    });
  }

  function refresh(): void {
    for (const serverId of untrack(reachableIds)) void refreshServer(serverId);
  }

  let account = untrack(options.accountId);
  createEffect(
    () => ({
      account: options.accountId(),
      ids: options.enabled() ? reachableIds().join("\n") : "",
    }),
    (next, previous) => {
      if (next.account !== account) {
        account = next.account;
        reads.clear();
        setAnswered(new Set<string>());
        setEntries((draft) => {
          for (const serverId of Object.keys(draft)) delete draft[serverId];
        });
        refresh();
        return;
      }
      const before = new Set(previous?.ids.split("\n"));
      for (const serverId of next.ids.split("\n")) {
        if (serverId && !before.has(serverId)) void refreshServer(serverId);
      }
    },
  );
  // The server that the user left was read live by its own scope. Read it here from now on.
  createEffect(options.activeServerId, (serverId, previous) => {
    if (previous && previous !== serverId) void refreshServer(previous);
  });
  onSettled(() => {
    const visible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(visible, POLL_MS);
    document.addEventListener("visibilitychange", visible);
    const unsubscribe = serversPort().agent.onScopedEvent(({ serverId, event }) => {
      if (event.type === "shared-rooms-changed") void refreshServer(serverId);
    });
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      unsubscribe();
    };
  });

  /** Marks these rooms read through their newest message, then reads their servers again. */
  async function markRead(rooms: readonly { serverId: string; channelId: string }[]): Promise<void> {
    const port = serversPort().agent;
    await Promise.allSettled(
      rooms.map(async ({ serverId, channelId }) => {
        const page = await port.readChannel({ channelId }, serverId);
        await port.channelCommand(
          { type: "read", channelId, throughSequence: page.throughSequence, operationId: crypto.randomUUID() },
          serverId,
        );
      }),
    );
    for (const serverId of new Set(rooms.map((room) => room.serverId))) await refreshServer(serverId);
  }

  return {
    entry: (serverId: string): MachineRooms | undefined => entries[serverId],
    answered,
    /** The user accepted or declined this invitation here, so no server shows it again. */
    answer: (invitationId: string) => setAnswered((current) => new Set(current).add(invitationId)),
    refresh,
    markRead,
  };
}
