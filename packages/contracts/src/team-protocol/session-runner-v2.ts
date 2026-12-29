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
import { isDynamicRecord, isNumber, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";
import { AGENT_THREAD_PLACEMENT_LIMIT } from "./agent-thread-placement-v1";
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
  /** The machines a member may choose for an agent, with v2 metadata. Gated on this capability. */
  machinesV2: "/v1/agent-thread-placement/machines-v2",
  /** The state of a desktop app on the v2 transport. A member route, not a runner-token route. */
  desktopState: "/v1/session-runner/state-v2",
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

/** Which programs a runner can run now: the agent runtimes and the git remote. */
export interface SessionRunnerReadiness {
  claude: boolean;
  codex: boolean;
  github: boolean;
  managedAttachments?: boolean;
}

/**
 * The `maxThreads` of a runner whose owner set no limit. The field is required, and released homes compare
 * it with `runningThreads`, so it is a number that no runner reaches. A home reads it or more as no limit.
 */
export const SESSION_RUNNER_NO_THREAD_LIMIT = 999;

/** The load of a runner. Each measure is null while the runner has not measured it yet. */
export interface SessionRunnerLoad {
  cpuPercent: number | null;
  memoryAvailableBytes: number | null;
  diskFreeBytes: number | null;
  runningThreads: number;
  maxThreads: number;
}

export function isSessionRunnerReadiness(value: unknown): value is SessionRunnerReadiness {
  return (
    isDynamicRecord(value) &&
    typeof value.claude === "boolean" &&
    typeof value.codex === "boolean" &&
    typeof value.github === "boolean" &&
    (value.managedAttachments === undefined || typeof value.managedAttachments === "boolean")
  );
}

export function isSessionRunnerLoad(value: unknown): value is SessionRunnerLoad {
  return (
    isDynamicRecord(value) &&
    (value.cpuPercent === null || isNumber(value.cpuPercent)) &&
    (value.memoryAvailableBytes === null || isNumber(value.memoryAvailableBytes)) &&
    (value.diskFreeBytes === null || isNumber(value.diskFreeBytes)) &&
    isNumber(value.runningThreads) &&
    isNumber(value.maxThreads)
  );
}

/** What a paired runner sends as its heartbeat. The v1 state, plus the kind of the machine. */
export interface SessionRunnerV2State {
  runnerId: string;
  available: boolean;
  machineName: string;
  providers: string[];
  kind: RunnerMachineKind;
  /** Absent while the runner has not measured it yet. */
  load?: SessionRunnerLoad;
  /** True while a provider request of a session on this runner runs. */
  busy?: boolean;
  /** Absent while the runner has not reported it yet. */
  readiness?: SessionRunnerReadiness;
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
    isRunnerMachineKind(state.kind) &&
    (state.load === undefined || isSessionRunnerLoad(state.load)) &&
    (state.busy === undefined || typeof state.busy === "boolean") &&
    (state.readiness === undefined || isSessionRunnerReadiness(state.readiness))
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

/** A percent or a byte count: a finite number that is not below zero. Counts stay integers. */
const nonNegativeNumber: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("Invalid admin number.");
  return value;
};

const readiness = fields({ claude: boolean, codex: boolean, github: boolean }, { managedAttachments: boolean });
const load = fields({
  cpuPercent: nullable(nonNegativeNumber),
  memoryAvailableBytes: nullable(count),
  diskFreeBytes: nullable(count),
  runningThreads: count,
  maxThreads: count,
});

/** The heartbeat of a paired runner. `desktopState` answers with the same body. */
const stateRequest = fields(
  {
    runnerId: identifier,
    available: boolean,
    machineName: string(SESSION_RUNNER_NAME_MAX_LENGTH),
    providers: list(string(64), SESSION_RUNNER_PROVIDERS_MAX),
    kind: oneOf(...SESSION_RUNNER_V2_KINDS),
  },
  { load, busy: boolean, readiness },
);

/** One machine of `machinesV2`: the v1 shape, plus the v2 metadata when the host knows it. */
const machineV2 = fields(
  {
    id: identifier,
    name: string(64),
    kind: oneOf("home", "computer"),
    online: boolean,
  },
  {
    machineKind: oneOf(...SESSION_RUNNER_V2_KINDS),
    trust: oneOf(...RUNNER_TRUSTS),
    readiness,
    load,
    busy: boolean,
    suggestedMachineId: identifier,
  },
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
  [SESSION_RUNNER_V2_ROUTES.state, adminRoute(stateRequest, empty)],
  [SESSION_RUNNER_V2_ROUTES.out, adminRoute(fields({ messages: list(outMessage, 256) }), empty)],
  // The poll has no request body beyond `{}`; each event answers as JSON text so the runner
  // can decode it with the frozen v1 `sessionRunnerCallEvent`.
  [SESSION_RUNNER_V2_ROUTES.poll, adminRoute(fields({}), fields({ events: list(payload, 64) }))],
  [
    SESSION_RUNNER_V2_ROUTES.machinesV2,
    adminRoute(
      fields({ agentId: identifier }),
      fields(
        { agentId: identifier, machines: list(machineV2, AGENT_THREAD_PLACEMENT_LIMIT) },
        { independentServers: list(fields({ id: identifier, url: string(2048) }), 2) },
      ),
    ),
  ],
  // A desktop app on the v2 transport reports through its member session, not a runner token.
  [SESSION_RUNNER_V2_ROUTES.desktopState, adminRoute(stateRequest, empty)],
]);
