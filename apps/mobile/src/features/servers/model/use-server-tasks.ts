import type { AgentTask } from "@pokebots/contracts/ipc";
import { useQueries } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { sessionMarks, useSessionRevision } from "@/features/workspace/model/session-freshness";
import type { MobileAgent, MobileServer } from "@/features/workspace/model/workspace-types";

export interface ServerTasks {
  /** The agents whose tasks the host shows to this member. */
  agents: MobileAgent[];
  tasks: AgentTask[];
  online: boolean;
  /** The host serves `agent-tasks-v1`. */
  supported: boolean;
  /** Each list loaded or failed. */
  ready: boolean;
  /** Reads the failed lists again; `null` when none failed. */
  retry: (() => void) | null;
}

/**
 * The tasks of the agents of a server, or of one agent. Each agent has its own read, the one that the
 * task events of `agent-tasks-v1` write (see `applyTaskEvent`), so every screen shares the same lists.
 * `enabled: false` reads nothing, for a drawer that is closed.
 */
export function useServerTasks(serverId: string, options: { agentId?: string; enabled?: boolean } = {}): ServerTasks {
  const { agentId, enabled = true } = options;
  const queryScope = useQueryScope();
  const { loadAgentTasks } = useMobileWorkspaceActions();
  useSessionRevision();
  const online = useMobileWorkspaceSelector((current) =>
    current.servers.some((server) => server.id === serverId && server.state === "online"),
  );
  const supported = useMobileWorkspaceSelector(
    (current) =>
      current.canUseTasks(serverId) || (!online && current.knownServerChecks(serverId)?.canUseTasks(serverId) === true),
  );
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  // The host answers 404 for the tasks of an agent that it hides from this member.
  const hiddenAgents = useMobileWorkspaceSelector((current) =>
    current.activeServer.id === serverId ? current.hiddenAgents : null,
  );
  const serverAgents = useMemo(() => {
    const hiddenIds = hiddenAgents ? new Set(hiddenAgents.map((agent) => agent.id)) : null;
    return agents.filter(
      (agent) => agent.serverId === serverId && !hiddenIds?.has(agent.id) && (!agentId || agent.id === agentId),
    );
  }, [agents, hiddenAgents, serverId, agentId]);
  const lists = useQueries({
    queries: serverAgents.map((agent) => ({
      queryKey: queryKeys.agentTasks(queryScope, serverId, agent.id),
      enabled: enabled && online && supported && !sessionMarks.isListGone(serverId, agent.id),
      retry: false,
      staleTime: 0,
      queryFn: () => loadAgentTasks(agent.id, serverId),
    })),
  });
  const known = new Set(serverAgents.map((agent) => agent.id));
  const failed = lists.filter((list) => list.isError);
  return {
    agents: serverAgents,
    tasks: lists.flatMap((list) => list.data?.tasks ?? []).filter((task) => known.has(task.agentId)),
    online,
    supported,
    ready: lists.every((list) => list.data !== undefined || list.isError),
    retry:
      failed.length > 0
        ? () => {
            for (const list of failed) void list.refetch();
          }
        : null,
  };
}

export interface AllServerTasks {
  /** The agents of the servers in scope, active server first. */
  agents: MobileAgent[];
  tasks: AgentTask[];
  /**
   * The server of a task, from the list that returned that task object. A task has no server id, and
   * the same task id can exist on two servers, so the caller keeps this with the object.
   */
  serverOf: (task: AgentTask) => string;
  /** At least one joined server is online. */
  online: boolean;
  /** At least one joined server supports `agent-tasks-v1`. */
  supported: boolean;
  /** Each list loaded or failed. */
  ready: boolean;
  /** Reads the failed lists again; `null` when none failed. */
  retry: (() => void) | null;
  /** The online servers that serve `agent-tasks-v1`. */
  servers: MobileServer[];
}

/**
 * The tasks of every joined server that supports `agent-tasks-v1`. Each agent has its own
 * read, the same one as `useServerTasks`, so every screen shares the lists. `enabled: false` reads
 * nothing and still returns the agents, for the new-thread picker.
 */
export function useAllServerTasks(options: { enabled?: boolean } = {}): AllServerTasks {
  const { enabled = true } = options;
  const queryScope = useQueryScope();
  const { loadAgentTasks } = useMobileWorkspaceActions();
  useSessionRevision();
  const joined = useMobileWorkspaceSelector((current) => current.servers);
  const canUseTasks = useMobileWorkspaceSelector((current) => current.canUseTasks);
  const knownChecks = useMobileWorkspaceSelector((current) => current.knownServerChecks);
  const searchAgents = useMobileWorkspaceSelector((current) => current.searchAgents);
  const online = joined.some((server) => server.state === "online");
  const servers = useMemo(
    () =>
      joined.filter((server) =>
        server.state === "online" ? canUseTasks(server.id) : knownChecks(server.id)?.canUseTasks(server.id),
      ),
    [joined, canUseTasks, knownChecks],
  );
  const scopeIds = useMemo(() => new Set(servers.map((server) => server.id)), [servers]);
  const agents = useMemo(() => searchAgents.filter((agent) => scopeIds.has(agent.serverId)), [searchAgents, scopeIds]);
  const lists = useQueries({
    queries: agents.map((agent) => ({
      queryKey: queryKeys.agentTasks(queryScope, agent.serverId, agent.id),
      enabled:
        enabled &&
        servers.some((server) => server.id === agent.serverId && server.state === "online") &&
        !sessionMarks.isListGone(agent.serverId, agent.id),
      retry: false,
      staleTime: 0,
      queryFn: () => loadAgentTasks(agent.id, agent.serverId),
    })),
  });
  // One map for the life of the screen. A later render adds the tasks it shows and leaves the
  // previous task objects in place, so a list that still holds them can ask for their server.
  const owners = useRef(new WeakMap<AgentTask, string>());
  const serverOf = useCallback((task: AgentTask) => owners.current.get(task) ?? "", []);
  const tasks: AgentTask[] = [];
  for (let index = 0; index < agents.length; index += 1) {
    const agent = agents[index];
    if (!agent) continue;
    for (const task of lists[index]?.data?.tasks ?? []) {
      if (task.agentId !== agent.id) continue;
      owners.current.set(task, agent.serverId);
      tasks.push(task);
    }
  }
  const failed = lists.filter((list) => list.isError);
  return {
    agents,
    tasks,
    serverOf,
    online,
    supported: servers.length > 0,
    ready: lists.every((list) => list.data !== undefined || list.isError),
    retry:
      failed.length > 0
        ? () => {
            for (const list of failed) void list.refetch();
          }
        : null,
    servers,
  };
}
