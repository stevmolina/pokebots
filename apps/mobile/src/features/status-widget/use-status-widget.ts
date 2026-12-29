import { redactText } from "@pokebots/logging";
import { useCallback, useEffect, useRef } from "react";
import {
  effectiveServerNotificationSetting,
  useSyncedNotificationLevels,
} from "@/features/settings/model/notification-levels";
import { showsInLiveActivity, usePushNotificationPreference } from "@/features/settings/model/push-notifications";
import type { LiveWorkspaceState, LiveWorkspaceStore } from "@/features/workspace/model/live-workspace-store";
import { clearedStatusWidget, statusWidgetPrefix, statusWidgetText } from "./model/status-widget-copy";
import {
  buildStatusWidget,
  type StatusWidgetActivity,
  type StatusWidgetAgent,
  type StatusWidgetApproval,
  type StatusWidgetBridge,
  type StatusWidgetServer,
} from "./model/status-widget-state";
import { clearStatusWidget, statusWidget } from "./status-widget";

const PUBLISH_DELAY_MS = 200;

interface StatusWidgetSource {
  servers: readonly StatusWidgetServer[];
  agents: readonly StatusWidgetAgent[];
  liveState: LiveWorkspaceStore;
}

/** Writes the widget from the live workspace. A subscription, so a host event does not re-render the tree. */
export function useStatusWidget({ servers, agents, liveState }: StatusWidgetSource): void {
  const serversRef = useRef(servers);
  const agentsRef = useRef(agents);
  serversRef.current = servers;
  agentsRef.current = agents;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bridge = useRef<StatusWidgetBridge | null | undefined>(undefined);

  const open = useCallback(() => {
    if (bridge.current === undefined) bridge.current = statusWidget(clearedStatusWidget());
    return bridge.current;
  }, []);

  const publish = useCallback(() => {
    const current = open();
    if (!current) return;
    const text = statusWidgetText();
    const prefix = statusWidgetPrefix();
    const empty = clearedStatusWidget();
    const preference = usePushNotificationPreference.getState();
    if (!preference.ready) {
      current.clear(empty);
      return;
    }
    const synced = useSyncedNotificationLevels.getState().servers;
    const hidden = new Set(
      serversRef.current
        .filter((server) => {
          const setting = effectiveServerNotificationSetting(preference, synced[server.id], server.id);
          return !showsInLiveActivity(setting, Date.now());
        })
        .map((server) => server.id),
    );
    const state = liveState.get();
    current.update(
      buildStatusWidget({
        servers: serversRef.current,
        agents: agentsRef.current,
        hiddenServerIds: hidden,
        preview: preference.enabled && preference.preview,
        unreadAgentIds: state.unreadAgentIds,
        unreadCounts: state.unreadCounts,
        activityByServer: widgetActivity(state),
        approvalRequests: widgetApprovals(state),
        redact: redactText,
        text,
        urlPrefix: prefix,
      }),
    );
  }, [liveState, open]);

  const schedule = useCallback(() => {
    if (!open()) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      publish();
    }, PUBLISH_DELAY_MS);
  }, [open, publish]);

  useEffect(() => {
    serversRef.current = servers;
    agentsRef.current = agents;
    schedule();
  }, [servers, agents, schedule]);

  useEffect(() => {
    if (!open()) return;
    publish();
    const stopLive = liveState.subscribe(schedule);
    const stopPreference = usePushNotificationPreference.subscribe(schedule);
    const stopLevels = useSyncedNotificationLevels.subscribe(schedule);
    return () => {
      stopLive();
      stopPreference();
      stopLevels();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // Sign-out remounts the workspace. This drops the extension's copy before the next account.
      clearStatusWidget();
    };
  }, [liveState, open, publish, schedule]);
}

function widgetActivity(state: LiveWorkspaceState): Record<string, Record<string, StatusWidgetActivity>> {
  const next: Record<string, Record<string, StatusWidgetActivity>> = {};
  for (const [serverId, activities] of Object.entries(state.activityByServer)) {
    const agents: Record<string, StatusWidgetActivity> = {};
    for (const [agentId, activity] of Object.entries(activities)) {
      agents[agentId] = {
        phase: activity.phase,
        detail: activity.detail,
        activity: activity.activity,
        threadId: activity.threadId,
      };
    }
    next[serverId] = agents;
  }
  return next;
}

function widgetApprovals(state: LiveWorkspaceState): Record<string, StatusWidgetApproval[]> {
  const next: Record<string, StatusWidgetApproval[]> = {};
  for (const [serverId, requests] of Object.entries(state.approvalRequests)) {
    next[serverId] = requests.map((approval) => ({
      agentId: approval.agentId,
      threadId: approval.threadId,
      command: approval.command,
      reason: approval.reason,
    }));
  }
  return next;
}
