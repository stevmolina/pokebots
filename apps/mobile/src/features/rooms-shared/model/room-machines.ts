import type { ChannelSummary } from "@pokebots/contracts/ipc";
import type { SharedRoomInvitation } from "@pokebots/contracts/shared-rooms";
import { showsOffline } from "../../workspace/model/server-status";
import type { MobileServer } from "../../workspace/model/workspace-types";

export interface WaitingInvitation extends SharedRoomInvitation {
  /** The server that gets the room. The first of the list when more than one has the invitation. */
  serverId: string;
  serverIds: string[];
}

/** The servers that can answer now: a server that does not answer is left out. */
export function reachableRoomServers<Server extends Pick<MobileServer, "state" | "resuming" | "hostOffline">>(
  servers: readonly Server[],
): Server[] {
  return servers.filter((server) => !showsOffline(server));
}

/** Each invitation once, with every server that can answer it, in the order of the servers. */
export function mergeInvitations(
  answers: readonly { serverId: string; invitations: readonly SharedRoomInvitation[] }[],
): WaitingInvitation[] {
  const byId = new Map<string, WaitingInvitation>();
  for (const { serverId, invitations } of answers) {
    for (const invitation of invitations) {
      const known = byId.get(invitation.id);
      if (known) known.serverIds.push(serverId);
      else byId.set(invitation.id, { ...invitation, serverId, serverIds: [serverId] });
    }
  }
  return [...byId.values()];
}

/** What the list reads of a channel. */
type ListedChannel = Pick<ChannelSummary, "id" | "createdAt" | "archived"> & {
  lastMessage: { at: string } | null;
  room?: object | null;
};

export interface MachineRoom<Channel extends ListedChannel = ChannelSummary> {
  serverId: string;
  channel: Channel;
}

const lastActivity = (channel: ListedChannel) => Date.parse(channel.lastMessage?.at ?? channel.createdAt) || 0;

/** The shared rooms of every server, newest activity first. Private channels stay with their server. */
export function machineRooms<Channel extends ListedChannel>(
  machines: readonly { serverId: string; channels: readonly Channel[]; hiddenIds: readonly string[] }[],
): MachineRoom<Channel>[] {
  return machines
    .flatMap(({ serverId, channels, hiddenIds }) =>
      channels
        .filter((channel) => channel.room && !channel.archived && !hiddenIds.includes(channel.id))
        .map((channel) => ({ serverId, channel })),
    )
    .sort((a, b) => lastActivity(b.channel) - lastActivity(a.channel));
}
