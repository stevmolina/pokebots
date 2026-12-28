import type { AgentEvent, AgentTasksSnapshot, TeamRealtimeEvent } from "@pokebots/contracts/ipc";
import { type PlanLimits, withUsageEvent } from "@pokebots/team-client/plan-limits";
import { reconcilePendingRequests } from "@pokebots/team-client/runtime-attention";
import { type QueryClient, replaceEqualDeep } from "@tanstack/react-query";
import { decodeMobileBrowserTabs } from "@/features/browser/model/browser-tabs";
import type { LiveWorkspaceStore } from "./live-workspace-store";
import { AGENT_SETTINGS_PARTS, type QueryScope, queryKeys } from "./query-keys";
import { applyMobileQueueEvent } from "./queue-cache";
import { applyTaskEvent } from "./task-cache";

export type WorkspaceTeamEvent = AgentEvent | TeamRealtimeEvent;

/** The browser takeover requests and the browser tabs of a server that one host event changes. */
export function applyBrowserEvent(liveState: LiveWorkspaceStore, serverId: string, event: WorkspaceTeamEvent): void {
  if (event.type === "runtime-snapshot") {
    liveState.update("browserRequests", (current) => {
      const next = replaceEqualDeep(
        current[serverId],
        reconcilePendingRequests(
          current[serverId] ?? [],
          event.snapshot.pendingBrowserTakeovers,
          event.snapshot.attentionComplete,
        ),
      );
      return next === current[serverId] ? current : { ...current, [serverId]: next };
    });
  } else if (event.type === "browser-takeover-requested") {
    liveState.update("browserRequests", (current) => ({
      ...current,
      [serverId]: [
        ...(current[serverId] ?? []).filter((item) => item.requestId !== event.request.requestId),
        event.request,
      ],
    }));
  } else if (event.type === "browser-takeover-resolved") {
    liveState.update("browserRequests", (current) => ({
      ...current,
      [serverId]: (current[serverId] ?? []).filter((item) => item.requestId !== event.requestId),
    }));
  } else if (event.type === "browser-changed") {
    const tabs = decodeMobileBrowserTabs(event.tabs);
    liveState.update("browserTabs", (current) => ({
      ...current,
      [serverId]: { tabs, activeTabId: event.activeTabId },
    }));
  }
}

/**
 * Auto can choose the machine after the start, when a queued thread gets room. The event does not name
 * it, so the placements read again. Call before the event changes the cached thread list.
 */
function refreshPlacementsOfStartedThreads(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  event: Extract<WorkspaceTeamEvent, { type: "agent-tasks-changed" }>,
): void {
  const { agentId, tasks } = event.snapshot;
  const cached = queryClient.getQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(scope, serverId, agentId));
  const started = tasks.some(
    (task) => task.state !== "queued" && cached?.tasks.some((old) => old.id === task.id && old.state === "queued"),
  );
  if (started) void queryClient.invalidateQueries({ queryKey: queryKeys.sessionPlacements(scope, serverId, agentId) });
}

/** Updates or invalidates the cached reads that one host event makes old. */
export function syncEventQueries(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  event: WorkspaceTeamEvent,
  /** The host serves `agent-thread-purpose-v1`. */
  purposed: boolean,
): void {
  if (event.type === "queue-changed" || event.type === "queue-invalidated") {
    void applyMobileQueueEvent(queryClient, serverId, event);
  }
  if (event.type === "agent-tasks-changed") refreshPlacementsOfStartedThreads(queryClient, scope, serverId, event);
  applyTaskEvent(queryClient, scope, serverId, event, purposed);
  const waitsKey = queryKeys.queueWaits(scope, serverId);
  // The snapshot comes on each connect. A host without the change event is read after a queue change.
  if (
    event.type === "queue-waits-changed" ||
    event.type === "runtime-snapshot" ||
    ((event.type === "queue-changed" || event.type === "agent-tasks-changed") &&
      queryClient.getQueryData<{ live: boolean }>(waitsKey)?.live === false)
  )
    void queryClient.invalidateQueries({ queryKey: waitsKey });
  if (event.type === "steer-waits-changed" || event.type === "runtime-snapshot")
    void queryClient.invalidateQueries({ queryKey: queryKeys.steerWaits(scope, serverId) });
  if (event.type === "shiply-changed") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.shiply(scope, serverId) });
    return;
  }
  if (event.type === "usage-changed") {
    queryClient.setQueryData<PlanLimits>(queryKeys.planLimits(scope, serverId), (current) =>
      current ? { ...current, usage: withUsageEvent(current.usage, event.usage) } : current,
    );
    return;
  }
  if (
    event.type === "routines-changed" ||
    event.type === "channel-routines-changed" ||
    event.type === "agents-changed" ||
    // A routine run ends as a turn: its slot changes from planned to its outcome.
    (event.type === "turn-completed" && event.origin === "routine")
  ) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.serverRoutines(scope, serverId) });
    // Webhook history: a host also sends a routine change when it ignores a request.
    void queryClient.invalidateQueries({ queryKey: queryKeys.routineWebhooks(serverId) });
  }
  if (
    event.type === "channels-changed" ||
    event.type === "channel-memories-changed" ||
    event.type === "channel-routines-changed"
  ) {
    const part =
      event.type === "channel-memories-changed"
        ? "memories"
        : event.type === "channel-routines-changed"
          ? "routines"
          : null;
    void queryClient.invalidateQueries({
      queryKey: part
        ? queryKeys.channelInfo(scope, serverId, event.channelId, part)
        : queryKeys.channelInfo(scope, serverId, event.channelId),
      // Message streaming also sends channels-changed. Only settings events need an immediate settings read.
      refetchType: event.type === "channels-changed" ? "none" : "active",
    });
    return;
  }
  if (
    event.type === "memories-changed" ||
    event.type === "routines-changed" ||
    event.type === "skills-changed" ||
    event.type === "turn-completed"
  ) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.agentInfo(scope, serverId, event.agentId) });
  }
  if (event.type === "agent-session-settings-changed") {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.agentInfo(scope, serverId, event.agentId),
      predicate: (query) => query.queryKey.at(-1) === "session-settings",
    });
  }
  if (event.type === "library-folders-changed") {
    // A folder change on the desktop, on another phone, or by an agent that saved a file into a folder.
    void queryClient.invalidateQueries({ queryKey: queryKeys.serverLibraryFolders(scope, serverId) });
  }
  if (event.type === "usage-credits-changed") {
    // The usage event does not say whether an account works on credits, so the plan limits read again.
    void queryClient.invalidateQueries({ queryKey: queryKeys.planLimits(scope, serverId) });
    return;
  }
  if (event.type === "browser-profiles-changed") {
    // A change on the desktop or another phone: the profiles, their proxies and each agent's choice read again.
    void queryClient.invalidateQueries({ queryKey: queryKeys.serverBrowserProfiles(scope, serverId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.serverBrowserProxies(scope, serverId) });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.agentInfo(scope, serverId),
      predicate: (query) => query.queryKey.at(-1) === "browser-profile",
    });
  }
  if (event.type === "status") {
    // The host sends a status event after a change to its providers, the models that its picker
    // shows, the prompt cache time, the Claude compaction size or a provider's variables, such as one
    // on the desktop app.
    // Open provider pages read again.
    for (const queryKey of [
      queryKeys.providerStatus(scope, serverId),
      queryKeys.providerModels(scope, serverId),
      queryKeys.providerPromptCache(scope, serverId),
      queryKeys.providerCompactWindow(scope, serverId),
      queryKeys.agentModels(scope, serverId),
    ])
      void queryClient.invalidateQueries({ queryKey });
    // Each provider has its own variables; the prefix reads every open one again.
    void queryClient.invalidateQueries({ queryKey: queryKeys.providerEnvironment(scope, serverId, "").slice(0, -1) });
  }
  if (event.type === "message-pins-changed") {
    // A pin of the agent changed on another device, by the agent, or by a deleted message: read the list again.
    void queryClient.invalidateQueries({ queryKey: queryKeys.messagePins(scope, serverId, event.agentId) });
  }
  if (event.type === "workflows-changed") {
    void queryClient.invalidateQueries({ queryKey: queryKeys.workflowList(scope, serverId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.workflow(scope, serverId, event.workflowId) });
  }
  if (event.type === "agents-changed") {
    // The access of this member to the agents of a workflow can change, so it can see other workflows.
    void queryClient.invalidateQueries({ queryKey: queryKeys.serverWorkflows(scope, serverId) });
    // The host also sends this event when the roles change, and this client does not get `agent-access-changed`.
    void queryClient.invalidateQueries({ queryKey: queryKeys.serverRoles(scope, serverId) });
    // The admin, host and new-chat settings and the provider account of an agent are not in the agent summary.
    // The host sends this event when one of them changes, so an open settings page reads them again.
    void queryClient.invalidateQueries({
      queryKey: queryKeys.agentInfo(scope, serverId),
      predicate: (query) => AGENT_SETTINGS_PARTS.includes(String(query.queryKey.at(-1))),
    });
  }
}
