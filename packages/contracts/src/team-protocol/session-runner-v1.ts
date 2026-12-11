// Frozen optional session-runner-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member's desktop
// app tells the host that it can run agent sessions of that member (`state`, with a stable runner id,
// the computer's name and the providers it can start). The app sends it only for a server that the
// user turned on in the app ("Let my bots run sessions on this computer"), which starts off. The host
// offers the runner only to the agents that member manages, and only while that member is the only
// enabled member of the server, as `remote-computer-use-v1` does. When a session of such an agent is
// set to run on that runner (`agent-thread-placement-v1`), the host sends the provider protocol of
// that session as `session-runner-call` events to the event connections of the session that sent
// `state`, and of no other. The app starts the provider CLI on its own computer with its own sign-ins,
// in a work folder of that session, and sends the answers and the provider's own messages back to
// `out`, from the same session. The host never sends its own keys or MCP bearers; the app drops any
// MCP server entry that a request still names. The host keeps the state in memory, and a list of the
// runners it saw (id, member, name) so that an offline runner shows as offline. It fails the waiting
// calls when the session has no event connection, and forgets the runner as available when the session
// sends `available: false` or does not send `state` again in time. Widening any of it needs a second
// capability string.
import { isDynamicRecord, isString } from "../runtime-values";
import {
  adminRoute,
  boolean,
  empty,
  fields,
  identifier,
  list,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const SESSION_RUNNER_CAPABILITY = "session-runner-v1";

export const SESSION_RUNNER_ROUTES = {
  state: "/v1/client/session-runner/state",
  out: "/v1/client/session-runner/out",
} as const;

/** The longest computer name, in UTF-16 units. */
export const SESSION_RUNNER_NAME_MAX_LENGTH = 64;
/** The most providers that one `state` names. */
export const SESSION_RUNNER_PROVIDERS_MAX = 32;
/**
 * The longest payload of one message or call, in UTF-16 units. A call or an `out` body stays inside the
 * 1 MiB body and event limits, so the app sends a larger batch as several bodies.
 */
export const SESSION_RUNNER_PAYLOAD_MAX_LENGTH = 900_000;
/** The most messages in one `out` body. */
export const SESSION_RUNNER_OUT_MAX_MESSAGES = 256;
/**
 * How often an app sends `state` while it is available. The host takes a runner that sent nothing for
 * three intervals as offline.
 */
export const SESSION_RUNNER_STATE_INTERVAL_MS = 30_000;

/** The kinds of message that an app sends to `out`. */
export const SESSION_RUNNER_OUT_KINDS = ["reply", "notification", "request", "diagnostic", "exit"] as const;
export type SessionRunnerOutKind = (typeof SESSION_RUNNER_OUT_KINDS)[number];

/**
 * One message from the app to the host.
 * - `reply`: the answer to the call `callId`. `ok: true`: `payload` is JSON text of the result.
 *   `ok: false`: `payload` is JSON text of `{ message, kind }` (`SessionRunnerFailure`).
 * - `notification`: JSON text of `{ method, params }` that the provider sent in session `sessionKey`.
 * - `request`: JSON text of `{ id, method, params }` that the provider asks in session `sessionKey`.
 * - `diagnostic`: a stderr line of the provider of session `sessionKey`, already redacted.
 * - `exit`: the provider of session `sessionKey` ended; `payload` is the reason.
 */
export interface SessionRunnerOutMessage {
  kind: SessionRunnerOutKind;
  payload: string;
  callId?: string;
  sessionKey?: string;
  ok?: boolean;
}

/** Why a call failed, so the host can tell a timeout or a stopped provider from other failures. */
export type SessionRunnerFailureKind =
  | "timeout"
  | "stopped"
  | "turn-active"
  | "session-busy"
  | "missing-session"
  | "refused"
  | "other";

export interface SessionRunnerFailure {
  message: string;
  kind: SessionRunnerFailureKind;
}

const FAILURE_KINDS: readonly string[] = [
  "timeout",
  "stopped",
  "turn-active",
  "session-busy",
  "missing-session",
  "refused",
  "other",
];

export function isSessionRunnerFailure(value: unknown): value is SessionRunnerFailure {
  return (
    isDynamicRecord(value) && isString(value.message) && isString(value.kind) && FAILURE_KINDS.includes(value.kind)
  );
}

const payload = string(SESSION_RUNNER_PAYLOAD_MAX_LENGTH);
const outMessage = fields(
  { kind: oneOf(...SESSION_RUNNER_OUT_KINDS), payload },
  { callId: identifier, sessionKey: identifier, ok: boolean },
);

export const SESSION_RUNNER_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    SESSION_RUNNER_ROUTES.state,
    adminRoute(
      fields({
        runnerId: identifier,
        available: boolean,
        machineName: string(SESSION_RUNNER_NAME_MAX_LENGTH),
        providers: list(string(64), SESSION_RUNNER_PROVIDERS_MAX),
      }),
      empty,
    ),
  ],
  [
    SESSION_RUNNER_ROUTES.out,
    adminRoute(fields({ messages: list(outMessage, SESSION_RUNNER_OUT_MAX_MESSAGES) }), empty),
  ],
]);

export const SESSION_RUNNER_CALL_EVENT = "session-runner-call";

/**
 * What the host asks of the app. Each one names the session it is for (`sessionKey`, made by the host
 * when it opens the session). `payload` is JSON text:
 * - `open` `{ provider, serverName, agentId, agentName, threadId, title }`: start the provider for this
 *   session. The reply is `SessionRunnerOpened`.
 * - `request` `{ method, params, timeoutMs? }`: one provider request. The reply is its result.
 * - `notify` `{ method, params }`, `respond` `{ id, result }`, `respond-error` `{ id, error }`: no reply.
 * - `release` `{ externalThreadId, resumes, waitForUnload }`: release one provider thread. Empty reply.
 * - `work-steps` `{ externalThreadId }`: capture the rendered work steps of the open provider thread.
 * - `close` `{}`: stop the provider of this session. No reply.
 * - `work-push` `{ agentId, threadId, branch }`: save the work folder of that session to `branch` of its
 *   git remote. The reply is `SessionWorkPushed`.
 * - `work-fetch` `{ agentId, threadId, remoteUrl, branch }`: bring `branch` into the work folder of that
 *   session. The reply is `SessionWorkFetched`.
 */
export const SESSION_RUNNER_OPERATIONS = [
  "open",
  "request",
  "notify",
  "respond",
  "respond-error",
  "release",
  "work-steps",
  "close",
  "work-push",
  "work-fetch",
] as const;
export type SessionRunnerOperation = (typeof SESSION_RUNNER_OPERATIONS)[number];

export interface SessionRunnerCallEvent {
  type: typeof SESSION_RUNNER_CALL_EVENT;
  callId: string;
  sessionKey: string;
  operation: SessionRunnerOperation;
  /** JSON text. */
  payload: string;
}

/** What the app answers to `open`: the work folder and what its provider client can do. */
export interface SessionRunnerOpened {
  workFolder: string;
  contextCompaction: "events" | "request" | "native" | "handoff" | "unsupported" | null;
  compactsItself: boolean;
  provisionalAnswers: boolean;
  turnContext: boolean;
  userInputNote: boolean;
}

/** How the work of a session moved through git. */
export type SessionWorkState = "moved" | "not-git" | "no-remote" | "failed";

export interface SessionWorkPushed {
  state: SessionWorkState;
  remoteUrl: string | null;
  branch: string | null;
  commit: string | null;
  message: string | null;
}

export interface SessionWorkFetched {
  state: "moved" | "failed";
  message: string | null;
}

const OPERATIONS: readonly string[] = SESSION_RUNNER_OPERATIONS;

function isOperation(value: unknown): value is SessionRunnerOperation {
  return isString(value) && OPERATIONS.includes(value);
}

/** Null for any other event. A malformed call throws, so the stream fails closed. */
export function sessionRunnerCallEvent(value: unknown): SessionRunnerCallEvent | null {
  if (!isDynamicRecord(value) || value.type !== SESSION_RUNNER_CALL_EVENT) return null;
  const { callId, sessionKey, operation, payload: text } = value;
  if (
    !isString(callId) ||
    !callId.length ||
    callId.length > 128 ||
    !isString(sessionKey) ||
    !sessionKey.length ||
    sessionKey.length > 128 ||
    !isOperation(operation) ||
    !isString(text) ||
    text.length > SESSION_RUNNER_PAYLOAD_MAX_LENGTH
  )
    throw new Error("Invalid session runner call.");
  return { type: SESSION_RUNNER_CALL_EVENT, callId, sessionKey, operation, payload: text };
}
