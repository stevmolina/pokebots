import type { AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useDoneThreadAgentIds } from "@/features/chat/components/use-agent-thread-reads";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { threadWorking } from "../../workspace/model/thread-work";

function isOnline(servers: readonly { id: string; state: string }[], serverId: string) {
  return servers.some((server) => server.id === serverId && server.state === "online");
}

/**
 * Loads what the home list shows of the side threads of the agents on `serverId`, as the agents' own
 * marks: the read marks of each agent's open threads, so an agent with an unread thread shows as
 * unread, and, when the server comes back, the list of each agent with a thread that ran, so that the
 * agent does not stay at work. The task events keep both current while the server is there. It gives
 * the agents with side threads, for the "Done" lane.
 */
export function useHomeThreadState(
  serverId: string,
  agents: readonly { id: string; serverId: string }[],
): ReadonlySet<string> {
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const workspace = useMobileWorkspaceReader();
  const tasksEnabled = useMobileWorkspaceSelector(
    (current) => isOnline(current.servers, serverId) && current.canUseTasks(serverId),
  );

  const doneThreads = useDoneThreadAgentIds(agents);

  // A running thread can end while the server is away, and the list would show its agent at work.
  useEffect(() => {
    if (!tasksEnabled) return;
    const lists = queryClient.getQueriesData<AgentTasksSnapshot>({
      queryKey: [...queryKeys.serverTasks(queryScope, serverId), "agent"],
    });
    for (const [, snapshot] of lists) {
      if (!snapshot?.tasks.some(threadWorking)) continue;
      const { agentId } = snapshot;
      void queryClient
        .fetchQuery({
          queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
          queryFn: () => workspace().loadAgentTasks(agentId, serverId),
          staleTime: 0,
        })
        .catch(() => undefined);
    }
  }, [tasksEnabled, serverId, queryScope, queryClient, workspace]);

  return doneThreads;
}
