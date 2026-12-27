import type { AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import { raisedWaits } from "@pokebots/team-client/chat-lineage";
import { notifyManager, useQueries, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { selectLiveState } from "./use-live-workspace";

/** By server, then by chat (`shownChatKey`). */
export type RaisedWaits = Readonly<Record<string, Readonly<Record<string, MobileAgentWaitReason>>>>;

/**
 * What the internal work of each chat of these servers waits for from the user. The work can belong to an
 * agent that the screen does not show, so this reads the lists of all agents in the query cache. The
 * selector returns a key, so only a change of a wait renders the consumer.
 */
export function useRaisedWaits(serverIds: readonly string[]): RaisedWaits {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const queryClient = useQueryClient();
  const queryScope = useQueryScope();
  const serverKey = [...new Set(serverIds)].join("\n");
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubscribeLive = liveState.subscribe(listener);
      // Scheduled as the query observers are, so a write during a render starts no other render.
      const changed = notifyManager.batchCalls(listener);
      const unsubscribeLists = queryClient.getQueryCache().subscribe(({ type, query }) => {
        if (type === "updated" && query.queryKey[0] === TASKS_KEY && query.queryKey.includes("agent")) changed();
      });
      return () => {
        unsubscribeLive();
        unsubscribeLists();
      };
    },
    [liveState, queryClient],
  );
  const select = useCallback(() => {
    const raised: Record<string, Record<string, MobileAgentWaitReason>> = {};
    for (const serverId of serverKey ? serverKey.split("\n") : []) {
      const waits = liveState.get().threadWaitsByServer[serverId] ?? [];
      if (waits.length === 0) continue;
      const tasks = queryClient
        .getQueriesData<AgentTasksSnapshot>({ queryKey: queryKeys.agentTaskLists(queryScope, serverId) })
        .flatMap(([, list]) => list?.tasks ?? []);
      const byChat = raisedWaits(
        tasks,
        (task) => waits.find((wait) => wait.agentId === task.agentId && wait.threadId === task.threadId)?.reason,
      );
      if (byChat.size > 0) raised[serverId] = Object.fromEntries([...byChat].sort(([a], [b]) => a.localeCompare(b)));
    }
    return JSON.stringify(raised);
  }, [liveState, queryClient, queryScope, serverKey]);
  const key = useSyncExternalStore(subscribe, select);
  return useMemo((): RaisedWaits => JSON.parse(key), [key]);
}

const TASKS_KEY = "server-tasks";

/**
 * Loads the lists of the agents that wait for the user on these servers, so a screen of one agent also
 * knows the wait of an agent that works for it.
 */
export function useWaitingAgentTasks(serverIds: ReadonlySet<string>): void {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const select = useCallback(() => {
    const { threadWaitsByServer } = liveState.get();
    const waiting = [...serverIds].flatMap((serverId) =>
      (threadWaitsByServer[serverId] ?? []).flatMap((wait) =>
        wait.task ? [JSON.stringify([serverId, wait.agentId])] : [],
      ),
    );
    return JSON.stringify([...new Set(waiting)].sort().map((entry): [string, string] => JSON.parse(entry)));
  }, [liveState, serverIds]);
  const key = useSyncExternalStore(liveState.subscribe, select);
  const agents = useMemo((): [serverId: string, agentId: string][] => JSON.parse(key), [key]);
  useQueries({
    queries: agents.map(([serverId, agentId]) => ({
      queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
      retry: false,
      // The task events keep a list that loaded current, and an invalidated list loads again.
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: () => workspace().loadAgentTasks(agentId, serverId),
    })),
  });
}
