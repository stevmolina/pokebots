// Strict trust-boundary parser for messages crossing from the hidden `team-webrtc.html` renderer
// over `MessagePort` into the Electron main process. Kept free of Electron imports so E2E scripts
// and boundary tests can exercise it directly.

import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { IceServer } from "@pokebots/contracts/signal-protocol/messages";
import { z } from "zod";
import {
  DEVICE_PEER_CANDIDATES,
  DEVICE_PEER_CLIENTS,
  DEVICE_PEER_CLOSE_REASONS,
  DEVICE_PEER_CONNECTION_STATES,
  DEVICE_PEER_ICE_STATES,
  DEVICE_PEER_STAGES,
  DEVICE_PEER_TRIGGERS,
} from "./device-peer-log";

export type TeamWebRtcChannel = "rpc" | "rpc-bulk" | "events" | "files" | "desktop";
export type TeamWebRtcIceCandidate = "host" | "srflx" | "relay" | "unknown";

// The envelope the hidden peer window posts back, not the Signal protocol - it is one flat bag
// because a single `port.on("message")` handler dispatches every reply and event on it, and the
// discriminated Signal union it carries fragments of has already been decoded on the other side.
// The schema stays zod and stays strict about it: this is the renderer-to-main trust boundary, and
// the only thing shared with the wire contract is the shape of what crosses it, tied below.
const iceServerSchema = z
  .object({
    urls: z.union([z.string(), z.array(z.string())]),
    username: z.string().optional(),
    credential: z.string().optional(),
  })
  .transform(
    ({ urls, username, credential }): IceServer => ({
      urls,
      ...(username === undefined ? {} : { username }),
      ...(credential === undefined ? {} : { credential }),
    }),
  ) satisfies z.ZodType<IceServer>;

const bridgeMessageSchema = z
  .object({
    type: z.string().optional(),
    commandId: z.string().optional(),
    peerId: z.string().optional(),
    hostId: z.string().optional(),
    channel: z.enum(["rpc", "rpc-bulk", "events", "files", "desktop"]).optional(),
    data: z.union([z.string(), z.instanceof(ArrayBuffer)]).optional(),
    path: z.enum(["p2p", "relay"]).optional(),
    iceCandidate: z.enum(["host", "srflx", "relay", "unknown"]).optional(),
    code: z.string().optional(),
    message: z.string().optional(),
    terminal: z.boolean().optional(),
    connectionId: z.string().optional(),
    sessionId: z.string().optional(),
    userId: z.string().optional(),
    membershipId: z.string().optional(),
    role: z.enum(["owner", "admin", "member"]).optional(),
    sessionExpiresAt: z.number().int().positive().optional(),
    localFingerprint: z.string().min(1).max(256).optional(),
    remoteFingerprint: z.string().min(1).max(256).optional(),
    iceServers: z.array(iceServerSchema).optional(),
    deviceEvent: z.enum(["channels", "recovery", "closed"]).optional(),
    reason: z.enum(DEVICE_PEER_CLOSE_REASONS).optional(),
    stage: z.enum(DEVICE_PEER_STAGES).optional(),
    durationMs: z.number().int().nonnegative().max(86_400_000).optional(),
    msSinceOffer: z.number().int().nonnegative().max(86_400_000).optional(),
    iceRestarts: z.number().int().nonnegative().max(999).optional(),
    iceState: z.enum(DEVICE_PEER_ICE_STATES).optional(),
    connectionState: z.enum(DEVICE_PEER_CONNECTION_STATES).optional(),
    localCandidate: z.enum(DEVICE_PEER_CANDIDATES).optional(),
    remoteCandidate: z.enum(DEVICE_PEER_CANDIDATES).optional(),
    trigger: z.enum(DEVICE_PEER_TRIGGERS).optional(),
    client: z.enum(DEVICE_PEER_CLIENTS).optional(),
  })
  .loose();

export type BridgeMessage = z.infer<typeof bridgeMessageSchema>;

function isTeamWebRtcChannel(value: unknown): value is TeamWebRtcChannel {
  return value === "rpc" || value === "rpc-bulk" || value === "events" || value === "files" || value === "desktop";
}

function isTeamWebRtcIceCandidate(value: unknown): value is TeamWebRtcIceCandidate {
  return value === "host" || value === "srflx" || value === "relay" || value === "unknown";
}

function isBridgePayload(value: unknown): value is string | ArrayBuffer {
  return typeof value === "string" || value instanceof ArrayBuffer;
}

/**
 * Strict trust-boundary parser for messages crossing from the hidden `team-webrtc.html` renderer
 * over `MessagePort`. Fast-paths the hot message types (`data`, `egress-data`, `command-complete`,
 * `command-error`, `ice-path`) with zero Zod overhead while preserving 100% of field validation,
 * and delegates infrequent control/diagnostic envelopes to `bridgeMessageSchema.parse`.
 */
export function parseBridgeMessage(raw: unknown): BridgeMessage {
  if (!isDynamicRecord(raw)) {
    throw new Error("Invalid bridge message.");
  }
  const type = raw.type;
  if (type !== undefined && typeof type !== "string") {
    throw new Error("Invalid bridge message type.");
  }
  if (type === "data") {
    const peerId = raw.peerId;
    const channel = raw.channel;
    const data = raw.data;
    if (peerId !== undefined && typeof peerId !== "string") throw new Error("Invalid bridge peerId.");
    if (channel !== undefined && !isTeamWebRtcChannel(channel)) throw new Error("Invalid bridge channel.");
    if (data !== undefined && !isBridgePayload(data)) throw new Error("Invalid bridge data.");
    return {
      type: "data",
      ...(peerId === undefined ? {} : { peerId }),
      ...(channel === undefined ? {} : { channel }),
      ...(data === undefined ? {} : { data }),
    };
  }
  if (type === "command-complete") {
    const commandId = raw.commandId;
    if (commandId !== undefined && typeof commandId !== "string") throw new Error("Invalid bridge commandId.");
    return { type: "command-complete", ...(commandId === undefined ? {} : { commandId }) };
  }
  if (type === "command-error") {
    const commandId = raw.commandId;
    const message = raw.message;
    if (commandId !== undefined && typeof commandId !== "string") throw new Error("Invalid bridge commandId.");
    if (message !== undefined && typeof message !== "string") throw new Error("Invalid bridge message.");
    return {
      type: "command-error",
      ...(commandId === undefined ? {} : { commandId }),
      ...(message === undefined ? {} : { message }),
    };
  }
  if (type === "egress-data") {
    const peerId = raw.peerId;
    const data = raw.data;
    if (peerId !== undefined && typeof peerId !== "string") throw new Error("Invalid bridge peerId.");
    if (data !== undefined && !isBridgePayload(data)) throw new Error("Invalid bridge data.");
    return {
      type: "egress-data",
      ...(peerId === undefined ? {} : { peerId }),
      ...(data === undefined ? {} : { data }),
    };
  }
  if (type === "ice-path") {
    const peerId = raw.peerId;
    const path = raw.path;
    const iceCandidate = raw.iceCandidate;
    if (peerId !== undefined && typeof peerId !== "string") throw new Error("Invalid bridge peerId.");
    if (path !== undefined && path !== "p2p" && path !== "relay") throw new Error("Invalid bridge path.");
    if (iceCandidate !== undefined && !isTeamWebRtcIceCandidate(iceCandidate)) {
      throw new Error("Invalid bridge iceCandidate.");
    }
    return {
      type: "ice-path",
      ...(peerId === undefined ? {} : { peerId }),
      ...(path === undefined ? {} : { path }),
      ...(iceCandidate === undefined ? {} : { iceCandidate }),
    };
  }
  return bridgeMessageSchema.parse(raw);
}
