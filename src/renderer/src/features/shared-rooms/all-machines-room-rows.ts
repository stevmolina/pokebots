import type { SidebarMachineAttention, SidebarSharedRooms } from "@pokebots/ui/features/sidebar/sidebar-types";
import { createEffect, createMemo } from "solid-js";
import { useLayout } from "../../layout";
import { useChannels } from "../channels/channels-context";
import { useAllMachines } from "../servers/all-machines-context";
import { useOpenMachineAgent } from "../servers/machine-agent-open";
import { useServerScope } from "../servers/server-scope";
import { useServers } from "../servers/servers-context";
import {
  defaultRoomServer,
  joinedRooms,
  type MachineRooms,
  mergeMachineRooms,
  ownsSharedRooms,
  sharedRoomsReachable,
} from "./all-machines-rooms";

/**
 * Shared rooms in the "All machines" view of the desktop sidebar. The open server gives its live rooms and
 * invitations; `AllMachines.rooms` gives the other servers. A room of another server opens after the switch
 * to it.
 */
export function createAllMachinesRoomRows(options: {
  agentServers: () => ReadonlyMap<string, { serverId: string; agentId: string }> | undefined;
}) {
  const allMachines = useAllMachines();
  const channels = useChannels();
  const layout = useLayout();
  const scope = useServerScope();
  const { servers, activeServerId } = useServers();
  const machineAgents = useOpenMachineAgent();
  const store = channels.sharedRooms;

  /** What a server has now: the live state of the open one, or else the last read. */
  function roomsOf(serverId: string): MachineRooms {
    const read = allMachines.rooms.entry(serverId);
    if (serverId !== activeServerId()) return read ?? { invitations: [], rooms: [] };
    return {
      invitations:
        store.supported() && store.state.connected !== undefined ? store.state.invitations : (read?.invitations ?? []),
      rooms: channels.state.listed ? joinedRooms(channels.state.channels) : (read?.rooms ?? []),
    };
  }

  const merged = createMemo(() =>
    mergeMachineRooms({
      sources: allMachines.active()
        ? servers()
            .filter(sharedRoomsReachable)
            .map((server) => ({ serverId: server.id, ...roomsOf(server.id) }))
        : [],
      activeServerId: activeServerId(),
      filter: allMachines.filter(),
      answered: allMachines.rooms.answered(),
    }),
  );
  /* The Routines view lists only agents. */
  const rows = () => (layout.sidebarView() === "routines" ? [] : merged().channels);

  function open(rowId: string, edit = false): void {
    const ref = merged().channelServers.get(rowId);
    if (ref && ref.serverId !== activeServerId()) {
      allMachines.setPendingRoom({ ...ref, edit });
      return;
    }
    const channelId = ref?.channelId ?? rowId;
    void (edit ? channels.editChannel(channelId) : channels.open(channelId));
  }

  // The switch to the server of a pending room, then the room on it once its channels are listed.
  let switching: object | undefined;
  createEffect(
    () => {
      const pending = allMachines.pendingRoom();
      return {
        pending,
        away: pending !== null && pending.serverId !== activeServerId(),
        landed: pending !== null && pending.serverId === activeServerId() && scope.loaded() && channels.state.listed,
      };
    },
    ({ pending, away, landed }) => {
      if (!pending) return;
      if (away) {
        // The new server builds this sidebar again, so only the sidebar that got the request switches.
        if (switching === pending) return;
        switching = pending;
        void machineAgents.switchTo(pending.serverId).then((switched) => {
          if (!switched && allMachines.pendingRoom() === pending) allMachines.setPendingRoom(null);
        });
        return;
      }
      if (!landed) return;
      allMachines.setPendingRoom(null);
      void channels.open(pending.channelId).then(() => {
        if (pending.edit) channels.edit();
        if (pending.failed)
          store.show({
            kind: "invite",
            channelId: pending.channelId,
            serverId: pending.serverId,
            failed: pending.failed,
          });
      });
    },
  );

  /** The part of a server's shared rooms that the sidebar shows. Absent while no server of mine has them. */
  function sharedRooms(): SidebarSharedRooms | undefined {
    if (!servers().some(ownsSharedRooms)) return undefined;
    const serverOfBot = (rowId: string) => options.agentServers()?.get(rowId);
    return {
      invitations: merged().invitations.map((invitation) => ({
        id: invitation.id,
        roomName: invitation.roomName,
        fromName: invitation.from.name,
      })),
      onOpenInvitation: (invitationId) => {
        const invitation = merged().invitations.find((entry) => entry.id === invitationId);
        if (!invitation) return;
        const { serverIds, ...rest } = invitation;
        const serverId = defaultRoomServer(servers(), activeServerId(), serverIds);
        store.show({
          kind: "invitation",
          invitationId,
          invitation: rest,
          serverIds,
          ...(serverId ? { serverId } : {}),
        });
      },
      canCreateWith: (rowId) => {
        const ref = serverOfBot(rowId);
        return servers().some((server) => server.id === ref?.serverId && sharedRoomsReachable(server));
      },
      onCreate: (rowId) => {
        const bot = rowId ? serverOfBot(rowId) : undefined;
        const serverId = bot?.serverId ?? defaultRoomServer(servers(), activeServerId());
        store.show({ kind: "create", agentIds: bot ? [bot.agentId] : [], ...(serverId ? { serverId } : {}) });
      },
      onLeave: (rowId) => {
        const ref = merged().channelServers.get(rowId);
        const room = rows().find((channel) => channel.id === rowId)?.room;
        if (!ref || ref.serverId === activeServerId())
          store.show({ kind: "leave", channelId: ref?.channelId ?? rowId });
        else
          store.show({
            kind: "leave",
            channelId: ref.channelId,
            serverId: ref.serverId,
            ...(room ? { room } : {}),
          });
      },
    };
  }

  const unreadRooms = () => rows().filter((channel) => channel.unreadCount > 0);

  return {
    channels: rows,
    channelServers: () => merged().channelServers,
    sharedRooms,
    open,
    hasUnread: () => unreadRooms().length > 0,
    /** The chips' dots, with the unread rooms of each server, also a server that the filter hides. */
    attention(base: Readonly<Record<string, SidebarMachineAttention>>) {
      const result = { ...base };
      for (const server of servers()) {
        if (!sharedRoomsReachable(server)) continue;
        if (roomsOf(server.id).rooms.some((room) => room.unreadCount > 0)) result[server.id] ??= "unread";
      }
      return result;
    },
    /** Reads the unread rooms in view. The open server's own Mark all read covers its rooms for "All". */
    async markAllRead(): Promise<void> {
      const all = allMachines.filter() === null;
      const targets = unreadRooms().flatMap((channel) => {
        const ref = merged().channelServers.get(channel.id);
        return ref && !(all && ref.serverId === activeServerId()) ? [ref] : [];
      });
      if (!targets.length) return;
      await allMachines.rooms.markRead(targets);
      if (targets.some((target) => target.serverId === activeServerId())) await channels.refresh();
    },
  };
}
