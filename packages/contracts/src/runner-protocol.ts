/**
 * The protocol between a Pokebots host and `pokebots-runner`, the process that owns provider
 * children so that they continue through an app restart. Both directions send one JSON object per
 * line over a local socket.
 *
 * A broker outlives the app that started it, so a newer host can meet an older broker. `hello` and
 * `stop` are frozen forever: any host must be able to stop any broker. Do not add, remove or change a
 * field of either message or of its reply. All other messages can change with `RUNNER_PROTOCOL`.
 */
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "./runtime-values";

export const RUNNER_PROTOCOL = 1;
export const RUNNER_PROTOCOL_RANGE: readonly [number, number] = [1, 1];
/** The longest line after `hello`. A turn input or a tool result is one line. */
export const RUNNER_LINE_LIMIT_BYTES = 256 * 1024 * 1024;
/** The longest line of a peer that did not yet send a valid `hello`. */
export const RUNNER_HELLO_LIMIT_BYTES = 8 * 1024;

export type RunnerCallbackId = string | number;

export type RunnerHostMessage =
  /** Frozen. */
  | { type: "hello"; protocol: number; build: string; token: string }
  /** Frozen. */
  | { type: "stop" }
  | { type: "client/create"; commandId: string; session: string; spec: DynamicRecord }
  | { type: "request"; commandId: string; session: string; method: string; params: unknown; timeoutMs?: number }
  | { type: "respond"; commandId: string; session: string; callback: RunnerCallbackId; result: unknown }
  | {
      type: "respondError";
      commandId: string;
      session: string;
      callback: RunnerCallbackId;
      error: { code: number; message: string };
    }
  /** Sends each kept event of the session again, then its open callbacks, then live events. */
  | { type: "replay"; session: string }
  /** The host saved all events up to `seq`. The broker can drop the completed turns before it. */
  | { type: "ack"; session: string; seq: number }
  /** The app restarts. The broker keeps its sessions for the update lease and holds new callbacks. */
  | { type: "prepare-restart" };

export interface RunnerTurnState {
  threadId: string;
  turnId: string;
  completed: boolean;
  /** False when the turn passed a size limit, so its events cannot be sent again. */
  replayable: boolean;
}

export interface RunnerSessionState {
  session: string;
  provider: string;
  running: boolean;
  lastSeq: number;
  turns: RunnerTurnState[];
}

export type RunnerErrorCode =
  | "unauthorized"
  | "stale-generation"
  | "unsupported-protocol"
  | "unknown-session"
  | "session-exists"
  | "stopping"
  | "request-failed";

export type RunnerBrokerMessage =
  /** Frozen. */
  | {
      type: "hello";
      epoch: string;
      build: string;
      generation: number;
      protocolRange: readonly [number, number];
      sessions: RunnerSessionState[];
    }
  /** Frozen. Sent after all provider children ended. */
  | { type: "stopped" }
  | { type: "error"; code: RunnerErrorCode; commandId?: string }
  | { type: "result"; commandId: string; ok: true; value: unknown }
  | { type: "result"; commandId: string; ok: false; error: { code: RunnerErrorCode; message: string } }
  | { type: "event"; session: string; seq: number; at: number; body: { method: string; params?: unknown } }
  | { type: "callback"; session: string; callback: RunnerCallbackId; method: string; params: unknown }
  /** `turnId` is null for the events of no turn. */
  | { type: "not-replayable"; session: string; threadId: string | null; turnId: string | null }
  | { type: "replayed"; session: string; lastSeq: number }
  | { type: "exit"; session: string; message: string };

/** Null when the line is not a host message. The broker then closes the connection. */
export function decodeRunnerHostMessage(value: unknown): RunnerHostMessage | null {
  if (!isDynamicRecord(value)) return null;
  const { type, commandId, session, callback } = value;
  if (type === "stop" || type === "prepare-restart") return { type };
  if (type === "hello") {
    const { protocol, build, token } = value;
    return isNumber(protocol) && isString(build) && isString(token) ? { type, protocol, build, token } : null;
  }
  if (!isString(session)) return null;
  if (type === "replay") return { type, session };
  if (type === "ack") return isNumber(value.seq) ? { type, session, seq: value.seq } : null;
  if (!isString(commandId)) return null;
  if (type === "client/create") {
    return isDynamicRecord(value.spec) ? { type, commandId, session, spec: value.spec } : null;
  }
  if (type === "request") {
    const { method, params, timeoutMs } = value;
    if (!isString(method)) return null;
    return { type, commandId, session, method, params, ...(isNumber(timeoutMs) ? { timeoutMs } : {}) };
  }
  if (!isString(callback) && !isNumber(callback)) return null;
  if (type === "respond") return { type, commandId, session, callback, result: value.result };
  if (type !== "respondError" || !isDynamicRecord(value.error)) return null;
  const { code, message } = value.error;
  if (!isNumber(code) || !isString(message)) return null;
  return { type, commandId, session, callback, error: { code, message } };
}
