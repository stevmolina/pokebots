import type { MobileTextKey, MobileTranslate } from "@pokebots/i18n/mobile";
import {
  type RemoteConnectionFailure,
  type RemoteRecoveryStatus,
  type RemoteTeamHost,
  remoteRecoveryMessage,
} from "@pokebots/team-client";
import { serverAccent } from "./server-order";
import type { MobileServer, MobileServerState } from "./workspace-types";

const LABELS = {
  unknown: "mobile.workspace.status.notConnected",
  connecting: "common.connecting",
  online: "mobile.workspace.status.online",
  offline: "mobile.workspace.status.offline",
  error: "mobile.workspace.status.error",
} as const satisfies Record<MobileServerState, MobileTextKey>;

/**
 * What the screens show: online, also while a return to the app connects again quietly. Actions
 * can use it too, because a request then waits for the connection. Code that needs the live
 * connection itself, such as the outbox or the browser view, reads `state`.
 */
export function showsOnline(server: Pick<MobileServer, "state" | "resuming"> | undefined): boolean {
  return server?.state === "online" || server?.resuming === true;
}

/**
 * Whether a chat shows the connection line under it. Not while the app opens its first connection, and
 * not during a quiet resume: those count as online. A usable chat changes only the line's text.
 */
export function showsConnectionStatus(
  server: Pick<MobileServer, "state" | "resuming" | "initialConnectionPending"> | undefined,
): server is NonNullable<typeof server> {
  return server !== undefined && !server.initialConnectionPending && !showsOnline(server);
}

/** Only a planned transport interruption gets the update label. */
export function showsPlannedRestart(server: MobileServer): boolean {
  const reference = server.connectionFailure?.reference;
  const away =
    !server.connectionFailure ||
    reference === "signal/host_unavailable" ||
    reference === "transport/connect_failed" ||
    reference === "http/503/remote_disconnected" ||
    Boolean(reference?.startsWith("network/"));
  return (
    server.hostRestart?.state === "restarting" &&
    server.state !== "error" &&
    server.recoveryStatus?.phase !== "suspended" &&
    away
  );
}

/** Chat actions can wait for an active recovery. A suspended recovery needs user action first. */
export function canUseChatActions(server: Pick<MobileServer, "state"> | undefined, writable: boolean): boolean {
  return writable && server !== undefined && server.state !== "error";
}

/**
 * A server that the app tries again, in an attempt or in the wait before the next one. Only a host that
 * Signal says is not connected is offline: a slow or failed attempt can have another cause.
 */
function showsReconnecting(
  server: Pick<MobileServer, "state" | "initialConnectionPending" | "resuming" | "hostOffline">,
): boolean {
  if (showsOnline(server) || server.hostOffline) return false;
  return server.state === "offline" || (server.state === "connecting" && !server.initialConnectionPending);
}

/**
 * A server that the machine lists show as offline: Signal says that its host is not connected, or no
 * retry can fix its connection. Each other server that is not online connects or tries again. A
 * server that the phone does not list is not offline: its pictures stay full color.
 */
export function showsOffline(server: Pick<MobileServer, "state" | "resuming" | "hostOffline"> | undefined): boolean {
  return server !== undefined && !showsOnline(server) && (server.hostOffline === true || server.state === "error");
}

/**
 * Whether the sidebar header shows the connection line. Only when the server is really unreachable:
 * Signal says its host is not connected, or the recovery gave up and waits for the user. A reconnect
 * in progress stays quiet there, even after the quiet resume ends; the chat line still shows it
 * after a real drop.
 */
export function showsHeaderConnectionStatus(
  server: Pick<MobileServer, "state" | "resuming" | "initialConnectionPending" | "hostOffline"> | undefined,
): server is NonNullable<typeof server> {
  return showsConnectionStatus(server) && showsOffline(server);
}

export function serverStatusLabel(
  server: Pick<MobileServer, "state" | "initialConnectionPending" | "resuming" | "hostOffline">,
  t: MobileTranslate,
): string {
  if (showsOnline(server)) return t(LABELS.online);
  if (showsReconnecting(server)) return t("mobile.workspace.status.reconnecting");
  if (server.hostOffline && server.state !== "error") return t(LABELS.offline);
  return t(LABELS[server.state]);
}

export function applyServerRecovery(
  server: MobileServer,
  status: RemoteRecoveryStatus,
  failure: string | null,
  details: RemoteConnectionFailure | null = null,
  resuming = false,
): MobileServer {
  const state: MobileServerState =
    status.phase === "online"
      ? "online"
      : status.phase === "connecting"
        ? "connecting"
        : status.phase === "suspended"
          ? "error"
          : "offline";
  return {
    ...server,
    state,
    connectionMessage: remoteRecoveryMessage(status, failure),
    connectionFailure: status.phase === "online" ? null : details,
    recoveryStatus: status,
    resuming: resuming && state !== "online",
    initialConnectionPending: server.initialConnectionPending && state === "connecting",
    // Signal says it again while the host stays away. A connection that works ends it.
    hostOffline: server.hostOffline === true && state !== "online",
  };
}

/** True when `next` differs from `server` only in the recovery countdown. */
export function sameServerRecovery(server: MobileServer, next: MobileServer): boolean {
  const previous = server.recoveryStatus;
  const status = next.recoveryStatus;
  return (
    previous?.phase === status?.phase &&
    previous?.attempt === status?.attempt &&
    server.state === next.state &&
    server.resuming === next.resuming &&
    Boolean(server.hostOffline) === Boolean(next.hostOffline) &&
    server.initialConnectionPending === next.initialConnectionPending &&
    server.connectionFailure?.message === next.connectionFailure?.message &&
    server.connectionFailure?.reference === next.connectionFailure?.reference
  );
}

/** A lost connection reports attempt 0 while its first attempt is due; show that attempt. */
export function recoveryAttempt(status: RemoteRecoveryStatus): number {
  return Math.max(1, status.attempt);
}

/**
 * Seconds for the reconnect countdown, or null to hide it. Connecting shows the wait that follows a
 * failure. A lost connection reports zero before its first attempt starts, with no wait to show.
 */
export function recoveryCountdown(status: RemoteRecoveryStatus): number | null {
  return status.remainingSeconds > 0 ? status.remainingSeconds : null;
}

export function serverKind(hostId: string, pairedHostId: string | undefined): MobileServer["kind"] {
  return hostId === pairedHostId ? "local" : "remote";
}

/** The server of a directory host. A server that is already listed keeps its connection state. */
export function serverFromHost(
  host: RemoteTeamHost,
  kind: MobileServer["kind"],
  previous?: MobileServer,
): MobileServer {
  return {
    id: host.hostId,
    name: host.name,
    logoKey: host.logoKey,
    // A connected host sends its look at connect and after each change, so that look is current.
    // The account copy can be older, and an older account server sends none.
    ...(previous?.appearance !== undefined && (host.appearance === undefined || previous.state === "online")
      ? { appearance: previous.appearance }
      : host.appearance === undefined
        ? {}
        : { appearance: host.appearance }),
    kind,
    state: previous?.state ?? "unknown",
    initialConnectionPending: previous?.initialConnectionPending ?? true,
    connectionMessage: previous?.connectionMessage ?? null,
    hostRestart: previous?.hostRestart ?? null,
    ...(previous?.connectionFailure !== undefined ? { connectionFailure: previous.connectionFailure } : {}),
    ...(previous?.recoveryStatus !== undefined ? { recoveryStatus: previous.recoveryStatus } : {}),
    ...(previous?.resuming !== undefined ? { resuming: previous.resuming } : {}),
    ...(previous?.hostOffline ? { hostOffline: true } : {}),
    address: null,
    accent: serverAccent(host.hostId),
    // The directory gives the key that this app trusts: the pinned key, or the new key of a signed
    // handover. A changed key connects again with it.
    publicKey: host.devicePublicKey,
    membershipId: host.membershipId,
    role: host.role,
    ...(host.memberLimit === undefined ? {} : { memberLimit: host.memberLimit }),
    ...(host.hosted === undefined ? {} : { hosted: host.hosted }),
    ...(host.storageGb === undefined ? {} : { storageGb: host.storageGb }),
    ...(host.restartAvailable === undefined ? {} : { restartAvailable: host.restartAvailable }),
    ...(host.keyChangedAt === undefined ? {} : { keyChangedAt: host.keyChangedAt }),
  };
}
