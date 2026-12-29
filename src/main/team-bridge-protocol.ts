/**
 * The messages between the server host and the team WebRTC bridge process, as JSON lines on a local
 * socket. The socket and the token are those of `runner-files.ts`; the line framing is
 * `runner-lines.ts`. The bridge process moves bytes and decides nothing: each request stays with the
 * authorization of the host. Each end checks what it reads with these schemas. Both ends are the same
 * build.
 *
 * - open and close: a `connect`, `disconnect` or `close` command.
 * - frame: a `send` command to a peer, and a `data` message from it.
 * - state: each other message of the hidden window, such as `peer-connected`.
 * - backpressure: a `send` command gets its answer only when the data channel takes the frame, and
 *   both ends limit the bytes that wait.
 * - stats: the memory of the bridge process.
 */
import { z } from "zod";

export const TEAM_BRIDGE_PROTOCOL = 1;
/** The first line of a connection, before the token is known to be good. */
export const TEAM_BRIDGE_HELLO_LIMIT_BYTES = 16 * 1024;
/** One frame is at most 2 MiB (`TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES`). JSON escapes can grow it six times. */
export const TEAM_BRIDGE_LINE_LIMIT_BYTES = 16 * 1024 * 1024;
/** The bytes of one peer that can wait for its data channel, as the buffered events of one peer. A send over this fails. */
export const TEAM_BRIDGE_PEER_QUEUE_LIMIT_BYTES = 32 * 1024 * 1024;
/** The bytes that can wait for a host that does not read. Over this the bridge process ends. */
export const TEAM_BRIDGE_UNREAD_LIMIT_BYTES = 256 * 1024 * 1024;
/** The line that the bridge process writes to stdout when its socket listens. */
export const TEAM_BRIDGE_READY_LINE = "pokebots-team-bridge-ready";
/** The folder of the socket and of the Chromium profile. Only the bridge process has it in its environment. */
export const TEAM_BRIDGE_DIR_VARIABLE = "POKEBOTS_TEAM_BRIDGE_DIR";

const channel = z.enum(["rpc", "rpc-bulk", "events", "files", "desktop"]);
/** A line holds JSON, so the bytes of a binary frame travel as base64 in `binary`. The schema gives them back. */
const data = z.union([
  z.string(),
  z.instanceof(ArrayBuffer),
  // A copy: a small `Buffer` is a view into a shared pool.
  z.object({ binary: z.string() }).transform(({ binary }) => new Uint8Array(Buffer.from(binary, "base64")).buffer),
]);
const target = { commandId: z.string(), peerId: z.string() };

const teamBridgeCommandSchema = z.discriminatedUnion("type", [
  z.object({
    ...target,
    type: z.literal("connect"),
    signalUrl: z.string(),
    token: z.string(),
    peer: z.enum(["host", "client"]),
    iceTransportPolicy: z.enum(["all", "relay"]),
    privateNetwork: z.boolean().optional(),
    waitForHost: z.boolean().optional(),
  }),
  z.object({ ...target, type: z.literal("prepare-signal"), signalUrl: z.string() }),
  z.object({ ...target, type: z.literal("set-private-network"), privateNetwork: z.boolean() }),
  z.object({
    ...target,
    type: z.enum([
      "disconnect",
      "disconnect-peer",
      "restart-ice",
      "renew-host-signal",
      "close",
      "open-egress",
      "close-egress",
    ]),
  }),
  z.object({ ...target, type: z.literal("send-egress"), data }),
  z.object({ ...target, type: z.literal("send"), channel, data }),
]);

export type TeamBridgeCommand = z.infer<typeof teamBridgeCommandSchema>;
/** A command before the bridge gives it an id. */
export type TeamBridgeRequest = TeamBridgeCommand extends infer Command
  ? Command extends { commandId: string }
    ? Omit<Command, "commandId">
    : never
  : never;

export const teamBridgeHostMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    protocol: z.number().int(),
    token: z.string(),
    preloadPath: z.string(),
    rendererRoot: z.string(),
    developmentUrl: z.string().nullable(),
  }),
  z.object({ type: z.literal("command"), command: teamBridgeCommandSchema }),
  z.object({ type: z.literal("stats") }),
]);

export type TeamBridgeHostMessage = z.infer<typeof teamBridgeHostMessageSchema>;

const statsSchema = z.object({
  type: z.literal("stats"),
  processes: z.number().int().nonnegative(),
  /** The sum of the working sets. Shared pages count more than one time. */
  workingSetKb: z.number().nonnegative(),
  queuedBytes: z.number().int().nonnegative(),
});

export type TeamBridgeStats = Omit<z.infer<typeof statsSchema>, "type">;

export const teamBridgeChildMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), protocol: z.number().int() }),
  /** A message of the hidden window. `parseBridgeMessage` checks its other fields in the host. */
  z.object({
    type: z.literal("message"),
    message: z.object({ commandId: z.string().optional(), data: data.optional() }).loose(),
  }),
  statsSchema,
]);

export function encodeBridgeData<Message extends object>(message: Message) {
  if (!("data" in message) || !(message.data instanceof ArrayBuffer)) return message;
  return { ...message, data: { binary: Buffer.from(message.data).toString("base64") } };
}

/** The size of a frame, for the queue limits. */
export function bridgeDataBytes(value: string | ArrayBuffer): number {
  return typeof value === "string" ? Buffer.byteLength(value) : value.byteLength;
}
