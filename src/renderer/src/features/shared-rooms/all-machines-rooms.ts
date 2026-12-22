import type { ChannelSummary, ServerSummary } from "@pokebots/contracts/ipc";
import type { SharedRoomInvitation } from "@pokebots/contracts/shared-rooms";
import { SHARED_ROOMS_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import { scopedId } from "../servers/all-machines-sidebar";

/** A server whose owner can use shared rooms: this computer, or a joined server that this account owns. */
export function ownsSharedRooms(server: ServerSummary): boolean {
  if (server.kind === "local") return true;
  return server.role === "owner" && server.compatibility?.capabilities.includes(SHARED_ROOMS_CAPABILITY) === true;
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

export interface MergedInvitation extends SharedRoomInvitation {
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
      const id = own ? room.id : scopedId(source.serverId, room.id);
      channels.push(own ? room : { ...room, id });
      channelServers.set(id, { serverId: source.serverId, channelId: room.id });
    }
  }
  return { invitations: [...invitations.values()], channels, channelServers };
}
