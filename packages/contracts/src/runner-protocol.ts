/**
 * The protocol between a Pokebots host and `pokebots-runner`, the process that owns provider
 * children so that they continue through an app restart. Both directions send one JSON object per
 * line over a local socket.
 *
 * A broker outlives the app that started it, so a newer host meets an older broker: the app of an
 * update takes over the turns of the previous one. `hello` and `stop` are frozen forever: any host
 * must be able to stop any broker. Do not add, remove or change a field of either message or of its
 * reply.
 *
 * The app speaks the protocol of the previous released runner (`RUNNER_PROTOCOL_OLDEST_PEER`). Without
 * a new `RUNNER_PROTOCOL`, only these can change: a new optional field that a peer can ignore, and a
 * new message of the broker that an older host can ignore. All else needs a new number: a new or a
 * required field that the other side must read, a new message or `member` of the host (an older broker
 * closes the socket on a line that it does not know), and a new meaning of a field. A host then
 * sends the new message only to a broker that speaks the new number, and `RUNNER_PROTOCOL_OLDEST_PEER`
 * stays at the number of the previous release. `scripts/runner-protocol-2-peer.js` is a frozen broker
 * of protocol 2, which `scripts/runner-drain-e2e.ts` runs against this app.
 */
import {
  decodeRunnerFrontHostMessage,
  isRunnerFrontHostType,
  type RunnerFrontBrokerMessage,
  type RunnerFrontHostMessage,
} from "./runner-front-protocol";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "./runtime-values";

export const RUNNER_PROTOCOL = 2;
/** The oldest broker that this host still speaks with. An older one is stopped and its turns resume. */
export const RUNNER_PROTOCOL_OLDEST_PEER = 2;
export const RUNNER_PROTOCOL_RANGE: readonly [number, number] = [2, 2];
/** The longest line after `hello`. A turn input or a tool result is one line. */
export const RUNNER_LINE_LIMIT_BYTES = 256 * 1024 * 1024;
/** The longest line of a peer that did not yet send a valid `hello`. */
export const RUNNER_HELLO_LIMIT_BYTES = 8 * 1024;
/**
 * A `commandId` is `<source>.<number>`, and one source sends rising numbers. The broker can then tell
 * a repeat of a result that it dropped from a new command.
 */
export const RUNNER_COMMAND_ID = /^(.+)\.(\d{1,15})$/u;

export type RunnerCallbackId = string | number;

/** The methods of `AgentClient` that the broker calls by name, apart from `request` and `notify`. */
export const RUNNER_MEMBERS = [
  "releaseThread",
  "holdsBackgroundWork",
  "replaceForNextTurn",
  "archiveThread",
  "nameThread",
  "nativeHomeRuleDirectories",
  "wakesAfterBackgroundWork",
  "releaseIdleThreads",
  "releaseQuietBackgroundThreads",
] as const;
export type RunnerMember = (typeof RUNNER_MEMBERS)[number];

/** A provider error as data, so that the host can make the same error class again. */
export type RunnerProviderError =
  | { kind: "app-server"; message: string; code: number; data?: unknown }
  | { kind: "timeout"; providerName: string; method: string }
  | { kind: "session-busy"; providerName: string }
  | { kind: "stopped"; providerName: string; message: string }
  | { kind: "exit"; message: string; detail: string | null }
  /** Only for a provider that an older host does not put in a runner. */
  | { kind: "sign-in"; message: string }
  | { kind: "error"; message: string };

export type RunnerHostMessage =
  /** Frozen. */
  | { type: "hello"; protocol: number; build: string; token: string }
  /** Frozen. */
  | { type: "stop" }
  | { type: "client/create"; commandId: string; session: string; spec: DynamicRecord }
  /**
   * The answer to `context/resolve`, or newer values for a client that runs. It can hold secrets:
   * keep it in memory only.
   */
  | { type: "context"; session: string; context: DynamicRecord }
  | { type: "client/stop"; commandId: string; session: string }
  | { type: "request"; commandId: string; session: string; method: string; params: unknown; timeoutMs?: number }
  | { type: "call"; commandId: string; session: string; member: RunnerMember; args: unknown[] }
  | { type: "notify"; commandId: string; session: string; method: string; params: unknown }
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
  | { type: "prepare-restart" }
  | RunnerFrontHostMessage;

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
  /** Absent for a provider with no background work. */
  background?: RunnerBackground;
}

/** The synchronous values of `AgentClient` about the work that runs after a turn. */
export interface RunnerBackground {
  /** `runningBackgroundWork` of each thread that has some. */
  work: Record<string, unknown[]>;
  /** The threads that a release would take work from. */
  holding: string[];
  releasable: boolean;
}

export type RunnerErrorCode =
  | "unauthorized"
  | "stale-generation"
  | "unsupported-protocol"
  | "unknown-session"
  | "session-exists"
  | "stopping"
  /** A repeat of a command whose result the broker dropped. The command does not run again. */
  | "result-unknown"
  | "request-failed";

export interface RunnerResultError {
  code: RunnerErrorCode;
  message: string;
  cause?: RunnerProviderError;
}

export interface RunnerCallback {
  type: "callback";
  session: string;
  callback: RunnerCallbackId;
  method: string;
  params: unknown;
  /** True when the request has an abort signal. `callback/abort` follows when it fires. */
  cancellable: boolean;
  aborted: boolean;
  detachAfterMs?: number;
  answerBeforeMs?: number;
  subagent?: true;
  /** An earlier host already got this callback, so its work can have started. */
  redelivered: boolean;
}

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
  | { type: "result"; commandId: string; ok: false; error: RunnerResultError }
  /** The broker starts a provider child and needs its environment. */
  | { type: "context/resolve"; session: string }
  /** A synchronous value of `AgentClient` changed. */
  | { type: "state"; session: string; running: boolean; background?: RunnerBackground }
  /**
   * A provider child started, or ended with `ended`. The host counts it for the memory guard and the
   * resource monitor.
   */
  | { type: "process"; session: string; pid: number; ended?: true }
  | { type: "diagnostic"; session: string; message: string }
  | { type: "event"; session: string; seq: number; at: number; body: { method: string; params?: unknown } }
  | RunnerCallback
  | { type: "callback/abort"; session: string; callback: RunnerCallbackId }
  /** `turnId` is null for the events of no turn. */
  | { type: "not-replayable"; session: string; threadId: string | null; turnId: string | null }
  | { type: "replayed"; session: string; lastSeq: number }
  | { type: "exit"; session: string; error: RunnerProviderError }
  | RunnerFrontBrokerMessage;

function isMember(value: unknown): value is RunnerMember {
  return RUNNER_MEMBERS.some((member) => member === value);
}

/** Null when the line is not a host message. The broker then closes the connection. */
export function decodeRunnerHostMessage(value: unknown): RunnerHostMessage | null {
  if (!isDynamicRecord(value)) return null;
  const { type, commandId, session, callback } = value;
  if (type === "stop" || type === "prepare-restart") return { type };
  if (type === "hello") {
    const { protocol, build, token } = value;
    return isNumber(protocol) && isString(build) && isString(token) ? { type, protocol, build, token } : null;
  }
  if (isRunnerFrontHostType(type)) return decodeRunnerFrontHostMessage(value);
  if (!isString(session)) return null;
  if (type === "replay") return { type, session };
  if (type === "ack") return isNumber(value.seq) ? { type, session, seq: value.seq } : null;
  if (type === "context") {
    return isDynamicRecord(value.context) ? { type, session, context: value.context } : null;
  }
  if (!isString(commandId) || !RUNNER_COMMAND_ID.test(commandId)) return null;
  if (type === "client/create") {
    return isDynamicRecord(value.spec) ? { type, commandId, session, spec: value.spec } : null;
  }
  if (type === "client/stop") return { type, commandId, session };
  if (type === "request") {
    const { method, params, timeoutMs } = value;
    if (!isString(method)) return null;
    return { type, commandId, session, method, params, ...(isNumber(timeoutMs) ? { timeoutMs } : {}) };
  }
  if (type === "notify") {
    return isString(value.method) ? { type, commandId, session, method: value.method, params: value.params } : null;
  }
  if (type === "call") {
    const { member, args } = value;
    return isMember(member) && Array.isArray(args) ? { type, commandId, session, member, args } : null;
  }
  if (!isString(callback) && !isNumber(callback)) return null;
  if (type === "respond") return { type, commandId, session, callback, result: value.result };
  if (type !== "respondError" || !isDynamicRecord(value.error)) return null;
  const { code, message } = value.error;
  if (!isNumber(code) || !isString(message)) return null;
  return { type, commandId, session, callback, error: { code, message } };
}
