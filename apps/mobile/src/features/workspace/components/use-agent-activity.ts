import type { AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useAgentThreadUnread } from "@/features/chat/components/use-agent-thread-reads";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import type {
  MobileAgentActivities,
  MobileAgentActivity,
  MobileAgentWait,
} from "@/features/workspace/model/agent-activity";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";
import { snoozeKey } from "@/features/workspace/model/sidebar-layout";
import { agentThreadWaitReason } from "@/features/workspace/model/thread-waits";
import type { TurnStepLines } from "@/features/workspace/model/turn-step-lines";
import { threadWorking } from "../../workspace/model/thread-work";
import { selectLiveState, useAgentUnread, useAgentUnreadCount } from "./use-live-workspace";

/** The server that holds an agent: `serverId`, or else the active one, and whether it is online. */
function useAgentServer(serverId?: string) {
  const activeId = useMobileWorkspaceSelector((workspace) => workspace.activeServer.id);
  const id = serverId ?? activeId;
  const online = useMobileWorkspaceSelector((workspace) => {
    const server =
      id === workspace.activeServer.id ? workspace.activeServer : workspace.servers.find((entry) => entry.id === id);
    return server ? showsOnline(server) : false;
  });
  return { serverId: id, online };
}

export function useAgentActivity(agentId: string, agentServerId?: string) {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const { serverId, online } = useAgentServer(agentServerId);
  const select = useCallback(
    () => (online ? liveState.get().activityByServer[serverId]?.[agentId] : undefined),
    [liveState, online, serverId, agentId],
  );
  return useSyncExternalStore(liveState.subscribe, select);
}

/** What the side threads of this agent wait on from the user, or undefined. */
function useAgentThreadWaitReason(agentId: string, agentServerId?: string) {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const { serverId, online } = useAgentServer(agentServerId);
  const select = useCallback(
    () => (online ? agentThreadWaitReason(liveState.get().threadWaitsByServer[serverId] ?? [], agentId) : undefined),
    [liveState, online, serverId, agentId],
  );
  return useSyncExternalStore(liveState.subscribe, select);
}

/**
 * True while a side thread of this agent runs a turn, as the task list that the phone holds says.
 * It reads the cached list only: the task events keep it current, and the home list reads the lists
 * of running threads again after the server was away.
 */
function useAgentThreadRunning(agentId: string, agentServerId?: string) {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const { serverId, online } = useAgentServer(agentServerId);
  // Disabled with the real query function, not `skipToken`: each observer writes its options into
  // the shared query, and the thread list's later invalidation of the key fetches with them.
  const running = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
    enabled: false,
    retry: false,
    queryFn: () => workspace().loadAgentTasks(agentId, serverId),
    select: (snapshot) => snapshot.tasks.some(threadWorking),
  }).data;
  return online && running === true;
}

/**
 * The activity that the home list shows on an agent: the activity of its own chat, with the work of
 * its side threads. A wait wins over work, so an agent that needs the user says so.
 */
export function useAgentListActivity(agentId: string, serverId?: string): MobileAgentActivity | undefined {
  const own = useAgentActivity(agentId, serverId);
  const threadWait = useAgentThreadWaitReason(agentId, serverId);
  const threadRunning = useAgentThreadRunning(agentId, serverId);
  return useMemo((): MobileAgentActivity | undefined => {
    if (own?.phase === "waiting") return own;
    if (threadWait) return { turnId: null, phase: "waiting", detail: null, reason: threadWait };
    if (own) return own;
    return threadRunning ? { turnId: null, phase: "working", detail: null } : undefined;
  }, [own, threadWait, threadRunning]);
}

/**
 * What this agent or one of its side threads waits on from the user, or undefined. `activity` comes
 * from `useAgentListActivity`, which the caller reads once for the badge and the avatar.
 */
export function agentListWaitReason(activity: MobileAgentActivity | undefined) {
  return activity?.phase === "waiting" ? activity.reason : undefined;
}

/**
 * The unread messages that the home list shows on this agent, as the desktop counts them: those of its
 * own chat. 0 when the person read them all. An unread chat with no count from the host counts as one.
 */
export function useAgentListUnreadCount(agentId: string): number {
  const own = useAgentUnread(agentId);
  const ownCount = useAgentUnreadCount(agentId);
  return own ? Math.max(1, ownCount) : 0;
}

/**
 * Whether a side thread of this agent, such as a routine's thread, has unread messages. As on the
 * desktop, they add a badge with no number: a routine that runs each hour would raise a count that
 * opening the chat cannot clear.
 */
export function useAgentListUnreadThreads(agentId: string, agentServerId?: string): boolean {
  const { serverId } = useAgentServer(agentServerId);
  return useAgentThreadUnread(serverId, agentId) > 0;
}

/**
 * The agents of the active server that wait for the user, in their own chat or in a side thread. The
 * selector returns a sorted key, so activity that keeps the same agents waiting does not re-render the list.
 */
export function useWaitingAgentIds(): ReadonlySet<string> {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const online = useMobileWorkspaceSelector((workspace) => showsOnline(workspace.activeServer));
  const serverId = useMobileWorkspaceSelector((workspace) => workspace.activeServer.id);
  const select = useCallback(() => {
    if (!online) return "";
    const { activityByServer, threadWaitsByServer } = liveState.get();
    const activities = activityByServer[serverId] ?? {};
    const waiting = new Set(Object.keys(activities).filter((agentId) => activities[agentId]?.phase === "waiting"));
    for (const wait of threadWaitsByServer[serverId] ?? []) if (wait.task) waiting.add(wait.agentId);
    return [...waiting].sort().join("\n");
  }, [liveState, online, serverId]);
  const key = useSyncExternalStore(liveState.subscribe, select);
  return useMemo(() => new Set(key ? key.split("\n") : []), [key]);
}

/**
 * The agents of the active server that run a turn now, in their own chat or in a side thread, as the
 * live activity and the cached task lists say. The selectors return sorted keys, so work that keeps the
 * same agents busy does not re-render the list.
 */
export function useWorkingAgentIds(): ReadonlySet<string> {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const online = useMobileWorkspaceSelector((workspace) => showsOnline(workspace.activeServer));
  const serverId = useMobileWorkspaceSelector((workspace) => workspace.activeServer.id);
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const queryCache = queryClient.getQueryCache();
  const selectOwn = useCallback(() => {
    if (!online) return "";
    const activities = liveState.get().activityByServer[serverId] ?? {};
    return Object.keys(activities)
      .filter((agentId) => {
        const phase = activities[agentId]?.phase;
        return phase === "working" || phase === "responding";
      })
      .sort()
      .join("\n");
  }, [liveState, online, serverId]);
  const own = useSyncExternalStore(liveState.subscribe, selectOwn);
  // The cache tells its listeners while another component renders and adds a query. The list reads
  // the change after that render, so React does not update this screen during another one's render.
  const subscribeTasks = useCallback(
    (listener: () => void) => queryCache.subscribe(() => queueMicrotask(listener)),
    [queryCache],
  );
  const selectThreads = useCallback(() => {
    if (!online) return "";
    const ids = queryClient
      .getQueriesData<AgentTasksSnapshot>({ queryKey: [...queryKeys.serverTasks(queryScope, serverId), "agent"] })
      .flatMap(([, snapshot]) => (snapshot?.tasks.some(threadWorking) ? [snapshot.agentId] : []));
    return [...new Set(ids)].sort().join("\n");
  }, [queryClient, online, queryScope, serverId]);
  const threads = useSyncExternalStore(subscribeTasks, selectThreads);
  return useMemo(
    () => new Set([...(own ? own.split("\n") : []), ...(threads ? threads.split("\n") : [])]),
    [own, threads],
  );
}

/**
 * "Needs you" and "Working" over every server that is online, for All machines. Both sets hold
 * `snoozeKey` values. As in the lists of one server, work in a side thread counts.
 */
export function useAllMachinesActivity(): { waiting: ReadonlySet<string>; working: ReadonlySet<string> } {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const onlineKey = useMobileWorkspaceSelector((workspace) =>
    workspace.servers
      .filter((server) => showsOnline(server))
      .map((server) => server.id)
      .join("\n"),
  );
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const queryCache = queryClient.getQueryCache();
  const selectLive = useCallback(() => {
    const { activityByServer, threadWaitsByServer } = liveState.get();
    const waiting: string[] = [];
    const working: string[] = [];
    for (const serverId of onlineKey ? onlineKey.split("\n") : []) {
      for (const [agentId, activity] of Object.entries(activityByServer[serverId] ?? {})) {
        if (activity?.phase === "waiting") waiting.push(snoozeKey(serverId, agentId));
        else if (activity?.phase === "working" || activity?.phase === "responding")
          working.push(snoozeKey(serverId, agentId));
      }
      for (const wait of threadWaitsByServer[serverId] ?? [])
        if (wait.task) waiting.push(snoozeKey(serverId, wait.agentId));
    }
    return `${waiting.sort().join("\n")}\t${working.sort().join("\n")}`;
  }, [liveState, onlineKey]);
  const live = useSyncExternalStore(liveState.subscribe, selectLive);
  // As in `useWorkingAgentIds`, the list reads a cache change after the render that made it.
  const subscribeTasks = useCallback(
    (listener: () => void) => queryCache.subscribe(() => queueMicrotask(listener)),
    [queryCache],
  );
  const selectThreads = useCallback(() => {
    const running = (onlineKey ? onlineKey.split("\n") : []).flatMap((serverId) =>
      queryClient
        .getQueriesData<AgentTasksSnapshot>({ queryKey: [...queryKeys.serverTasks(queryScope, serverId), "agent"] })
        .flatMap(([, snapshot]) =>
          snapshot?.tasks.some(threadWorking) ? [snoozeKey(serverId, snapshot.agentId)] : [],
        ),
    );
    return running.sort().join("\n");
  }, [queryClient, onlineKey, queryScope]);
  const threads = useSyncExternalStore(subscribeTasks, selectThreads);
  return useMemo(() => {
    const [waiting = "", working = ""] = live.split("\t");
    const keys = (value: string) => (value ? value.split("\n") : []);
    return { waiting: new Set(keys(waiting)), working: new Set([...keys(working), ...keys(threads)]) };
  }, [live, threads]);
}

/**
 * The wait of each agent of a server that waits for the user. The selector returns a key, so
 * activity that does not change a wait does not re-render the consumer.
 */
export function useAgentWaits(serverId: string, online: boolean): Readonly<Record<string, MobileAgentWait>> {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const waits = useCallback(
    () => (online ? agentWaits(liveState.get().activityByServer[serverId] ?? {}) : {}),
    [liveState, online, serverId],
  );
  const select = useCallback(() => JSON.stringify(waits()), [waits]);
  const key = useSyncExternalStore(liveState.subscribe, select);
  // The key changes with every wait, so the waits are read again then.
  return useMemo(() => (key === "{}" ? {} : waits()), [key, waits]);
}

function agentWaits(activities: MobileAgentActivities): Record<string, MobileAgentWait> {
  const waits: Record<string, MobileAgentWait> = {};
  for (const agentId of Object.keys(activities).sort()) {
    const activity = activities[agentId];
    if (activity?.phase === "waiting" && activity.reason)
      waits[agentId] = { reason: activity.reason, detail: activity.detail };
  }
  return waits;
}

const NO_TURN_LINES: TurnStepLines = {};

/** The progress lines that this phone got for the newest turns on the server. */
export function useTurnStepLines(serverId: string): TurnStepLines {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const select = useCallback(() => liveState.get().turnLinesByServer[serverId] ?? NO_TURN_LINES, [liveState, serverId]);
  return useSyncExternalStore(liveState.subscribe, select);
}
