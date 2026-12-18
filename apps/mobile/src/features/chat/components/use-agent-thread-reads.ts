import type { AgentTask, AgentTaskReadState } from "@pokebots/contracts/ipc";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { sendThreadSettlement } from "@/features/workspace/model/thread-settlement";

const NO_READS: ReadonlyMap<string, AgentTaskReadState> = new Map();

/** True when `serverId` is online and keeps the read marks of side threads. */
function useThreadReadsEnabled(serverId: string): boolean {
  return useMobileWorkspaceSelector(
    (current) =>
      current.servers.some((server) => server.id === serverId && server.state === "online") &&
      current.canReadThreads(serverId),
  );
}

/**
 * The person's read mark of each open thread of one agent, by task id. The host keeps the marks for
 * the member, so a thread that the person read on desktop is read here too. Empty on a host without
 * `agent-thread-reads-v1`. The host sends no event when a mark moves: the marks load again when the
 * thread list changes and when a screen that shows them opens.
 */
export function useAgentThreadReads(serverId: string, agentId: string): ReadonlyMap<string, AgentTaskReadState> {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const enabled = useThreadReadsEnabled(serverId);
  const reads = useQuery({
    queryKey: queryKeys.agentThreadReads(queryScope, serverId, agentId),
    enabled,
    retry: false,
    staleTime: 0,
    queryFn: () => workspace().loadAgentThreadReads(agentId, serverId),
  }).data;
  return useMemo(() => (reads ? new Map(reads.map((read) => [read.taskId, read])) : NO_READS), [reads]);
}

/**
 * Moves the person's read mark of a thread to `messageId` while the person sees the thread. The
 * member's other devices read the mark. `version` is the thread's last change: the host keeps the
 * mark where it is for a message that it has not saved yet, such as one that streams, so the mark
 * goes again when the turn ends. A failure keeps the old mark: the next change moves it.
 */
export function useMarkThreadRead(
  serverId: string,
  agentId: string,
  taskId: string | null,
  messageId: string | null,
  version: string | null,
): void {
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const workspace = useMobileWorkspaceReader();
  const enabled = useThreadReadsEnabled(serverId);
  const marked = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || !taskId || !messageId) return;
    const mark = `${taskId}:${messageId}:${version}`;
    if (marked.current === mark) return;
    marked.current = mark;
    workspace()
      .markAgentThreadRead({ agentId, taskId, throughMessageId: messageId }, serverId)
      .then((state) => {
        const key = queryKeys.agentThreadReads(queryScope, serverId, agentId);
        queryClient.setQueryData<AgentTaskReadState[]>(
          key,
          (stored) => stored?.map((read) => (read.taskId === state.taskId ? state : read)) ?? stored,
        );
        // A read of the marks that started before this mark landed holds the old mark. Read again.
        void queryClient.invalidateQueries({ queryKey: key });
      })
      .catch(() => {
        if (marked.current === mark) marked.current = null;
      });
  }, [enabled, taskId, messageId, version, agentId, serverId, queryScope, queryClient, workspace]);
}

/**
 * The person's read mark of each open thread in `tasks`, by task id. Null on a host without
 * `agent-thread-reads-v1`. It reads the marks of each agent that has an open thread. `ready` is
 * false while a read of the marks goes on, and `failed` is true when a read failed.
 */
export function useServerThreadReads(
  serverId: string,
  tasks: readonly AgentTask[],
): { reads: ReadonlyMap<string, AgentTaskReadState> | null; ready: boolean; failed: boolean } {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const enabled = useThreadReadsEnabled(serverId);
  const agentIds = useMemo(
    () => [...new Set(tasks.filter((task) => task.state !== "closed").map((task) => task.agentId))].sort(),
    [tasks],
  );
  return useQueries({
    queries: agentIds.map((agentId) => ({
      queryKey: queryKeys.agentThreadReads(queryScope, serverId, agentId),
      enabled,
      retry: false,
      queryFn: () => workspace().loadAgentThreadReads(agentId, serverId),
    })),
    combine: (results) => ({
      reads: enabled
        ? new Map(results.flatMap((result) => result.data ?? []).map((read) => [read.taskId, read]))
        : null,
      ready: !enabled || results.every((result) => result.data !== undefined || result.isError),
      failed: enabled && results.some((result) => result.isError),
    }),
  });
}

/** The read marks of the open threads of one agent: one shape for each place that reads them. */
function threadReadsQuery(
  queryScope: ReturnType<typeof useQueryScope>,
  workspace: ReturnType<typeof useMobileWorkspaceReader>,
  serverId: string,
  agentId: string,
  enabled: boolean,
) {
  return {
    queryKey: queryKeys.agentThreadReads(queryScope, serverId, agentId),
    enabled,
    retry: false,
    queryFn: () => workspace().loadAgentThreadReads(agentId, serverId),
  };
}

/**
 * The person's read mark of each open thread in `tasks`, for every server. The key is
 * `${serverId}:${taskId}`, because the same task id can exist on two servers. Null only when no
 * server in `tasks` keeps read marks. A thread on a server without read marks is absent, and the
 * list counts it as read. One read per agent that has an open thread on an online server that keeps
 * the marks.
 */
export function useAllThreadReads(
  tasks: readonly AgentTask[],
  serverOf: (task: AgentTask) => string,
): ReadonlyMap<string, AgentTaskReadState> | null {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const canReadThreads = useMobileWorkspaceSelector((current) => current.canReadThreads);
  const onlineKey = useMobileWorkspaceSelector((current) =>
    current.servers
      .filter((server) => server.state === "online")
      .map((server) => server.id)
      .join("\n"),
  );
  const online = useMemo(() => new Set(onlineKey ? onlineKey.split("\n") : []), [onlineKey]);
  const pairs = useMemo(() => {
    const seen = new Set<string>();
    const next: { serverId: string; agentId: string }[] = [];
    for (const task of tasks) {
      if (task.state === "closed") continue;
      const serverId = serverOf(task);
      if (!serverId || !online.has(serverId) || !canReadThreads(serverId)) continue;
      const key = `${serverId}\n${task.agentId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      next.push({ serverId, agentId: task.agentId });
    }
    next.sort((a, b) => a.serverId.localeCompare(b.serverId) || a.agentId.localeCompare(b.agentId));
    return next;
  }, [tasks, serverOf, online, canReadThreads]);
  const keepsMarks = useMemo(() => {
    for (const task of tasks) {
      const serverId = serverOf(task);
      if (serverId && canReadThreads(serverId)) return true;
    }
    return false;
  }, [tasks, serverOf, canReadThreads]);
  return useQueries({
    queries: pairs.map((pair) => threadReadsQuery(queryScope, workspace, pair.serverId, pair.agentId, true)),
    combine: (results): ReadonlyMap<string, AgentTaskReadState> | null => {
      if (!keepsMarks) return null;
      const reads = new Map<string, AgentTaskReadState>();
      for (let index = 0; index < results.length; index += 1) {
        const pair = pairs[index];
        const data = results[index]?.data;
        if (!pair || !data) continue;
        for (const read of data) reads.set(`${pair.serverId}:${read.taskId}`, read);
      }
      return reads;
    },
  });
}

/**
 * Reads the marks of the open threads of each agent in `agentIds`, for the home list, and gives the
 * unread messages of each agent's threads. Agents without any are left out. The task events and
 * `useMarkThreadRead` keep the counts current.
 */
export function useAgentThreadUnreadCounts(serverId: string, agentIds: readonly string[]): ReadonlyMap<string, number> {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const enabled = useThreadReadsEnabled(serverId);
  // The counts become a string first, so a read that changes no count does not change the map.
  const key = useQueries({
    queries: agentIds.map((agentId) => threadReadsQuery(queryScope, workspace, serverId, agentId, enabled)),
    combine: (results) =>
      JSON.stringify(
        results.flatMap((result, index) => {
          const count = (result.data ?? []).reduce((sum, read) => sum + read.unreadCount, 0);
          return enabled && count > 0 ? [[agentIds[index], count]] : [];
        }),
      ),
  });
  return useMemo(() => new Map<string, number>(JSON.parse(key)), [key]);
}

/**
 * The ids of the agents of any server with unread messages in a side thread, for "Done" in All
 * machines. It reads the same marks as the list of one server.
 */
export function useAllThreadUnreadAgentIds(agents: readonly { id: string; serverId: string }[]): ReadonlySet<string> {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const enabledKey = useMobileWorkspaceSelector((current) =>
    current.servers
      .filter((server) => server.state === "online" && current.canReadThreads(server.id))
      .map((server) => server.id)
      .join("\n"),
  );
  const enabled = useMemo(() => new Set(enabledKey.split("\n")), [enabledKey]);
  const key = useQueries({
    queries: agents.map((agent) =>
      threadReadsQuery(queryScope, workspace, agent.serverId, agent.id, enabled.has(agent.serverId)),
    ),
    combine: (results) =>
      results
        .flatMap((result, index) => {
          const agent = agents[index];
          const unread = (result.data ?? []).some((read) => read.unreadCount > 0);
          return agent && unread && enabled.has(agent.serverId) ? [agent.id] : [];
        })
        .join("\n"),
  });
  return useMemo(() => new Set(key ? key.split("\n") : []), [key]);
}

/**
 * The unread messages of the open threads of one agent, from the marks that the home list reads. It
 * starts no read of its own. Opening the agent's own chat does not change it.
 */
export function useAgentThreadUnread(serverId: string, agentId: string): number {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const enabled = useThreadReadsEnabled(serverId);
  // A real query function, not `skipToken`: each observer writes its options into the shared query,
  // and a later invalidation of the key fetches with them.
  const unread = useQuery({
    ...threadReadsQuery(queryScope, workspace, serverId, agentId, false),
    select: (reads) => reads.reduce((sum, read) => sum + read.unreadCount, 0),
  }).data;
  return enabled ? (unread ?? 0) : 0;
}

/**
 * The first unread message of one thread when its screen opens, where the NEW line stands, as in the
 * agent's chat. `firstUnread` is `undefined` while the host sends the marks for this visit: a mark
 * that the phone kept can be old. It is `null` when the person has read the thread, on a host without
 * `agent-thread-reads-v1`, offline, for a draft (`taskId` null), or when the read failed or cannot
 * start. `keptUnread` is false when the marks that the phone kept show the thread as read.
 */
export function useThreadOpeningUnread(
  serverId: string,
  agentId: string,
  taskId: string | null,
): { firstUnread: string | null | undefined; keptUnread: boolean } {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const enabled = useThreadReadsEnabled(serverId) && taskId !== null;
  // A fresh read on each visit: the host sends no event when a mark moves.
  const reads = useQuery({ ...threadReadsQuery(queryScope, workspace, serverId, agentId, enabled), staleTime: 0 });
  const read = reads.data?.find((entry) => entry.taskId === taskId);
  const keptUnread = !reads.data || (read?.unreadCount ?? 0) > 0;
  if (!enabled || reads.isError) return { firstUnread: null, keptUnread: false };
  // A paused read, such as while the phone is offline, gives no marks for this visit.
  if (reads.fetchStatus === "fetching") return { firstUnread: undefined, keptUnread };
  return { firstUnread: read?.firstUnreadMessageId ?? null, keptUnread };
}

/** Settles these chats of an agent on its host, which keeps them for all devices. A host without it does nothing. */
function settleOnHost(serverId: string, agentId: string, threadIds: readonly string[]): void {
  const now = Date.now();
  sendThreadSettlement(
    serverId,
    (threadIds.length > 0 ? threadIds : ["main"]).map((threadId) => ({
      agentId,
      threadId,
      settledAt: now,
      reopenedAt: null,
      snoozed: null,
    })),
  );
}

/**
 * "Settle": reads an agent's chat and its side threads through the newest message, so the agent
 * leaves "Done". The agents can be of different servers.
 */
export function useSettleAgents(): (agents: readonly { id: string; serverId: string }[]) => Promise<void> {
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const workspace = useMobileWorkspaceReader();
  return useCallback(
    async (agents) => {
      // On a host with `thread-settlement-v1`, the main chat settles for every device of the user.
      for (const agent of agents) settleOnHost(agent.serverId, agent.id, []);
      const settleThreads = async ({ id: agentId, serverId }: { id: string; serverId: string }) => {
        if (!workspace().canReadThreads(serverId)) return;
        const reads = await workspace().loadAgentThreadReads(agentId, serverId);
        settleOnHost(
          serverId,
          agentId,
          reads.filter((read) => read.unreadCount > 0).map((read) => read.taskId),
        );
        await Promise.all(
          reads
            .filter((read) => read.unreadCount > 0)
            .map(async ({ taskId }) => {
              const thread = await workspace().loadAgentTaskConversation({ agentId, taskId }, serverId);
              const throughMessageId = thread.messages.at(-1)?.id;
              if (throughMessageId)
                await workspace().markAgentThreadRead({ agentId, taskId, throughMessageId }, serverId);
            }),
        );
        await queryClient.invalidateQueries({ queryKey: queryKeys.agentThreadReads(queryScope, serverId, agentId) });
      };
      const serverIds = [...new Set(agents.map((agent) => agent.serverId))];
      const results = await Promise.allSettled([
        ...serverIds.map((serverId) =>
          workspace().settleAgentChats(
            serverId,
            agents.filter((agent) => agent.serverId === serverId).map((agent) => agent.id),
          ),
        ),
        ...agents.map(settleThreads),
      ]);
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
    },
    [queryScope, queryClient, workspace],
  );
}
