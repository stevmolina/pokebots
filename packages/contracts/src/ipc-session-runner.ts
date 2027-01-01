import { DEFAULT_PROVIDER_ACCOUNT_ID } from "./ipc-agent-status";
import { isDynamicRecord, isNumber, isString } from "./runtime-values";

// Where an agent session runs. The agent lives on one server, its home, and its chats, memories and
// history stay there. Each session (the agent's own chat, or one side thread) can run its agent process
// on the home or on a runner: the desktop app of the member who owns the agent, connected to that
// server (`session-runner-v1`, `agent-thread-placement-v1`).

/** The machine id of the home server itself. A stored placement of null means this machine. */
export const HOME_MACHINE_ID = "home";

/** Only a first-send request. The colons are outside the alphabet of a runner id. */
export const AUTO_MACHINE_ID = ":auto:";

/** Which programs a machine can run now: the agent runtimes and the git remote. */
export interface SessionMachineReadiness {
  claude: boolean;
  codex: boolean;
  github: boolean;
}

/** The load of a machine. Each byte count is null while the runner has not measured it yet. */
export interface SessionMachineLoad {
  cpuPercent: number | null;
  memoryAvailableBytes: number | null;
  diskFreeBytes: number | null;
  runningThreads: number;
  maxThreads: number;
}

/** One machine that can run a session of an agent. */
export interface SessionMachine {
  /** `HOME_MACHINE_ID`, or the id of a runner. */
  id: string;
  name: string;
  kind: "home" | "computer";
  /** False for a runner that is offline now: the menu shows it greyed, and it cannot be chosen. */
  online: boolean;
  /** v2 only: a headless server, or a desktop app on the v2 transport. Absent from a v1 answer. */
  machineKind?: "server" | "desktop";
  /** v2 only: the trust the home bound at pairing. Absent from a v1 answer. */
  trust?: "strict" | "owner-server";
  /** v2 only: absent while the runner has not reported it yet. */
  readiness?: SessionMachineReadiness;
  /** v2 only: absent while the runner has not reported it yet. */
  load?: SessionMachineLoad;
  /** The home only suggests a move when the current machine is busy. */
  suggestedMachineId?: string;
  busy?: boolean;
  /**
   * The home accounts (`runOnAccountKey`) that this machine is signed in to. Present only for a
   * runner that the home can compare. Absent from an older host, which refuses the move itself.
   */
  sameAccounts?: string[];
}

/**
 * The account that a chat needs, or undefined when it did not choose one: the own sign-in of a
 * provider ("default") is not a specific account. `provider:id` names one account. `provider:pool`
 * means any account of the pool: the pool chose this account, not a person.
 */
export function runOnAccountKey(chat: {
  provider: string;
  /** The account that the thread chose for itself. */
  threadAccountId?: string | null | undefined;
  /** The account of the agent, when the thread runs on the provider of the agent. */
  agentAccountId?: string | null | undefined;
  pinnedAccountId?: string | null | undefined;
  pooled?: boolean;
}): string | undefined {
  const specific = (id: string | null | undefined) => (id && id !== DEFAULT_PROVIDER_ACCOUNT_ID ? id : undefined);
  if (chat.threadAccountId) {
    const own = specific(chat.threadAccountId);
    return own && `${chat.provider}:${own}`;
  }
  const account = specific(chat.agentAccountId);
  if (!account) return undefined;
  return `${chat.provider}:${chat.pooled && chat.pinnedAccountId !== account ? "pool" : account}`;
}

/** One paired independent server: its own host with its own threads, opened in a browser. */
export interface IndependentServer {
  /** The id of the independent server. */
  id: string;
  /** A safe origin only: `https://` with no credentials, path, query or fragment. */
  url: string;
}

export interface SessionMachines {
  agentId: string;
  machines: SessionMachine[];
  /** Paired independent servers, named only on `machinesV2` with `independent-threads-v1`. */
  independentServers?: IndependentServer[];
}

/**
 * Whether a URL is a safe independent server origin: `https://` with no credentials, path, query
 * or fragment, or `http://127.0.0.1[:port]` for local tests. Anything else is dropped.
 */
export function isSafeIndependentServerUrl(value: unknown): value is string {
  if (!isString(value)) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return (
    parsed.origin === value &&
    (parsed.protocol === "https:" || (parsed.protocol === "http:" && parsed.hostname === "127.0.0.1"))
  );
}

function isIndependentServer(value: unknown): value is IndependentServer {
  return isDynamicRecord(value) && isString(value.id) && value.id !== "" && isSafeIndependentServerUrl(value.url);
}

/** The sessions of an agent that run on a runner. A session that is not named runs on the home. */
export interface AgentSessionPlacements {
  agentId: string;
  /** The runner of the agent's own chat, or null for the home. */
  chat: string | null;
  /** Already pinned by Auto, including threads that run on the home. */
  autoTaskIds?: string[];
  threads: Array<{ taskId: string; runOn: string }>;
}

export interface UpdateSessionPlacementInput {
  agentId: string;
  /** Null for the agent's own chat. */
  taskId: string | null;
  /** A runner id, or null for the home. */
  runOn: string | null;
}

/**
 * How the work of a moved session went with it. `moved`: its work folder is a git repository with a
 * remote, and the new machine has the work on `branch`. `not-git`, `no-remote`: nothing moved, the files
 * stay on the old machine. `failed`: the new machine could not fetch `branch`. `none`: no move was needed
 * (a new session, or the same machine).
 */
export type SessionWorkMove = "moved" | "not-git" | "no-remote" | "failed" | "none";

export interface SessionPlacementResult {
  work: SessionWorkMove;
  branch: string | null;
}

/** One joined server, and whether its bots may run sessions on this computer. */
export interface SessionRunnerServer {
  serverId: string;
  serverName: string;
  /** The user let this server's bots run sessions here. It starts off. */
  enabled: boolean;
  /** The host can use this computer as a runner (`session-runner-v1`). False for an older host. */
  supported: boolean;
  v2?: boolean;
  /** The host keeps the turns while this computer restarts into an update (`session-runner-pause-v1`). */
  pause?: boolean;
  connected: boolean;
}

/** A session of a bot on a joined server that runs on this computer now. */
export interface SessionRunnerSession {
  serverId: string;
  serverName: string;
  /** The key the host gave the session. */
  sessionKey: string;
  agentName: string;
  title: string;
  provider: string;
  workFolder: string;
  startedAt: number;
  /** True while a provider request of this session runs. */
  busy: boolean;
}

export interface SetSessionRunnerServerInput {
  serverId: string;
  enabled: boolean;
}

const MACHINE_KINDS: readonly string[] = ["server", "desktop"];
const MACHINE_TRUSTS: readonly string[] = ["strict", "owner-server"];

export function isSessionMachineReadiness(value: unknown): value is SessionMachineReadiness {
  return (
    isDynamicRecord(value) &&
    typeof value.claude === "boolean" &&
    typeof value.codex === "boolean" &&
    typeof value.github === "boolean"
  );
}

export function isSessionMachineLoad(value: unknown): value is SessionMachineLoad {
  return (
    isDynamicRecord(value) &&
    (value.cpuPercent === null || isNumber(value.cpuPercent)) &&
    (value.memoryAvailableBytes === null || isNumber(value.memoryAvailableBytes)) &&
    (value.diskFreeBytes === null || isNumber(value.diskFreeBytes)) &&
    isNumber(value.runningThreads) &&
    isNumber(value.maxThreads)
  );
}

function isSessionMachine(value: unknown): value is SessionMachine {
  return (
    isDynamicRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    (value.kind === "home" || value.kind === "computer") &&
    typeof value.online === "boolean" &&
    (value.machineKind === undefined || (isString(value.machineKind) && MACHINE_KINDS.includes(value.machineKind))) &&
    (value.trust === undefined || (isString(value.trust) && MACHINE_TRUSTS.includes(value.trust))) &&
    (value.readiness === undefined || isSessionMachineReadiness(value.readiness)) &&
    (value.load === undefined || isSessionMachineLoad(value.load)) &&
    (value.suggestedMachineId === undefined || isString(value.suggestedMachineId)) &&
    (value.sameAccounts === undefined || (Array.isArray(value.sameAccounts) && value.sameAccounts.every(isString))) &&
    (value.busy === undefined || typeof value.busy === "boolean")
  );
}

export function isSessionMachines(value: unknown): value is SessionMachines {
  return (
    isDynamicRecord(value) &&
    isString(value.agentId) &&
    Array.isArray(value.machines) &&
    value.machines.every(isSessionMachine) &&
    (value.independentServers === undefined ||
      (Array.isArray(value.independentServers) && value.independentServers.every(isIndependentServer)))
  );
}

export function isAgentSessionPlacements(value: unknown): value is AgentSessionPlacements {
  return (
    isDynamicRecord(value) &&
    isString(value.agentId) &&
    (value.chat === null || isString(value.chat)) &&
    (value.autoTaskIds === undefined || (Array.isArray(value.autoTaskIds) && value.autoTaskIds.every(isString))) &&
    Array.isArray(value.threads) &&
    value.threads.every((entry) => isDynamicRecord(entry) && isString(entry.taskId) && isString(entry.runOn))
  );
}

const WORK_MOVES: readonly string[] = ["moved", "not-git", "no-remote", "failed", "none"];

export function isSessionPlacementResult(value: unknown): value is SessionPlacementResult {
  return (
    isDynamicRecord(value) &&
    isString(value.work) &&
    WORK_MOVES.includes(value.work) &&
    (value.branch === null || isString(value.branch))
  );
}

export function decodeSessionRunnerServers(value: unknown): SessionRunnerServer[] {
  if (!Array.isArray(value)) throw new Error("Invalid session runner servers.");
  return value.map((server) => {
    if (
      !isDynamicRecord(server) ||
      !isString(server.serverId) ||
      !isString(server.serverName) ||
      typeof server.enabled !== "boolean" ||
      typeof server.supported !== "boolean" ||
      typeof server.connected !== "boolean"
    )
      throw new Error("Invalid session runner server.");
    return {
      serverId: server.serverId,
      serverName: server.serverName,
      enabled: server.enabled,
      supported: server.supported,
      connected: server.connected,
    };
  });
}

export function decodeSessionRunnerSessions(value: unknown): SessionRunnerSession[] {
  if (!Array.isArray(value)) throw new Error("Invalid session runner sessions.");
  return value.map((session) => {
    if (
      !isDynamicRecord(session) ||
      !isString(session.serverId) ||
      !isString(session.serverName) ||
      !isString(session.sessionKey) ||
      !isString(session.agentName) ||
      !isString(session.title) ||
      !isString(session.provider) ||
      !isString(session.workFolder) ||
      typeof session.startedAt !== "number" ||
      typeof session.busy !== "boolean"
    )
      throw new Error("Invalid session runner session.");
    return {
      serverId: session.serverId,
      serverName: session.serverName,
      sessionKey: session.sessionKey,
      agentName: session.agentName,
      title: session.title,
      provider: session.provider,
      workFolder: session.workFolder,
      startedAt: session.startedAt,
      busy: session.busy,
    };
  });
}
