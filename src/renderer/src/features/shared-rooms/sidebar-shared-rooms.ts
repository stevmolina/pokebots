import type { SidebarSharedRooms } from "@pokebots/ui/features/sidebar/sidebar-types";
import type { ChannelsController } from "../channels/channels-controller";

/** What the sidebar of either client shows of shared rooms. Nothing on a server without them. */
export function sidebarSharedRooms(channels: ChannelsController): SidebarSharedRooms | undefined {
  const rooms = channels.sharedRooms;
  if (!rooms.supported()) return undefined;
  return {
    invitations: rooms.state.invitations.map((invitation) => ({
      id: invitation.id,
      roomName: invitation.roomName,
      fromName: invitation.from.name,
    })),
    onOpenInvitation: (invitationId) => rooms.show({ kind: "invitation", invitationId }),
    onCreate: (agentId) => rooms.show({ kind: "create", agentIds: agentId ? [agentId] : [] }),
    onLeave: (channelId) => rooms.show({ kind: "leave", channelId }),
  };
}

/** My alias and ID for Settings > Account. Nothing without them. */
export function sharedRoomsIdentity(channels: ChannelsController) {
  const rooms = channels.sharedRooms;
  const me = rooms.supported() ? rooms.state.me : null;
  if (!me || !(me.handle || me.code)) return undefined;
  return {
    me,
    onSaveAlias: async (alias: string) => {
      await rooms.execute({ kind: "alias", alias });
    },
  };
}

/** What the Rooms page does with a room that this server can have as a chat. */
export function roomsPageChats(channels: ChannelsController) {
  const rooms = channels.sharedRooms;
  if (!rooms.supported()) return undefined;
  return {
    channelOf: (roomId: string) => rooms.state.open.find((entry) => entry.roomId === roomId)?.channelId,
    openChat: (channelId: string) => void channels.open(channelId),
    openWithBots: (roomId: string, name: string) => rooms.show({ kind: "open", roomId, name }),
  };
}
