import type { SharedRoomView } from "@pokebots/contracts/shared-rooms";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useCallback } from "react";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { useAppForeground } from "@/shared/lib/use-app-foreground";

/**
 * The pending invitations and the live links, for the owner of the room. The read also updates the
 * people of the room on the channel record.
 */
export function useRoomPeople(serverId: string, channelId: string, room: SharedRoomView) {
  const { channelStore } = useMobileWorkspaceActions();
  const queries = useQueryClient();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const queryKey = ["shared-rooms", serverId, "people", channelId] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => channelStore.sharedRooms(serverId, { kind: "people", channelId }),
    enabled: room.role === "owner" && room.features.includes("members") && room.connection === "ok",
    refetchInterval: focused && foreground ? 20_000 : false,
  });
  const refresh = useCallback(
    () => queries.invalidateQueries({ queryKey: ["shared-rooms", serverId, "people", channelId] }),
    [queries, serverId, channelId],
  );
  return { pending: query.data?.pending ?? [], links: query.data?.links ?? 0, loading: query.isLoading, refresh };
}
