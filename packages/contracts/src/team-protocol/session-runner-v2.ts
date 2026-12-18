// Session runner v2: a headless server joins the home as a runner over HTTPS.
//
// v1 (`session-runner-v1`) is frozen and unchanged: an old desktop app keeps talking to the
// host over its member session and its event connection. v2 is a second, runner-only path for
// a machine without Electron: it pairs once with a one-time code, keeps a runner token, and
// dials out to the home (state heartbeat, outbox, long poll for calls). The runner token never
// reaches a member route.
//
// What v2 adds over v1: the kind of the machine (`server` or `desktop`), so the Run on menu
// can show the right icon, and the trust the home bound at pairing (`strict` or
// `owner-server`). The call and outbox schema is v1 unchanged: the poll answers carry
// `SessionRunnerCallEvent` objects, one per JSON string, and the runner answers them on `out`.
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
import {
  SESSION_RUNNER_NAME_MAX_LENGTH,
  SESSION_RUNNER_PAYLOAD_MAX_LENGTH,
  SESSION_RUNNER_PROVIDERS_MAX,
} from "./session-runner-v1";

export const SESSION_RUNNER_V2_CAPABILITY = "session-runner-v2";

export const SESSION_RUNNER_V2_ROUTES = {
  pair: "/v1/runner/pair",
  state: "/v1/runner/state",
  out: "/v1/runner/out",
  poll: "/v1/runner/poll",
} as const;

/** How long the home holds a poll before it answers with what it has (possibly nothing). */
export const SESSION_RUNNER_V2_POLL_MS = 25_000;
/** The prefix of every runner token. A member token never starts with it, and reverse. */
export const RUNNER_TOKEN_PREFIX = "sr2_";
/** The prefix of the host-side session id of a paired runner. A member session id never starts with it. */
export const RUNNER_SESSION_PREFIX = "runner:";

/** What the runner is: a headless server, or a desktop app that chose the v2 transport. */
export const SESSION_RUNNER_V2_KINDS = ["server", "desktop"] as const;
export type RunnerMachineKind = (typeof SESSION_RUNNER_V2_KINDS)[number];

/**
 * What the runner may do, bound at pairing and never changed after.
 * - `strict`: the only behavior of v1.
 * - `owner-server`: a machine the owner trusts to use the agent's MCP tools
 *   through the home. The keys stay on the home.
 */
export const RUNNER_TRUSTS = ["strict", "owner-server"] as const;
export type RunnerTrust = (typeof RUNNER_TRUSTS)[number];

const KIND_STRINGS: readonly string[] = SESSION_RUNNER_V2_KINDS;
const TRUST_STRINGS: readonly string[] = RUNNER_TRUSTS;

export function isRunnerMachineKind(value: unknown): value is RunnerMachineKind {
  return isString(value) && KIND_STRINGS.includes(value);
}

export function isRunnerTrust(value: unknown): value is RunnerTrust {
  return isString(value) && TRUST_STRINGS.includes(value);
}

/** The host-side session id of a paired runner. Member session ids never look like this. */
export function runnerSessionId(runnerId: string): string {
  return `${RUNNER_SESSION_PREFIX}${runnerId}`;
}

export function isRunnerSessionId(sessionId: string): boolean {
  return sessionId.startsWith(RUNNER_SESSION_PREFIX);
}

export function runnerIdFromSessionId(sessionId: string): string | null {
  if (!isRunnerSessionId(sessionId)) return null;
  const runnerId = sessionId.slice(RUNNER_SESSION_PREFIX.length);
  return runnerId.length > 0 ? runnerId : null;
}

/** What a paired runner sends as its heartbeat. The v1 state, plus the kind of the machine. */
export interface SessionRunnerV2State {
  runnerId: string;
  available: boolean;
  machineName: string;
  providers: string[];
  kind: RunnerMachineKind;
}

export function isSessionRunnerV2State(value: unknown): value is SessionRunnerV2State {
  if (!isDynamicRecord(value)) return false;
  const state = value;
  return (
    isString(state.runnerId) &&
    state.runnerId.length > 0 &&
    typeof state.available === "boolean" &&
    isString(state.machineName) &&
    Array.isArray(state.providers) &&
    state.providers.every(isString) &&
    isRunnerMachineKind(state.kind)
  );
}

/** What a runner sends once to trade its pairing code for a token. */
export interface RunnerPairRequest {
  code: string;
  runnerId: string;
  name: string;
  kind: RunnerMachineKind;
}

export function isRunnerPairRequest(value: unknown): value is RunnerPairRequest {
  if (!isDynamicRecord(value)) return false;
  const request = value;
  return (
    isString(request.code) &&
    request.code.length > 0 &&
    isString(request.runnerId) &&
    request.runnerId.length > 0 &&
    isString(request.name) &&
    isRunnerMachineKind(request.kind)
  );
}

/** What the home answers to a good code. The token is shown once: the runner keeps it. */
export interface RunnerPairResponse {
  token: string;
  runnerId: string;
}

/** What a poll answers: the waiting call events, each as one JSON string. */
export interface RunnerPollResponse {
  events: string[];
}

const payload = string(SESSION_RUNNER_PAYLOAD_MAX_LENGTH);
const outMessage = fields(
  { kind: oneOf("reply", "notification", "request", "diagnostic", "exit"), payload },
  { callId: identifier, sessionKey: identifier, ok: boolean },
);

export const SESSION_RUNNER_V2_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    SESSION_RUNNER_V2_ROUTES.pair,
    adminRoute(
      fields({
        code: string(32),
        runnerId: identifier,
        name: string(SESSION_RUNNER_NAME_MAX_LENGTH),
        kind: oneOf(...SESSION_RUNNER_V2_KINDS),
      }),
      fields({ token: string(128), runnerId: identifier }),
    ),
  ],
  [
    SESSION_RUNNER_V2_ROUTES.state,
    adminRoute(
      fields({
        runnerId: identifier,
        available: boolean,
        machineName: string(SESSION_RUNNER_NAME_MAX_LENGTH),
        providers: list(string(64), SESSION_RUNNER_PROVIDERS_MAX),
        kind: oneOf(...SESSION_RUNNER_V2_KINDS),
      }),
      empty,
    ),
  ],
  [SESSION_RUNNER_V2_ROUTES.out, adminRoute(fields({ messages: list(outMessage, 256) }), empty)],
  // The poll has no request body beyond `{}`; each event answers as JSON text so the runner
  // can decode it with the frozen v1 `sessionRunnerCallEvent`.
  [SESSION_RUNNER_V2_ROUTES.poll, adminRoute(fields({}), fields({ events: list(payload, 64) }))],
]);
