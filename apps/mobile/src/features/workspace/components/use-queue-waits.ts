import type { AgentQueueWait } from "@pokebots/contracts/ipc";
import { useQueries } from "@tanstack/react-query";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";

/** The messages that wait for their turn on each online server, by server id. */
export function useQueueWaits(): Record<string, AgentQueueWait[]> {
  const scope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const onlineKey = useMobileWorkspaceSelector((current) =>
    current.servers
      .filter((server) => server.state === "online")
      .map((server) => server.id)
      .join("\n"),
  );
  const ids = onlineKey ? onlineKey.split("\n") : [];
  return useQueries({
    queries: ids.map((serverId) => ({
      queryKey: queryKeys.queueWaits(scope, serverId),
      retry: false,
      queryFn: () => workspace().loadQueueWaits(serverId),
    })),
    combine: (results) =>
      Object.fromEntries(results.map((result, index) => [ids[index] ?? "", result.data?.waits ?? []])),
  });
}
