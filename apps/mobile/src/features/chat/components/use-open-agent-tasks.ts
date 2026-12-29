import type { AgentTask } from "@pokebots/contracts/ipc";
import { isAgentTaskOpen } from "@pokebots/team-client/agent-tasks";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { sessionMarks, useSessionRevision } from "@/features/workspace/model/session-freshness";

const NO_TASKS: AgentTask[] = [];

/**
 * The open threads of one agent, as the desktop thread list shows them: a thread stays after its
 * turn ends, with its result, until the person archives it. The task events keep the list current.
 * Empty on a host without `agent-tasks-v1`.
 */
export function useOpenAgentTasks(serverId: string, agentId: string, observe = true): AgentTask[] {
  return useOpenAgentTasksState(serverId, agentId, observe).tasks;
}

/** The open threads of one agent, and `loading` while the first list from the host is on its way. */
function useOpenAgentTasksState(
  serverId: string,
  agentId: string,
  observe: boolean,
): { tasks: AgentTask[]; loading: boolean } {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  useSessionRevision();
  const enabled = useMobileWorkspaceSelector(
    (current) =>
      observe &&
      current.servers.some((server) => server.id === serverId && server.state === "online") &&
      current.canUseTasks(serverId),
  );
  const list = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
    enabled: enabled && !sessionMarks.isListGone(serverId, agentId),
    retry: false,
    staleTime: 0,
    queryFn: () => workspace().loadAgentTasks(agentId, serverId),
  });
  const tasks = list.data?.tasks;
  // One array while the list stays, so the chat and its thread menu do not draw again.
  const open = useMemo(() => (tasks?.some(isAgentTaskOpen) ? tasks.filter(isAgentTaskOpen) : NO_TASKS), [tasks]);
  return { tasks: open, loading: enabled && list.isPending };
}
