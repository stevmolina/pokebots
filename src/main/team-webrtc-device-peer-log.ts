import { createHash } from "node:crypto";
import { createOpenBotLogger, toLogValue } from "@pokebots/logging";

/**
 * The lifecycle of the device connections of a host: one line for each connect, close, ICE recovery
 * and failed attempt. Every value is a fixed word, a count or a duration, so no line can carry a
 * ticket, an address, an account id or free text from a device.
 */
const logger = createOpenBotLogger("device-peer");

/** Why a device connection ended. The hidden window and the host each name one of these. */
export const DEVICE_PEER_CLOSE_REASONS = [
  // Signal told the host that the device disconnected, or the transport closed by itself.
  "remote-close",
  // A data channel closed, or a frame on it could not be read.
  "channel-error",
  "ice-failed",
  "path-lost-grace",
  // The connection used the ICE restarts that it may use.
  "ice-restart-limit",
  // The host's own Signal socket ended or moved.
  "signal-replaced",
  // The host or the main process ended the connection.
  "host-shutdown",
  "session-revoked",
  "protocol-error",
  "auth-failed",
  // A relayed negotiation frame of the device did not finish in time.
  "frame-timeout",
  // The device came back on a new connection while the host still had the old one.
  "device-reconnected",
  "unknown",
] as const;
export type DevicePeerCloseReason = (typeof DEVICE_PEER_CLOSE_REASONS)[number];

/** The steps of a connection attempt, in the order that they happen. */
export const DEVICE_PEER_STAGES = [
  // Signal named the device to the host.
  "signal-ready",
  // The host received the offer of the device.
  "offer",
  // The four data channels are open.
  "channels-open",
  "auth-init",
  "auth-ready",
  "auth-complete",
  "authenticated",
] as const;
export type DevicePeerStage = (typeof DEVICE_PEER_STAGES)[number];

/** The candidate type of one end of the selected ICE pair. It names no address. */
export const ICE_CANDIDATE_TYPES = ["host", "srflx", "prflx", "relay", "unknown"] as const;
export type IceCandidateType = (typeof ICE_CANDIDATE_TYPES)[number];

export const ICE_CONNECTION_STATES = [
  "new",
  "checking",
  "connected",
  "completed",
  "disconnected",
  "failed",
  "closed",
  "unknown",
] as const;
export type IceConnectionState = (typeof ICE_CONNECTION_STATES)[number];

export const PEER_CONNECTION_STATES = [
  "new",
  "connecting",
  "connected",
  "disconnected",
  "failed",
  "closed",
  "unknown",
] as const;
export type PeerConnectionState = (typeof PEER_CONNECTION_STATES)[number];

/** What made a device connection enter recovery. */
export const DEVICE_PEER_ICE_RECOVERY_TRIGGERS = ["disconnected", "failed", "client-ice-restart"] as const;
export type DevicePeerIceRecoveryTrigger = (typeof DEVICE_PEER_ICE_RECOVERY_TRIGGERS)[number];

/**
 * A short id for one device connection. The peer id of the hidden window is random, and this hash
 * keeps it out of the log while one connection keeps one id across its lines.
 */
export function devicePeerId(peerId: string): string {
  return createHash("sha256").update(peerId).digest("hex").slice(0, 12);
}

/** The stage after `current`, so a late message cannot move an attempt back. */
export function laterDevicePeerStage(current: DevicePeerStage, next: DevicePeerStage): DevicePeerStage {
  return DEVICE_PEER_STAGES.indexOf(next) > DEVICE_PEER_STAGES.indexOf(current) ? next : current;
}

export function logDevicePeerConnected(input: {
  id: string;
  msToConnected: number;
  openDevicePeers: number;
  localCandidate: IceCandidateType | null;
  remoteCandidate: IceCandidateType | null;
}): void {
  logger.info(
    "A device peer connected.",
    toLogValue({
      id: input.id,
      msToConnected: input.msToConnected,
      ...(input.localCandidate === null || input.remoteCandidate === null
        ? {}
        : { candidatePair: { local: input.localCandidate, remote: input.remoteCandidate } }),
      openDevicePeers: input.openDevicePeers,
    }),
  );
}

export function logDevicePeerClosed(input: {
  id: string;
  lifetimeMs: number;
  reason: DevicePeerCloseReason;
  iceRestarts: number | null;
  iceState: IceConnectionState | null;
  connectionState: PeerConnectionState | null;
  openDevicePeers: number;
}): void {
  logger.info(
    "A device peer closed.",
    toLogValue({
      id: input.id,
      lifetimeMs: input.lifetimeMs,
      reason: input.reason,
      ...(input.iceRestarts === null ? {} : { iceRestarts: input.iceRestarts }),
      ...(input.iceState === null ? {} : { iceState: input.iceState }),
      ...(input.connectionState === null ? {} : { connectionState: input.connectionState }),
      openDevicePeers: input.openDevicePeers,
    }),
  );
}

export function logDevicePeerIceRecovery(input: { id: string; trigger: DevicePeerIceRecoveryTrigger }): void {
  logger.warn("A device peer started ICE recovery.", toLogValue({ id: input.id, trigger: input.trigger }));
}

export function logDevicePeerAttemptFailed(input: {
  id: string;
  stage: DevicePeerStage;
  durationMs: number;
  reason: DevicePeerCloseReason;
  openDevicePeers: number;
}): void {
  logger.info(
    "A device peer attempt failed.",
    toLogValue({
      id: input.id,
      stage: input.stage,
      durationMs: input.durationMs,
      reason: input.reason,
      openDevicePeers: input.openDevicePeers,
    }),
  );
}
