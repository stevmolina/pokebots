import { redactText } from "@pokebots/logging";
import { useCallback, useEffect, useRef } from "react";
import { useAppLock } from "@/features/app-lock/model/app-lock";
import { appLockEnabled } from "@/features/app-lock/model/app-lock-storage";
import type { MobileChannelStore } from "@/features/channels/model/channel-store";
import {
  effectiveServerNotificationSetting,
  useSyncedNotificationLevels,
} from "@/features/settings/model/notification-levels";
import {
  mutedUntil,
  showsInLiveActivity,
  usePushNotificationPreference,
} from "@/features/settings/model/push-notifications";
import type { LiveWorkspaceStore } from "@/features/workspace/model/live-workspace-store";
import { clearedStatusWidget, statusWidgetPrefix, statusWidgetText } from "./model/status-widget-copy";
import {
  buildStatusWidget,
  type StatusWidgetAgent,
  type StatusWidgetBridge,
  type StatusWidgetServer,
} from "./model/status-widget-state";
import { clearStatusWidget, statusWidget } from "./status-widget";

const PUBLISH_DELAY_MS = 200;

interface StatusWidgetSource {
  servers: readonly StatusWidgetServer[];
  agents: readonly StatusWidgetAgent[];
  liveState: LiveWorkspaceStore;
  channelStore: MobileChannelStore;
}

/** Writes the widget from the live workspace. A subscription, so a host event does not re-render the tree. */
export function useStatusWidget({ servers, agents, liveState, channelStore }: StatusWidgetSource): void {
  const serversRef = useRef(servers);
  const agentsRef = useRef(agents);
  serversRef.current = servers;
  agentsRef.current = agents;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const muteEnd = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bridge = useRef<StatusWidgetBridge | null | undefined>(undefined);

  const open = useCallback(() => {
    if (bridge.current === undefined) bridge.current = statusWidget(clearedStatusWidget());
    return bridge.current;
  }, []);

  const publish = useCallback(
    function publishWidget() {
      if (muteEnd.current) clearTimeout(muteEnd.current);
      muteEnd.current = null;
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
      const now = Date.now();
      const hidden = new Set<string>();
      let earliest = Number.POSITIVE_INFINITY;
      for (const { id } of serversRef.current) {
        const setting = effectiveServerNotificationSetting(preference, synced[id], id);
        if (!showsInLiveActivity(setting, now)) hidden.add(id);
        earliest = Math.min(earliest, mutedUntil(setting, now) ?? Number.POSITIVE_INFINITY);
      }
      if (Number.isFinite(earliest)) {
        muteEnd.current = setTimeout(publishWidget, Math.min(earliest - now, 2_147_483_647));
      }
      const lock = useAppLock.getState();
      const agents = agentsRef.current.map((agent) => {
        const levels = synced[agent.serverId];
        const level =
          levels?.agents.find((entry) => entry.agentId === agent.id)?.level ??
          effectiveServerNotificationSetting(preference, levels, agent.serverId).level;
        return {
          ...agent,
          notifications: agent.notifications !== false && level !== "nothing",
          approvalsOnly: level === "needs-me",
        };
      });
      const state = liveState.get();
      current.update(
        buildStatusWidget({
          servers: serversRef.current,
          agents,
          hiddenServerIds: hidden,
          preview: preference.enabled && preference.preview && lock.status === "ready" && !appLockEnabled(lock.config),
          channels: serversRef.current.flatMap(({ id }) => {
            if (hidden.has(id) || effectiveServerNotificationSetting(preference, synced[id], id).level !== "all")
              return [];
            return (channelStore.peek(id)?.channels ?? [])
              .filter((channel) => {
                if (channel.archived || !channel.unreadCount) return false;
                const author = channel.lastMessage?.author;
                if (author?.kind !== "agent") return true;
                const agent = agents.find((item) => item.id === author.id && item.serverId === id);
                return agent?.notifications && !agent.approvalsOnly;
              })
              .map(({ id: channelId, name, unreadCount }) => ({ serverId: id, id: channelId, name, unreadCount }));
          }),
          unreadAgentIds: state.unreadAgentIds,
          unreadCounts: state.unreadCounts,
          activityByServer: state.activityByServer,
          approvalRequests: state.approvalRequests,
          redact: redactText,
          text,
          urlPrefix: prefix,
        }),
      );
    },
    [liveState, open, channelStore],
  );

  const schedule = useCallback(() => {
    if (!open()) return;
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      publish();
    }, PUBLISH_DELAY_MS);
  }, [open, publish]);

  useEffect(() => {
    serversRef.current = servers;
    agentsRef.current = agents;
    publish();
  }, [servers, agents, publish]);

  useEffect(() => {
    if (!open()) return;
    const stops = servers.map(({ id }) => channelStore.subscribe(id, schedule));
    return () => {
      for (const stop of stops) stop();
    };
  }, [servers, channelStore, open, schedule]);

  useEffect(() => {
    if (!open()) return;
    const stopLive = liveState.subscribe(schedule);
    const stopPreference = usePushNotificationPreference.subscribe(publish);
    const stopLevels = useSyncedNotificationLevels.subscribe(publish);
    const stopLock = useAppLock.subscribe(publish);
    return () => {
      if (muteEnd.current) clearTimeout(muteEnd.current);
      muteEnd.current = null;
      stopLock();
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
