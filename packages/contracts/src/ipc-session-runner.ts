import { isDynamicRecord, isString } from "./runtime-values";

// Where an agent session runs. The agent lives on one server, its home, and its chats, memories and
// history stay there. Each session (the agent's own chat, or one side thread) can run its agent process
// on the home or on a runner: the desktop app of the member who owns the agent, connected to that
// server (`session-runner-v1`, `agent-thread-placement-v1`).

/** The machine id of the home server itself. A stored placement of null means this machine. */
export const HOME_MACHINE_ID = "home";

/** One machine that can run a session of an agent. */
export interface SessionMachine {
  /** `HOME_MACHINE_ID`, or the id of a runner. */
  id: string;
  name: string;
  kind: "home" | "computer";
  /** False for a runner that is offline now: the menu shows it greyed, and it cannot be chosen. */
  online: boolean;
}

export interface SessionMachines {
  agentId: string;
  machines: SessionMachine[];
}

/** The sessions of an agent that run on a runner. A session that is not named runs on the home. */
export interface AgentSessionPlacements {
  agentId: string;
  /** The runner of the agent's own chat, or null for the home. */
  chat: string | null;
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

export function isSessionMachines(value: unknown): value is SessionMachines {
  return (
    isDynamicRecord(value) &&
    isString(value.agentId) &&
    Array.isArray(value.machines) &&
    value.machines.every(
      (machine) =>
        isDynamicRecord(machine) &&
        isString(machine.id) &&
        isString(machine.name) &&
        (machine.kind === "home" || machine.kind === "computer") &&
        typeof machine.online === "boolean",
    )
  );
}

export function isAgentSessionPlacements(value: unknown): value is AgentSessionPlacements {
  return (
    isDynamicRecord(value) &&
    isString(value.agentId) &&
    (value.chat === null || isString(value.chat)) &&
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
