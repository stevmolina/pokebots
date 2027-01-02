import type { ChannelSummary, ServerSummary } from "@pokebots/contracts/ipc";
import type { SharedRoomInvitation } from "@pokebots/contracts/shared-rooms";
import { SHARED_ROOM_MACHINES_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-room-machines-v1";
import { SHARED_ROOMS_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import { scopedId } from "../servers/all-machines-sidebar";
import type { RoomMachine } from "./room-machine-bots";

/** A server whose owner can use shared rooms: this computer, or a joined server that this account owns. */
export function ownsSharedRooms(server: ServerSummary): boolean {
  if (server.kind === "local") return true;
  return server.role === "owner" && server.compatibility?.capabilities.includes(SHARED_ROOMS_CAPABILITY) === true;
}

/**
 * The person's own machines, for the bots of a room: this computer and the servers that this account owns.
 * A server that someone else owns is never one of them. An owned server that cannot take part stays in the
 * list, so that its bots show with the reason.
 */
export function roomMachines(servers: readonly ServerSummary[]): RoomMachine[] {
  return servers
    .filter((server) => server.kind === "local" || server.role === "owner")
    .map((server) => ({
      id: server.id,
      name: server.name,
      state: server.kind === "local" ? "online" : server.state,
      merges:
        server.kind === "local" ||
        (ownsSharedRooms(server) &&
          server.compatibility?.capabilities.includes(SHARED_ROOM_MACHINES_CAPABILITY) === true),
    }));
}

/** Whether a server with shared rooms can answer now. */
export function sharedRoomsReachable(server: ServerSummary): boolean {
  return ownsSharedRooms(server) && (server.kind === "local" || server.state === "online");
}

/**
 * The server that a dialog starts with: the open one when it can take the action, else the first one that
 * is online. `among` limits the choice, for an invitation that only some servers have.
 */
export function defaultRoomServer(
  servers: readonly ServerSummary[],
  activeServerId: string,
  among?: readonly string[],
): string | undefined {
  const able = servers.filter((server) => ownsSharedRooms(server) && (!among || among.includes(server.id)));
  return (able.find((server) => server.id === activeServerId) ?? able.find(sharedRoomsReachable) ?? able[0])?.id;
}

/** What one server has of shared rooms. */
export interface MachineRooms {
  invitations: readonly SharedRoomInvitation[];
  /** The joined rooms, as channels of that server. */
  rooms: readonly ChannelSummary[];
}

interface MergedInvitation extends SharedRoomInvitation {
  /** The servers that have this invitation, in the order of the server menu. */
  serverIds: string[];
}

export interface MergedRooms {
  invitations: MergedInvitation[];
  /** The rooms as rows. A room of another server than the open one has an id that names its server. */
  channels: ChannelSummary[];
  /** The server and own id of each room row, by row id. */
  channelServers: Map<string, { serverId: string; channelId: string }>;
}

/** The rooms that a channel list holds, without those that the user left or deleted. */
export function joinedRooms(channels: readonly ChannelSummary[]): ChannelSummary[] {
  return channels.filter((channel) => channel.room !== undefined && !channel.archived);
}

/**
 * The invitations and rooms of all servers as one list. One person is signed in on several servers, so
 * one invitation shows once. `filter` keeps the rooms of one server; invitations stay, as they belong to
 * the person. `answered` hides invitations that this window accepted or declined: a server can report
 * them for a short time after.
 */
export function mergeMachineRooms(input: {
  sources: readonly ({ serverId: string } & MachineRooms)[];
  activeServerId: string;
  filter: string | null;
  answered?: ReadonlySet<string> | undefined;
}): MergedRooms {
  const invitations = new Map<string, MergedInvitation>();
  const channels: ChannelSummary[] = [];
  const channelServers = new Map<string, { serverId: string; channelId: string }>();
  /** A room with chats on two machines of the account is one room, and shows once. */
  const shown = new Set<string>();
  const activeFirst = [...input.sources].sort(
    (left, right) => Number(right.serverId === input.activeServerId) - Number(left.serverId === input.activeServerId),
  );
  const copies = new Set<ChannelSummary>();
  for (const source of activeFirst) {
    if (input.filter !== null && input.filter !== source.serverId) continue;
    for (const room of source.rooms) {
      const roomId = room.room?.roomId;
      if (roomId && shown.has(roomId)) copies.add(room);
      else if (roomId) shown.add(roomId);
    }
  }
  for (const source of input.sources) {
    for (const invitation of source.invitations) {
      if (input.answered?.has(invitation.id)) continue;
      const known = invitations.get(invitation.id);
      if (known) known.serverIds.push(source.serverId);
      else invitations.set(invitation.id, { ...invitation, serverIds: [source.serverId] });
    }
    if (input.filter !== null && input.filter !== source.serverId) continue;
    const own = source.serverId === input.activeServerId;
    for (const room of source.rooms) {
      if (copies.has(room)) continue;
      const id = own ? room.id : scopedId(source.serverId, room.id);
      channels.push(own ? room : { ...room, id });
      channelServers.set(id, { serverId: source.serverId, channelId: room.id });
    }
  }
  return { invitations: [...invitations.values()], channels, channelServers };
}
