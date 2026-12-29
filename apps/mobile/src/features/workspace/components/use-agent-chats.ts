import { type AgentTask, type AgentTasksSnapshot, chatQueueWait } from "@pokebots/contracts/ipc";
import { shownChatKey } from "@pokebots/team-client/chat-lineage";
import type { ChatVisits } from "@pokebots/team-client/chat-state";
import { useQueries } from "@tanstack/react-query";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { snoozeKey, useChatListView } from "@/features/settings/model/chat-list-view";
import { useQueueWaits } from "@/features/workspace/components/use-queue-waits";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { type MobileAgentWaitReason, WAIT_RANK } from "@/features/workspace/model/agent-activity";
import { useChatVisits, visitClock } from "@/features/workspace/model/chat-visits";
import { type AgentChat, agentChats, visitedChats } from "@/features/workspace/model/chats";
import { queryKeys } from "@/features/workspace/model/query-keys";
import {
  useChatReopenedAt,
  useChatSettledBy,
  useEffectiveSnoozes,
  useThreadSnoozes,
} from "@/features/workspace/model/thread-settlement";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { useMinuteClock } from "@/shared/lib/use-minute-clock";
import { selectLiveState, useUnreadAgentIds } from "./use-live-workspace";
import { useRaisedWaits, useWaitingAgentTasks } from "./use-raised-waits";

const NO_TASKS: readonly AgentTask[] = [];
const NO_VISITS: ChatVisits = new Map();

/** The work and the waits of one server, with only the fields that a chat row reads. */
type LiveChats = Record<
  string,
  {
    own: Record<string, [working: boolean, wait: MobileAgentWaitReason | null, activity: string | null]>;
    threads: Record<string, MobileAgentWaitReason>;
    background: readonly string[];
    failed: readonly string[];
  }
>;

/**
 * What runs and waits on each server, including one that is reconnecting. The selector returns a key, so
 * a progress line or a streamed word does not render the lists again. `online` is only the action gate.
 */
function useLiveChats(): { chats: LiveChats; online: ReadonlySet<string> } {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const serverKey = useMobileWorkspaceSelector((workspace) => workspace.servers.map((server) => server.id).join("\n"));
  const onlineKey = useMobileWorkspaceSelector((workspace) =>
    workspace.servers
      .filter((server) => server.state === "online")
      .map((server) => server.id)
      .join("\n"),
  );
  const select = useCallback(() => {
    const { activityByServer, backgroundWorkByServer, failedChatsByServer, threadWaitsByServer } = liveState.get();
    const live: LiveChats = {};
    for (const serverId of serverKey ? serverKey.split("\n") : []) {
      const own: LiveChats[string]["own"] = {};
      const activities = activityByServer[serverId] ?? {};
      for (const agentId of Object.keys(activities).sort()) {
        const activity = activities[agentId];
        if (!activity) continue;
        const waiting = activity.phase === "waiting";
        own[agentId] = [
          !waiting,
          waiting ? (activity.reason ?? "question") : null,
          activity.phase === "working" ? (activity.activity ?? null) : null,
        ];
      }
      const ranked = new Map<string, MobileAgentWaitReason>();
      for (const wait of threadWaitsByServer[serverId] ?? []) {
        if (!wait.task) continue;
        const key = `${wait.agentId}\n${wait.threadId}`;
        const held = ranked.get(key);
        if (!held || WAIT_RANK[wait.reason] > WAIT_RANK[held]) ranked.set(key, wait.reason);
      }
      live[serverId] = {
        own,
        threads: Object.fromEntries([...ranked].sort(([a], [b]) => a.localeCompare(b))),
        background: backgroundWorkByServer[serverId] ?? [],
        failed: failedChatsByServer[serverId] ?? [],
      };
    }
    return JSON.stringify(live);
  }, [liveState, serverKey]);
  const key = useSyncExternalStore(liveState.subscribe, select);
  const chats = useMemo((): LiveChats => JSON.parse(key), [key]);
  const online = useMemo(() => new Set(onlineKey ? onlineKey.split("\n") : []), [onlineKey]);
  return { chats, online };
}

/** The last reply time of each own chat, by server and agent. It stays while a server is away. */
function useMainMessageTimes() {
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const select = useCallback(() => liveState.get().mainMessageAtByServer, [liveState]);
  return useSyncExternalStore(liveState.subscribe, select);
}

/**
 * The chats of these agents: each agent's own chat and its side threads, with the state of the shared
 * rule. The task lists and the read marks come from the host and stay in the query cache, so every screen
 * shares them, and they stay while the server is away. On a host without `agent-tasks-v1`, each agent has
 * only its own chat. With `withVisits`, the visits of this phone (`useChatVisits`) keep an open chat in its
 * place. A list that gives the visits to `chatListSections` itself sets it to false, so they count once.
 */
export function useAgentChats(agents: readonly MobileAgent[], withVisits = true): AgentChat[] {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const enabledKey = useMobileWorkspaceSelector((current) =>
    JSON.stringify(
      current.servers
        .filter((server) => server.state === "online")
        .map((server) => [
          server.id,
          current.canUseTasks(server.id),
          current.canReadThreads(server.id),
          current.canPromoteThreads(server.id),
        ]),
    ),
  );
  const enabled = useMemo(() => {
    const servers: [string, boolean, boolean, boolean][] = JSON.parse(enabledKey);
    return {
      tasks: new Set(servers.flatMap(([id, tasks]) => (tasks ? [id] : []))),
      reads: new Set(servers.flatMap(([id, , reads]) => (reads ? [id] : []))),
      purposed: new Set(servers.flatMap(([id, , , purposed]) => (purposed ? [id] : []))),
    };
  }, [enabledKey]);
  // React Query keeps the previous result while the lists are equal, so the chats are not made again.
  const lists = useQueries({
    queries: agents.map((agent) => ({
      queryKey: queryKeys.agentTasks(queryScope, agent.serverId, agent.id),
      enabled: enabled.tasks.has(agent.serverId),
      retry: false,
      queryFn: () => workspace().loadAgentTasks(agent.id, agent.serverId),
    })),
    combine: (results) =>
      results.map((result, index) => ({
        serverId: agents[index]?.serverId ?? "",
        agentId: agents[index]?.id ?? "",
        tasks: tasksOf(result.data),
      })),
  });
  const unreadThreads = useQueries({
    queries: agents.map((agent) => ({
      queryKey: queryKeys.agentThreadReads(queryScope, agent.serverId, agent.id),
      enabled: enabled.reads.has(agent.serverId),
      retry: false,
      queryFn: () => workspace().loadAgentThreadReads(agent.id, agent.serverId),
    })),
    combine: (results) =>
      results.flatMap((result, index) =>
        (result.data ?? []).flatMap((read) =>
          read.unreadCount > 0 ? [`${agents[index]?.serverId}:${agents[index]?.id}:${read.taskId}`] : [],
        ),
      ),
  });
  const unreadAgents = useUnreadAgentIds();
  const settledBy = useChatSettledBy();
  const reopenedAt = useChatReopenedAt();
  const snoozes = useEffectiveSnoozes(useChatListView((state) => state.snoozes));
  const threadSnoozes = useThreadSnoozes();
  const mainMessageAt = useMainMessageTimes();
  const now = useMinuteClock();
  const { chats: live, online } = useLiveChats();
  const listed = useMemo(() => new Set(agents.map((agent) => agent.serverId)), [agents]);
  const raised = useRaisedWaits([...listed]);
  useWaitingAgentTasks(useMemo(() => new Set([...listed].filter((id) => enabled.tasks.has(id))), [listed, enabled]));
  const queueWaits = useQueueWaits();
  const visits = useChatVisits((state) => (withVisits ? state.visits : NO_VISITS));
  // The clock changes a snooze that ended, a held settle after a visit, and the age of the chats in Done.
  const snoozeNow = [snoozes, threadSnoozes.until].some((map) => Object.values(map).some((until) => until > 0))
    ? now
    : 0;
  const visitNow = visitClock(visits, now);
  const chats = useMemo(() => {
    const byAgent = new Map(lists.map((list) => [snoozeKey(list.serverId, list.agentId), list.tasks]));
    const unreadTasks = new Set(unreadThreads);
    const unreadOwn = new Set(unreadAgents);
    return agentChats(agents, {
      live: (serverId) => online.has(serverId),
      tasks: (agent) => byAgent.get(snoozeKey(agent.serverId, agent.id)) ?? NO_TASKS,
      activity: (agent) => {
        const own = live[agent.serverId]?.own[agent.id];
        return own && { working: own[0], wait: own[1] ?? undefined, activity: own[2] ?? undefined };
      },
      purposed: (serverId) => enabled.purposed.has(serverId),
      taskWait: (agent, task) => live[agent.serverId]?.threads[`${agent.id}\n${task.threadId}`],
      raisedWait: (agent, taskId) =>
        live[agent.serverId] && raised[agent.serverId]?.[shownChatKey({ agentId: agent.id, taskId })],
      background: (agent, chatId) => live[agent.serverId]?.background.includes(`${agent.id}\n${chatId}`) ?? false,
      failed: (agent) => live[agent.serverId]?.failed.includes(agent.id) ?? false,
      unread: (agent, chatId) =>
        chatId === "main" ? unreadOwn.has(agent.id) : unreadTasks.has(`${agent.serverId}:${agent.id}:${chatId}`),
      queueWait: (agent, chatId) =>
        chatQueueWait(queueWaits[agent.serverId], agent.id, chatId === "main" ? null : chatId),
      settledBy,
      reopenedAt,
      snoozedUntil: (agent, chatId, phase) => {
        // No host wakes a snooze of this phone alone, so such a snooze does not hide a wait.
        if (phase === "waiting" && !threadSnoozes.hostKeeps(agent.serverId)) return undefined;
        const own = snoozeKey(agent.serverId, agent.id);
        const until = (chatId === "main" ? snoozes[own] : threadSnoozes.until[`${own}:${chatId}`]) ?? 0;
        return until > Math.max(snoozeNow, Date.now()) ? until : undefined;
      },
      mainMessageAt: (agent) => mainMessageAt[agent.serverId]?.[agent.id],
    });
  }, [
    agents,
    enabled,
    lists,
    unreadThreads,
    unreadAgents,
    settledBy,
    reopenedAt,
    snoozes,
    threadSnoozes,
    snoozeNow,
    mainMessageAt,
    live,
    online,
    raised,
    queueWaits,
  ]);
  return useMemo(() => visitedChats(chats, visits, Math.max(visitNow, Date.now())), [chats, visits, visitNow]);
}

function tasksOf(snapshot: AgentTasksSnapshot | undefined): readonly AgentTask[] {
  return snapshot?.tasks ?? NO_TASKS;
}
