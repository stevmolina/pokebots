import {
  MOBILE_CONNECTION_METRICS_ROUTES,
  type MobileConnectionSample,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v1";
import { MOBILE_CONNECTION_METRICS_V2_ROUTES } from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v2";
import { sourceText } from "@pokebots/i18n/source";
import {
  createRemoteConnectionRecovery,
  type RemoteConnectionFailure,
  type RemoteConnectionStage,
  type RemoteRecoveryStatus,
  type RemoteTeamDirectoryClient,
  remoteConnectionFailureDetails,
} from "@pokebots/team-client";
import { sanitizeConnectionRecord } from "@pokebots/team-client/connection-log";
import {
  REMOTE_PEER_LOST_AFTER_MS,
  type RemoteTeamConnectionUpdate,
  type RemoteTeamEvent,
} from "@pokebots/team-client/remote-peer";
import { errorReference } from "@pokebots/user-errors/reference";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { MobileConnectionAnalytics } from "@/features/analytics/connection";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { peekConnectionAttempt } from "@/features/workspace/model/connection-attempt";
import { recordMobileConnection } from "@/features/workspace/model/connection-log-store";
import { connectionFailureReason, connectionMetrics } from "@/features/workspace/model/connection-metrics";
import { FOREGROUND_ATTEMPT_MS, finishForegroundAttempt } from "@/features/workspace/model/connection-waits";
import type { PeerHintCache } from "@/features/workspace/model/peer-hints";
import { QUIET_RESUME_MS, quietDropFromOnline } from "@/features/workspace/model/quiet-window";
import { referencedError } from "@/features/workspace/model/referenced-error";
import { subscribeNetworkMoves } from "@/shared/lib/network-path";
import { RemoteTeamTransport, type RemoteTeamTransportRef } from "./remote-team-transport";

/**
 * A failed attempt or a stop ends the quiet time. The user then sees the reconnect status.
 * The length of that time is `QUIET_RESUME_MS`. A return to the app and a drop from online use it.
 */
function endsQuietResume(status: RemoteRecoveryStatus): boolean {
  return (
    status.phase === "online" ||
    status.phase === "suspended" ||
    status.phase === "cooldown" ||
    (status.phase === "waiting" && status.attempt > 0)
  );
}

export interface ServerConnectionHandle {
  client: RemoteTeamTransportRef;
  refresh(): void;
  /**
   * The phone shows this server from its cache, so the first attempt after the start runs in a quiet
   * time, as a return to the app does. Only once, and only before that attempt ends.
   */
  quietStart(): void;
}

export interface ServerLoadContext {
  isCurrent(): boolean;
  stage: RemoteConnectionStage;
  connectedAt?: number;
  /** Only set by the compatibility read of this attempt. */
  metricsReady?: RemoteConnectionStage;
  /** Which owner report this host accepts. v2 when the host advertises it, otherwise v1. */
  metricsReport?: "v1" | "v2";
  /**
   * The first attempt after a return to the app with an online connection. When the peer kept that
   * connection, its event stream continued, and a check of the path is enough: no full load.
   */
  check: boolean;
}

interface Props {
  hostId: string;
  publicKey: string;
  active: boolean;
  owner: boolean;
  directory: RemoteTeamDirectoryClient;
  /** The connection hints that the phone keeps for each server. */
  peerHints: PeerHintCache | null;
  hasWorkspace(hostId: string): boolean;
  register(hostId: string, handle: ServerConnectionHandle | null): void;
  load(hostId: string, publicKey: string, client: RemoteTeamTransportRef, context: ServerLoadContext): Promise<void>;
  /** `resuming` is true while a return to the app connects again in its quiet time. */
  onStatus(
    hostId: string,
    status: RemoteRecoveryStatus,
    failure: RemoteConnectionFailure | null,
    resuming: boolean,
  ): void;
  onMembershipChanged?(): Promise<void>;
  onTeamEvent(hostId: string, event: RemoteTeamEvent): void;
  /** Signal says that the host is not connected to it, also while this connection is inactive. */
  onHostOffline?(hostId: string): void;
}

/**
 * Each mounted membership owns its transport; selection does not change its lifetime. Memoized: a
 * render of the transport sends its props to its hidden page, so a workspace render must not reach it.
 */
export const ServerConnection = memo(function ServerConnection({
  hostId,
  publicKey,
  active,
  owner,
  directory,
  peerHints,
  hasWorkspace,
  register,
  load,
  onStatus,
  onTeamEvent,
  onMembershipChanged,
  onHostOffline,
}: Props) {
  const onHostOfflineRef = useRef(onHostOffline);
  onHostOfflineRef.current = onHostOffline;
  const [client, setClient] = useState<RemoteTeamTransportRef | null>(null);
  const controller = useRef<ReturnType<typeof createRemoteConnectionRecovery> | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [metrics] = useState(() =>
    owner
      ? connectionMetrics(
          Platform.OS === "ios"
            ? Platform.isPad
              ? "ipad"
              : "iphone"
            : Platform.OS === "android"
              ? "android"
              : "other",
        )
      : null,
  );
  // offline() records the loss synchronously, independently of a pending connection attempt.
  const interruption = useRef<MobileConnectionSample["reason"] | null>(null);
  const generation = useRef(0);
  const foregroundDeadline = useRef<number | null>(null);
  const [analytics] = useState(() => new MobileConnectionAnalytics(mobileAnalytics));
  const membershipRefreshPending = useRef(false);
  /** When this connection last became inactive, such as when the app went to the background. */
  const inactiveSince = useRef<number | null>(null);
  const lastStatus = useRef<{ status: RemoteRecoveryStatus; failure: RemoteConnectionFailure | null } | null>(null);
  const resuming = useRef(false);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Set when the connection becomes inactive online, or in its quiet return. */
  const resumeOnReturn = useRef(false);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  /** Shows the status that the quiet time held back, such as an attempt that still connects. */
  const endResume = useCallback(() => {
    clearTimeout(resumeTimer.current);
    resumeTimer.current = undefined;
    if (!resuming.current) return;
    resuming.current = false;
    const last = lastStatus.current;
    if (last && last.status.phase !== "online") onStatusRef.current(hostId, last.status, last.failure, false);
  }, [hostId]);
  useEffect(() => () => clearTimeout(resumeTimer.current), []);
  const quietStartUsed = useRef(false);
  const quietStart = useCallback(() => {
    const last = lastStatus.current;
    if (quietStartUsed.current || !activeRef.current || resuming.current || inactiveSince.current !== null) return;
    quietStartUsed.current = true;
    if (last && (last.status.phase !== "connecting" || last.status.attempt > 1)) return;
    resuming.current = true;
    resumeTimer.current = setTimeout(endResume, QUIET_RESUME_MS);
    if (last) onStatusRef.current(hostId, last.status, last.failure, true);
  }, [hostId, endResume]);
  const attach = useCallback((value: RemoteTeamTransportRef | null) => setClient(value), []);
  const onMembershipChangedRef = useRef(onMembershipChanged);
  onMembershipChangedRef.current = onMembershipChanged;
  const handleNetworkRestored = useCallback(() => {
    supportLog.add("info", "connection", `${hostId} network restored`);
    controller.current?.networkRestored();
  }, [hostId]);
  // A move to another network can leave the path and the Signal socket open with no data. The peer
  // renews them at once, and its `onNetworkRestored` ends a wait of the recovery.
  // A move seen before the app is active again, such as in the read at the return, waits for the return.
  const networkMoved = useRef(false);
  const clientRef = useRef(client);
  clientRef.current = client;
  useEffect(() => {
    if (!client) return;
    return subscribeNetworkMoves(() => {
      supportLog.add("info", "connection", `${hostId} network changed${activeRef.current ? "" : " while inactive"}`);
      if (activeRef.current) client.networkChanged();
      else networkMoved.current = true;
    });
  }, [client, hostId]);
  /** From the last online update: after this long in the background, the host has dropped the connection. */
  const lostAfterMs = useRef(REMOTE_PEER_LOST_AFTER_MS);
  const handleConnectionUpdate = useCallback(
    (update: RemoteTeamConnectionUpdate) => {
      if (update.hostId !== hostId) return;
      supportLog.add(
        update.state === "offline" ? "warn" : "info",
        "connection",
        `${hostId} ${update.state}${update.code ? ` (${update.code})` : ""}${update.message ? `: ${update.message}` : ""}${update.reference ? ` [${update.reference}]` : ""}${update.hostOffline ? ", host not on Signal" : ""}${update.resync ? ", resync" : ""}`,
      );
      if (update.hostOffline) onHostOfflineRef.current?.(hostId);
      if (update.state === "online" && update.lostAfterMs !== undefined) lostAfterMs.current = update.lostAfterMs;
      if (update.state === "offline") {
        if (activeRef.current) analytics.lost();
        if (update.code === "session_revoked") {
          if (activeRef.current) void onMembershipChangedRef.current?.().catch(() => undefined);
          else membershipRefreshPending.current = true;
        }
        const error = referencedError(update.message ?? sourceText("error.remote.desktopOffline"), update.reference);
        if (update.code === "protocol_error") controller.current?.suspend(error);
        else {
          const reason = connectionFailureReason(error);
          interruption.current = update.code ?? (reason === "failed" ? "transport_lost" : reason);
          controller.current?.offline(error);
          interruption.current = null;
        }
      }
      if (update.resync) controller.current?.refresh();
    },
    [hostId, analytics],
  );

  useEffect(() => {
    if (!client) return;
    let disposed = false;
    let cachedAtAttemptStart = false;
    let foregroundReturn = false;
    let failureReason: MobileConnectionSample["reason"] = "failed";
    let failure: RemoteConnectionFailure | null = null;
    let loggedStatus = "";
    let context: ServerLoadContext = { stage: "connection", isCurrent: () => false, check: false };
    const recovery = createRemoteConnectionRecovery(
      (check) => {
        const attempt = ++generation.current;
        context = {
          stage: "connection",
          isCurrent: () => !disposed && activeRef.current && attempt === generation.current,
          check,
        };
        const finish = analytics.attempt();
        const initiatingContext = context;
        const started = Date.now();
        supportLog.add("info", "connection", `${hostId} attempt ${attempt} started${check ? ", check" : ""}`);
        cachedAtAttemptStart = hasWorkspace(hostId);
        failureReason = "failed";
        foregroundReturn = foregroundDeadline.current !== null;
        const loading = load(hostId, publicKey, client, initiatingContext);
        const expiresAt = foregroundDeadline.current;
        if (!check) foregroundDeadline.current = null;
        const bounded =
          expiresAt === null
            ? loading
            : finishForegroundAttempt(
                loading,
                expiresAt,
                initiatingContext.isCurrent,
                () => {
                  failureReason = "foreground_timeout";
                  foregroundDeadline.current = null;
                  generation.current += 1;
                  // Cancel the bridge commands and close the old peer before retrying.
                  void client.disconnect().catch(() => undefined);
                },
                () => initiatingContext.connectedAt,
              );
        return bounded.then(
          () => {
            if (initiatingContext.isCurrent() && foregroundDeadline.current === expiresAt)
              foregroundDeadline.current = null;
            if (initiatingContext.isCurrent()) finish("succeeded", initiatingContext.stage);
            supportLog.add("info", "connection", `${hostId} attempt ${attempt} loaded (${Date.now() - started} ms)`);
          },
          (error) => {
            if (initiatingContext.isCurrent()) {
              // A failed check of a kept connection starts a fresh connection. Its own
              // deadline must not have elapsed while we waited for the check.
              if (check && expiresAt !== null && foregroundDeadline.current === expiresAt)
                foregroundDeadline.current = Date.now() + FOREGROUND_ATTEMPT_MS;
              failureReason = connectionFailureReason(error);
              finish("failed", initiatingContext.stage);
            }
            const reference = errorReference(error);
            supportLog.add(
              "warn",
              "connection",
              `${hostId} attempt ${attempt} failed at ${initiatingContext.stage} (${Date.now() - started} ms): ${supportLogValue(error)}${reference ? ` [${reference}]` : ""}`,
            );
            throw error;
          },
        );
      },
      (error) => {
        failure = remoteConnectionFailureDetails(context.stage, error);
      },
      (status) => {
        if (disposed) return;
        // The status repeats each second for its countdown. Log only a new phase or attempt.
        const logged = `${status.phase}:${status.attempt}`;
        if (logged !== loggedStatus) {
          loggedStatus = logged;
          supportLog.add(
            "info",
            "connection",
            `${hostId} recovery ${status.phase}, attempt ${status.attempt}${status.phase !== "connecting" && status.remainingSeconds ? `, retry in ${status.remainingSeconds} s` : ""}`,
          );
        }
        if (status.phase === "online") failure = null;
        // A short drop uses the same quiet window as a return to the app. The outbox still sends
        // when the state is online. The line under a queued message follows this window.
        if (!resuming.current && quietDropFromOnline(lastStatus.current?.status.phase, status.phase)) {
          resuming.current = true;
          clearTimeout(resumeTimer.current);
          resumeTimer.current = setTimeout(endResume, QUIET_RESUME_MS);
        }
        if (resuming.current && endsQuietResume(status)) {
          clearTimeout(resumeTimer.current);
          resumeTimer.current = undefined;
          resuming.current = false;
        }
        lastStatus.current = { status, failure };
        onStatus(hostId, status, failure, resuming.current);
        // Recovery emits the successful record before this status. No report is on the load path.
        if (status.phase === "online" && context.metricsReady && context.isCurrent()) {
          const version = context.metricsReport ?? "v1";
          void metrics?.flush(async (report) => {
            const route =
              version === "v2" ? MOBILE_CONNECTION_METRICS_V2_ROUTES.report : MOBILE_CONNECTION_METRICS_ROUTES.report;
            await client.fetchRaw("POST", route, report);
          }, version);
        }
      },
      undefined,
      true,
      {
        client: "mobile",
        serverId: hostId,
        onRecord: (record) => {
          const facts = peekConnectionAttempt(hostId);
          const merged =
            sanitizeConnectionRecord({
              ...record,
              stagesMs: { ...facts.stagesMs, ...record.stagesMs },
              ...(facts.peer ? { peer: facts.peer } : {}),
              ...(facts.freshRetry ? { freshRetry: true, rescued: facts.rescued } : {}),
            }) ?? record;
          const sample =
            merged.result === "online"
              ? { ...merged, blocked: !cachedAtAttemptStart, cached: cachedAtAttemptStart }
              : merged;
          recordMobileConnection(sample);
          if (!metrics || disposed) return;
          const reportFacts = {
            stagesMs: sample.stagesMs,
            ...(sample.peer ? { peer: sample.peer } : {}),
            ...(sample.freshRetry ? { freshRetry: true, rescued: sample.rescued === true } : {}),
          };
          if (interruption.current) {
            metrics.record(
              sample,
              "connection",
              interruption.current,
              interruption.current === "resume_reset",
              reportFacts,
            );
            return;
          }
          const reason =
            record.result === "online" ? "ready" : record.result === "failed" ? failureReason : "background";
          metrics.record(sample, context.metricsReady ?? context.stage, reason, foregroundReturn, reportFacts);
        },
        stagesMs: () => peekConnectionAttempt(hostId).stagesMs,
        trigger: () =>
          (interruption.current ? interruption.current === "resume_reset" : foregroundReturn)
            ? "foreground_return"
            : "unknown",
        blocked: () => activeRef.current && !hasWorkspace(hostId),
        cached: () => activeRef.current && hasWorkspace(hostId),
      },
    );
    controller.current = recovery;
    register(hostId, { client, refresh: () => recovery.refresh(), quietStart });
    recovery.setActive(activeRef.current);
    return () => {
      disposed = true;
      generation.current += 1;
      recovery.dispose();
      controller.current = null;
      register(hostId, null);
    };
  }, [client, hostId, publicKey, register, load, onStatus, analytics, quietStart, hasWorkspace, endResume, metrics]);

  useEffect(() => {
    const returned = active && inactiveSince.current !== null;
    if (!active) {
      generation.current += 1;
      analytics.background();
      inactiveSince.current ??= Date.now();
      // The workspace keeps the server as the user left it. The next return starts a new quiet time.
      resumeOnReturn.current ||= resuming.current || lastStatus.current?.status.phase === "online";
      clearTimeout(resumeTimer.current);
      resumeTimer.current = undefined;
      resuming.current = false;
    } else if (inactiveSince.current !== null) {
      foregroundDeadline.current = Date.now() + FOREGROUND_ATTEMPT_MS;
      // Set before the controller starts the attempt, so its first status is already quiet.
      if (resumeOnReturn.current) {
        resumeOnReturn.current = false;
        resuming.current = true;
        resumeTimer.current = setTimeout(endResume, QUIET_RESUME_MS);
        // An attempt that still runs from the last visit sends no new status, so repeat the last one.
        const last = lastStatus.current;
        if (last && last.status.phase !== "online") onStatusRef.current(hostId, last.status, last.failure, true);
      }
      // After this long the peer replaces its connection when it becomes active, so the first attempt
      // shows that it connects instead of an online server whose requests fail. In the quiet time
      // the server still shows online, and its requests wait for the new connection.
      if (Date.now() - inactiveSince.current >= lostAfterMs.current) {
        interruption.current = "resume_reset";
        controller.current?.offline();
        interruption.current = null;
      }
      inactiveSince.current = null;
    }
    controller.current?.setActive(active);
    // After the peer knows that it is active: the transport sends that in its own effect, which runs first.
    if (active && networkMoved.current) {
      networkMoved.current = false;
      clientRef.current?.networkChanged();
    }
    // The user opened the app to use this server. A wait from before, such as the cooldown after five
    // failed attempts, does not continue: one attempt starts now, and a failure starts the backoff again.
    const phase = lastStatus.current?.status.phase;
    if (returned && (phase === "waiting" || phase === "cooldown")) controller.current?.refresh();
    if (active && membershipRefreshPending.current) {
      membershipRefreshPending.current = false;
      void onMembershipChanged?.().catch(() => undefined);
    }
  }, [active, hostId, onMembershipChanged, analytics, endResume]);

  return (
    <RemoteTeamTransport
      ref={attach}
      hostId={hostId}
      active={active}
      directory={directory}
      peerHints={peerHints}
      onMembershipChanged={onMembershipChanged}
      onNetworkRestored={handleNetworkRestored}
      onTeamEvent={onTeamEvent}
      onConnectionUpdate={handleConnectionUpdate}
    />
  );
});
