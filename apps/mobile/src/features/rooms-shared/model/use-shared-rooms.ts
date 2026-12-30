import type { ChannelSummary } from "@pokebots/contracts/ipc";
import type { SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import {
  type MachineRoom,
  machineRooms,
  mergeInvitations,
  reachableRoomServers,
  type WaitingInvitation,
} from "./room-machines";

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

/** The invitations that wait, once each, from every server that can answer them. */
export function useSharedRoomInvitations(): WaitingInvitation[] {
  return useInvitationsOf(useSharedRoomServers());
}

function useInvitationsOf(servers: readonly { id: string }[]): WaitingInvitation[] {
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
  return useMemo(
    () =>
      mergeInvitations(servers.map((server, index) => ({ serverId: server.id, invitations: answers[index] ?? [] }))),
    [answers, servers],
  );
}

/**
 * The invitations and the shared rooms of All machines: from each server that this person owns, has
 * shared rooms and answers now. A change of one server's channel list reads only that list again.
 */
export function useAllMachineRooms(): { invitations: WaitingInvitation[]; rooms: MachineRoom[] } {
  const owned = useSharedRoomServers();
  const servers = useMemo(() => reachableRoomServers(owned), [owned]);
  const invitations = useInvitationsOf(servers);
  const hidden = useMobileWorkspaceSelector((current) => current.hiddenChannelIdsByServer);
  const { channelStore } = useMobileWorkspaceActions();
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = servers.map((server) => channelStore.subscribe(server.id, listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [channelStore, servers],
  );
  const kept = useRef<ChannelSummary[][]>([]);
  const lists = useSyncExternalStore(subscribe, () => {
    const next = servers.map((server) => channelStore.get(server.id).channels);
    const same = next.length === kept.current.length && next.every((list, index) => list === kept.current[index]);
    if (!same) kept.current = next;
    return kept.current;
  });
  const rooms = useMemo(
    () =>
      machineRooms(
        servers.map((server, index) => ({
          serverId: server.id,
          channels: lists[index] ?? [],
          hiddenIds: hidden[server.id] ?? [],
        })),
      ),
    [servers, lists, hidden],
  );
  return { invitations, rooms };
}

/** Read the linked profile only when the account menu opens, scoped to the signed-in account. */
export function useAccountRoomCode(): string | null {
  const { session } = useMobileSession();
  const { roomsRequest } = useMobileWorkspaceActions();
  const direct = useMobileWorkspaceSelector((workspace) => workspace.canUseDirectRooms);
  const profile = useQuery({
    queryKey: ["rooms-profile", session?.apiUrl, session?.user.id],
    enabled: Boolean(session && direct),
    retry: false,
    queryFn: () => roomsRequest({ kind: "profile" }, ""),
  });
  return session && direct && profile.data?.connected ? (profile.data.profileCode ?? null) : null;
}
