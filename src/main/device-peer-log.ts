import { createHash } from "node:crypto";
import { createPokebotsLogger } from "@pokebots/logging";

/**
 * Host log lines for one device peer (a phone, web or desktop client). The id is a short hash.
 * The lines never include a ticket, token, key, SDP, ICE credential, address, account id or email.
 */

const logger = createPokebotsLogger("device-peer");

export const DEVICE_PEER_CLOSE_REASONS = [
  "remote-close",
  "channel-error",
  "ice-failed",
  "path-lost-grace",
  "ice-restart-limit",
  "signal-replaced",
  "signal-refused",
  "connection-closed",
  "host-shutdown",
  "auth-failed",
  "unknown",
] as const;
export type DevicePeerCloseReason = (typeof DEVICE_PEER_CLOSE_REASONS)[number];

export const DEVICE_PEER_STAGES = ["signal", "offer", "ice", "channels", "auth"] as const;
type DevicePeerStage = (typeof DEVICE_PEER_STAGES)[number];

export const DEVICE_PEER_CANDIDATES = ["host", "srflx", "relay", "prflx", "unknown"] as const;
type DevicePeerCandidate = (typeof DEVICE_PEER_CANDIDATES)[number];

export const DEVICE_PEER_CLIENTS = ["desktop", "web", "mobile"] as const;
type DevicePeerClient = (typeof DEVICE_PEER_CLIENTS)[number];

export const DEVICE_PEER_ICE_STATES = [
  "new",
  "checking",
  "connected",
  "completed",
  "disconnected",
  "failed",
  "closed",
] as const;
export const DEVICE_PEER_CONNECTION_STATES = [
  "new",
  "connecting",
  "connected",
  "disconnected",
  "failed",
  "closed",
] as const;
export const DEVICE_PEER_TRIGGERS = ["disconnected", "failed", "ice-restart"] as const;

const MAX_MS = 86_400_000;

export interface DevicePeerNotice {
  peerId: string;
  deviceEvent: "channels" | "recovery" | "closed";
  reason?: DevicePeerCloseReason;
  stage?: DevicePeerStage;
  durationMs?: number;
  msSinceOffer?: number;
  iceRestarts?: number;
  iceState?: (typeof DEVICE_PEER_ICE_STATES)[number];
  connectionState?: (typeof DEVICE_PEER_CONNECTION_STATES)[number];
  localCandidate?: DevicePeerCandidate;
  remoteCandidate?: DevicePeerCandidate;
  trigger?: (typeof DEVICE_PEER_TRIGGERS)[number];
  client?: DevicePeerClient;
}

// Only host code can set this field. Never derive it from an exception or a client frame.
export type DevicePeerAuthStep =
  | "missing-incoming"
  | "missing-binding"
  | "missing-verifier"
  | "overlapping-init"
  | "verify-ticket"
  | "connection-changed"
  | "match-claims"
  | "verify-proof"
  | "send-challenge"
  | "check-completion"
  | "open-session"
  | "session-expired"
  | "send-confirmation"
  | "unexpected-frame";

interface Attempt {
  peer?: string;
  startedAt: number;
  channelsAt: number | null;
  msSinceOffer: number | null;
  authenticatedAt: number | null;
  connectedLogged: boolean;
  authStep?: DevicePeerAuthStep;
  iceRestarts: number;
  iceState?: (typeof DEVICE_PEER_ICE_STATES)[number];
  connectionState?: (typeof DEVICE_PEER_CONNECTION_STATES)[number];
  localCandidate?: DevicePeerCandidate;
  remoteCandidate?: DevicePeerCandidate;
  client?: DevicePeerClient;
}

const attempts = new Map<string, Attempt>();

/** Eight hex characters from SHA-256. The raw peer id stays out of the log. */
export function shortDevicePeerId(peerId: string): string {
  return createHash("sha256").update(peerId).digest("hex").slice(0, 8);
}

function attempt(peerId: string): Attempt {
  let current = attempts.get(peerId);
  if (!current) {
    current = {
      startedAt: Date.now(),
      channelsAt: null,
      msSinceOffer: null,
      authenticatedAt: null,
      connectedLogged: false,
      iceRestarts: 0,
    };
    attempts.set(peerId, current);
  }
  return current;
}

function clampMs(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.min(MAX_MS, Math.max(0, Math.round(value)));
}

function openDevicePeers(): number {
  return [...attempts.values()].filter((current) => current.authenticatedAt !== null).length;
}

function applyFacts(current: Attempt, notice: DevicePeerNotice): void {
  const duration = clampMs(notice.msSinceOffer);
  if (duration !== undefined) current.msSinceOffer = duration;
  if (notice.iceRestarts !== undefined && Number.isSafeInteger(notice.iceRestarts) && notice.iceRestarts >= 0)
    current.iceRestarts = Math.min(notice.iceRestarts, 999);
  if (notice.iceState) current.iceState = notice.iceState;
  if (notice.connectionState) current.connectionState = notice.connectionState;
  if (notice.localCandidate) current.localCandidate = notice.localCandidate;
  if (notice.remoteCandidate) current.remoteCandidate = notice.remoteCandidate;
  if (notice.client) current.client = notice.client;
}

/** Signal gives both ends this id. The host's local peer id is a separate UUID. */
export function noteDevicePeerConnection(peerId: string, connectionId: string): void {
  attempt(peerId).peer = shortDevicePeerId(connectionId);
}

/** A notice from the hidden host window. The bridge has already checked the enums. */
export function applyDevicePeerNotice(notice: DevicePeerNotice): void {
  if (!notice.peerId) return;
  const current = attempt(notice.peerId);
  applyFacts(current, notice);
  if (notice.deviceEvent === "channels") {
    if (current.channelsAt === null) current.channelsAt = Date.now();
    return;
  }
  if (notice.deviceEvent === "recovery") {
    logger.warn("A device peer started ICE recovery.", {
      id: shortDevicePeerId(notice.peerId),
      trigger: notice.trigger ?? notice.connectionState ?? "unknown",
    });
    return;
  }
  finish(notice.peerId, current, notice);
}

/** The device finished the host handshake. One connected line per peer. */
export function noteDevicePeerAuthenticated(peerId: string): void {
  const current = attempt(peerId);
  if (current.connectedLogged) return;
  current.authenticatedAt = Date.now();
  current.connectedLogged = true;
  const sinceChannels = current.channelsAt === null ? 0 : Date.now() - current.channelsAt;
  const msToConnected = current.msSinceOffer === null ? undefined : clampMs(current.msSinceOffer + sinceChannels);
  logger.info("A device peer connected.", {
    id: shortDevicePeerId(peerId),
    ...(current.peer ? { peer: current.peer } : {}),
    ...(current.client ? { client: current.client } : {}),
    ...(msToConnected === undefined ? {} : { msToConnected }),
    ...(current.localCandidate ? { localCandidate: current.localCandidate } : {}),
    ...(current.remoteCandidate ? { remoteCandidate: current.remoteCandidate } : {}),
    openDevicePeers: openDevicePeers(),
  });
}

/** Keep the first failed check if more frames arrive during teardown. */
export function noteDevicePeerAuthFailed(peerId: string, step: DevicePeerAuthStep): void {
  attempt(peerId).authStep ??= step;
}

function finish(peerId: string, current: Attempt, notice: DevicePeerNotice): void {
  const id = shortDevicePeerId(peerId);
  const auth = current.authStep ? { authStep: current.authStep } : {};
  if (current.authenticatedAt === null) {
    logger.info("A device peer attempt failed.", {
      id,
      ...auth,
      ...(current.peer ? { peer: current.peer } : {}),
      ...(current.localCandidate ? { localCandidate: current.localCandidate } : {}),
      ...(current.remoteCandidate ? { remoteCandidate: current.remoteCandidate } : {}),
      stage: current.authStep ? "auth" : (notice.stage ?? "signal"),
      ...(clampMs(notice.durationMs) === undefined ? {} : { durationMs: clampMs(notice.durationMs) }),
      ...(current.iceState ? { iceState: current.iceState } : {}),
      ...(current.connectionState ? { connectionState: current.connectionState } : {}),
    });
  } else {
    const reason: DevicePeerCloseReason = current.authStep ? "auth-failed" : (notice.reason ?? "unknown");
    logger.info("A device peer closed.", {
      id,
      ...auth,
      ...(current.peer ? { peer: current.peer } : {}),
      lifetimeMs: clampMs(Date.now() - current.authenticatedAt) ?? 0,
      reason,
      iceRestarts: current.iceRestarts,
      ...(current.iceState ? { iceState: current.iceState } : {}),
      ...(current.connectionState ? { connectionState: current.connectionState } : {}),
    });
  }
  attempts.delete(peerId);
}
