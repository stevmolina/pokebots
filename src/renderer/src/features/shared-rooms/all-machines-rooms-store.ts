import { CHANNEL_CHATS_CAPABILITY, type ServerSummary } from "@pokebots/contracts/ipc";
import { createEffect, createSignal, createStore, onCleanup, onSettled } from "solid-js";
import { serversPort } from "../servers/servers-port";
import { joinedRooms, type MachineRooms, sharedRoomsReachable } from "./all-machines-rooms";
import { watchRoomRefresh } from "./room-refresh";

/** The host watches invitations once a minute and sends changes. This also covers a missed event. */
const POLL_MS = 60_000;
/** A burst of messages needs one new list for the unread counts. */
const CHANNEL_DELAY_MS = 2_000;

interface RoomSource {
  sequence: number | undefined;
  live: boolean;
  stateRead?: symbol;
  channelRead?: symbol;
  timer?: number;
}

/**
 * The invitations and rooms of each of my servers, for the "All machines" view. The open server's
 * channels controller already supplies both lists when it supports channel chats.
 */
export function createMachineRooms(options: {
  servers: () => readonly ServerSummary[];
  enabled: () => boolean;
  accountId: () => string | null;
  activeServerId: () => string;
}) {
  const [entries, setEntries] = createStore<Record<string, MachineRooms>>({});
  const [answered, setAnswered] = createSignal<ReadonlySet<string>>(new Set<string>());
  const sources = new Map<string, RoomSource>();

  /** A slow invitation read must not hold up an unread count, or vice versa. */
  async function readChannels(serverId: string, source: RoomSource): Promise<void> {
    window.clearTimeout(source.timer);
    delete source.timer;
    const read = Symbol();
    source.channelRead = read;
    try {
      const channels = await serversPort().agent.listChannels(serverId);
      if (sources.get(serverId) !== source || source.channelRead !== read) return;
      setEntries((draft) => {
        draft[serverId] = { invitations: draft[serverId]?.invitations ?? [], rooms: joinedRooms(channels) };
      });
    } catch {
      // Keep the last list on this connection until the next event or poll.
    } finally {
      if (source.channelRead === read) delete source.channelRead;
    }
  }

  async function readInvitations(serverId: string, source: RoomSource): Promise<void> {
    const read = Symbol();
    source.stateRead = read;
    try {
      const state = await serversPort().sharedRooms.execute({ kind: "state" }, serverId);
      if (sources.get(serverId) !== source || source.stateRead !== read) return;
      setEntries((draft) => {
        draft[serverId] = { invitations: state.invitations ?? [], rooms: draft[serverId]?.rooms ?? [] };
      });
    } catch {
      // A failure is not an empty invitation list.
    } finally {
      if (source.stateRead === read) delete source.stateRead;
    }
  }

  function refreshServer(serverId: string, periodic = false): void {
    const source = sources.get(serverId);
    if (!source || source.live) return;
    // A slow answer can take longer than a poll interval. Only a change can supersede it.
    if (!periodic || !source.stateRead) void readInvitations(serverId, source);
    if (!periodic || !source.channelRead) void readChannels(serverId, source);
  }

  function refresh(periodic = false): void {
    for (const serverId of sources.keys()) refreshServer(serverId, periodic);
  }

  function forget(serverId: string): void {
    window.clearTimeout(sources.get(serverId)?.timer);
    sources.delete(serverId);
  }

  createEffect(
    () => {
      const active = options.activeServerId();
      const servers = options.enabled() ? options.servers().filter(sharedRoomsReachable) : [];
      return {
        account: options.accountId(),
        servers: servers.map((server) => ({
          id: server.id,
          sequence: server.connectionSequence,
          live:
            server.id === active &&
            (server.kind === "local" || server.compatibility?.capabilities.includes(CHANNEL_CHATS_CAPABILITY) === true),
        })),
      };
    },
    (next, previous) => {
      const accountChanged = previous && previous.account !== next.account;
      if (accountChanged) setAnswered(new Set<string>());
      const reachable = new Map(next.servers.map((server) => [server.id, server]));
      for (const [id, source] of sources) {
        const server = reachable.get(id);
        if (accountChanged || !server || source.sequence !== server.sequence) {
          forget(id);
          setEntries((draft) => {
            delete draft[id];
          });
        } else if (source.live !== server.live) {
          // Keep the last good rows until the new server scope finishes its first read.
          forget(id);
        }
      }
      for (const server of next.servers) {
        if (sources.has(server.id)) continue;
        sources.set(server.id, server);
        refreshServer(server.id);
      }
    },
  );
  onCleanup(() => {
    for (const id of sources.keys()) forget(id);
  });
  onSettled(() => {
    const stop = watchRoomRefresh(refresh, POLL_MS);
    const unsubscribe = serversPort().agent.onScopedEvent(({ serverId, event }) => {
      const source = sources.get(serverId);
      if (!source || source.live) return;
      if (event.type === "shared-rooms-changed") refreshServer(serverId);
      if (event.type !== "channels-changed" || source.timer !== undefined) return;
      // A new room sends shared-rooms-changed. Ignore traffic in unrelated channels.
      const entry = entries[serverId];
      if (entry && !entry.rooms.some((room) => room.id === event.channelId)) return;
      source.timer = window.setTimeout(() => void readChannels(serverId, source), CHANNEL_DELAY_MS);
    });
    return () => {
      stop();
      unsubscribe();
    };
  });

  /** Marks rooms read through their newest message. The active controller refreshes its own counts. */
  async function markRead(rooms: readonly { serverId: string; channelId: string }[]): Promise<void> {
    const port = serversPort().agent;
    await Promise.allSettled(
      rooms.map(async ({ serverId, channelId }) => {
        const source = sources.get(serverId);
        if (!source) return;
        const page = await port.readChannel({ channelId }, serverId);
        if (sources.get(serverId) !== source) return;
        await port.channelCommand(
          { type: "read", channelId, throughSequence: page.throughSequence, operationId: crypto.randomUUID() },
          serverId,
        );
      }),
    );
    for (const serverId of new Set(rooms.map((room) => room.serverId))) {
      const source = sources.get(serverId);
      if (source && !source.live) await readChannels(serverId, source);
    }
  }

  return {
    entry: (serverId: string): MachineRooms | undefined => entries[serverId],
    answered,
    /** The user accepted or declined this invitation here, so no server shows it again. */
    answer: (invitationId: string) => setAnswered((current) => new Set(current).add(invitationId)),
    refresh: () => refresh(),
    markRead,
  };
}
