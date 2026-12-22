import type { SharedRoomInvitation, SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useCallback, useMemo } from "react";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { useAppForeground } from "@/shared/lib/use-app-foreground";

/** The host caches its Rooms answer for 10 s, so a shorter interval would read the same answer. */
const STATE_INTERVAL_MS = 20_000;

const stateKey = (serverId: string) => ["shared-rooms", serverId, "state"] as const;

/** The servers that this person owns and whose host has shared rooms. The open server comes first. */
export function useSharedRoomServers() {
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const activeId = useMobileWorkspaceSelector((current) => current.activeServer.id);
  const canShare = useMobileWorkspaceSelector((current) => current.canShareRooms);
  return useMemo(
    () =>
      servers
        .filter((server) => server.role === "owner" && canShare(server.id))
        .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId)),
    [servers, canShare, activeId],
  );
}

export function useSharedRoomState(serverId: string | undefined) {
  const { channelStore } = useMobileWorkspaceActions();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  return useQuery({
    queryKey: stateKey(serverId ?? ""),
    queryFn: () => channelStore.sharedRooms(serverId ?? "", { kind: "state" }),
    enabled: Boolean(serverId),
    refetchInterval: focused && foreground ? STATE_INTERVAL_MS : false,
  });
}

/** Reads the state again after an answer to an invitation or a new alias. */
export function useRefreshSharedRooms() {
  const queries = useQueryClient();
  return useCallback((serverId: string) => queries.invalidateQueries({ queryKey: stateKey(serverId) }), [queries]);
}

export interface WaitingInvitation extends SharedRoomInvitation {
  /** The server that gets the room. The open server when more than one has the invitation. */
  serverId: string;
  serverIds: string[];
}

/** The invitations that wait, once each, from every server that can answer them. */
export function useSharedRoomInvitations(): WaitingInvitation[] {
  const servers = useSharedRoomServers();
  const { channelStore } = useMobileWorkspaceActions();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const answers = useQueries({
    queries: servers.map((server) => ({
      queryKey: stateKey(server.id),
      queryFn: (): Promise<SharedRoomsResult> => channelStore.sharedRooms(server.id, { kind: "state" }),
      refetchInterval: focused && foreground ? STATE_INTERVAL_MS : (false as const),
    })),
    combine: (results) => results.map((result) => result.data?.invitations ?? []),
  });
  return useMemo(() => {
    const byId = new Map<string, WaitingInvitation>();
    answers.forEach((invitations, index) => {
      const serverId = servers[index]?.id;
      if (!serverId) return;
      for (const invitation of invitations) {
        const known = byId.get(invitation.id);
        if (known) known.serverIds.push(serverId);
        else byId.set(invitation.id, { ...invitation, serverId, serverIds: [serverId] });
      }
    });
    return [...byId.values()];
  }, [answers, servers]);
}
