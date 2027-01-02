import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isAgentProvider } from "@pokebots/contracts/agent-providers";
import type { SessionRunnerServer, SessionRunnerSession } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { SESSION_RUNNER_PAUSE_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-pause-v1";
import {
  SESSION_RUNNER_NAME_MAX_LENGTH,
  SESSION_RUNNER_OUT_MAX_MESSAGES,
  SESSION_RUNNER_PAYLOAD_MAX_LENGTH,
  SESSION_RUNNER_PROVIDERS_MAX,
  SESSION_RUNNER_ROUTES,
  SESSION_RUNNER_STATE_INTERVAL_MS,
  type SessionRunnerCallEvent,
  type SessionRunnerFailure,
  type SessionRunnerFailureKind,
  type SessionRunnerOpened,
  type SessionRunnerOutMessage,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import { SESSION_RUNNER_V2_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, redactSecrets, redactText, toLogValue } from "@pokebots/logging";
import { Cause, Effect } from "effect";
import { readCapturedSteps } from "../backend/agent/handoff-tool-steps";
import {
  type AgentClient,
  AgentProcessExitError,
  type AgentProvider,
  MissingClaudeSessionError,
  MissingPiSessionError,
  ProviderSessionBusyError,
  ProviderStoppedError,
  ProviderTurnActiveError,
  RequestTimeoutError,
} from "../backend/agent-client";
import { getRecord, getString } from "../backend/protocol";
import { ProviderClientOperationError } from "../backend/provider-client-effects";
import {
  materializeRunnerAttachments,
  RUNNER_ATTACHMENT_FIELD,
  RunnerAttachmentError,
  removeRunnerAttachments,
} from "../backend/session-runner/runner-attachments";
import { isRunnerRequestMethod } from "../backend/session-runner/runner-requests";
import {
  RUNNER_ACCOUNT_CHANGED_MESSAGE,
  RUNNER_FULL_MESSAGE,
  RUNNER_IDLE_CLOSED_MESSAGE,
} from "../backend/session-runner/session-runner-port";
import type { RemoteWorkflowError } from "./remote-service-effects";
import {
  runnerMaxThreads,
  SessionRunnerMetrics,
  type SessionRunnerMetricsDeps,
  type SessionRunnerSnapshot,
  threadLimitReached,
} from "./session-runner-metrics";
import { sanitizeRunnerRequest } from "./session-runner-params";
import { fetchSessionWork, pushSessionWork, sessionWorkFolder } from "./session-runner-work";

// The desktop end of `session-runner-v1`: the bots of a joined server run sessions on this computer,
// when the user turned that on for that server. The host sends the provider protocol of a session as
// `session-runner-call` events; this client starts the provider CLI here, with this computer's own
// sign-ins, in a work folder of the session, and sends the answers and the provider's messages to `out`.
// A call from a server whose switch is off is refused, so a host cannot use a computer that the user did
// not offer. No Electron import: scripts and tests load this file.

const logger = createPokebotsLogger("session-runner-client");
// The provider log records counts only. The payload can contain provider output.
const recoveryLogger = createPokebotsLogger("session-runner-recovery");

/** The most UTF-16 units of one `out` body, under the host's 1 MiB body limit. */
const OUT_BODY_MAX_LENGTH = 800_000;
const GOODBYE_TIMEOUT_MS = 2_000;
/** How long a quit into an update waits for the calls that run, then for the messages that wait. */
const PAUSE_SETTLE_MS = 1_000;
const TOO_LARGE = "The answer is too large.";
/** A session is idle only after this long without a call or a notification, so quiet work is not closed. */
const IDLE_CLOSE_AFTER_MS = 300_000;
/**
 * Periodic state refresh interval. Older hosts expire runners after 3 * SESSION_RUNNER_STATE_INTERVAL_MS
 * (90 s), so 45 s gives a 2x safety margin while cutting periodic keepalives by a third.
 */
const HEARTBEAT_INTERVAL_MS = Math.floor(SESSION_RUNNER_STATE_INTERVAL_MS * 1.5);
/** Skip a periodic keepalive if this server was announced within this window with the same payload. */
const HEARTBEAT_MIN_GAP_MS = HEARTBEAT_INTERVAL_MS - 5_000;
/** Stagger periodic keepalives across multiple servers so they do not burst on one tick. */
const HEARTBEAT_STAGGER_MS = 250;

/** The id of this computer as a runner: a random UUID kept in `path`, the same for every server. */
export function readOrCreateRunnerId(path: string): string {
  const read = () => {
    try {
      const text = readFileSync(path, "utf8").trim();
      return /^[A-Za-z0-9_-]{8,128}$/u.test(text) ? text : null;
    } catch {
      return null;
    }
  };
  const existing = read();
  if (existing) return existing;
  const id = randomUUID();
  try {
    writeFileSync(path, id, { mode: 0o600, flag: "wx" });
    return id;
  } catch {
    // Another call wrote it first, or the file was unreadable: use what is there, else a single-run id.
    return read() ?? id;
  }
}

/**
 * The id that one server knows this computer by. Each server gets its own, so the operator of one
 * server cannot learn the id that another server uses, nor claim it there before the user does.
 */
export function serverRunnerId(runnerId: string, serverId: string): string {
  return createHash("sha256").update(`${runnerId}\n${serverId}`).digest("base64url").slice(0, 32);
}

const defaultSessionWorkRoot = (): string => join(homedir(), "Pokebots", "Sessions");

type SendBody =
  | {
      runnerId: string;
      available: boolean;
      machineName: string;
      providers: string[];
      kind?: "desktop";
      load?: SessionRunnerSnapshot["load"];
      readiness?: SessionRunnerSnapshot["readiness"];
      busy?: boolean;
    }
  | { messages: SessionRunnerOutMessage[] }
  | { runnerId: string };

export interface SessionRunnerClientOptions {
  /** The keyed digest of the account that this computer's CLI of `provider` uses, or null. */
  workspaceFor?: (agentId: string) => string | null;
  accountDigest?: (provider: AgentProvider) => string | null;
  acceptManagedAttachments?: boolean;
  servers: () => readonly SessionRunnerServer[];
  /** Turns the switch of a server off, for Stop. */
  disable: (serverId: string) => Effect.Effect<void, RemoteWorkflowError>;
  send: (serverId: string, path: string, body: SendBody) => Effect.Effect<unknown, RemoteWorkflowError>;
  createClient: (provider: AgentProvider) => AgentClient;
  providers: () => string[];
  machineName: () => string;
  runnerId: () => string;
  workRoot?: () => string;
  now?: () => number;
  /** Data dir for the heartbeat sampler. Headless runners pass their runner dir. */
  dataPath?: string;
  metricsDeps?: SessionRunnerMetricsDeps;
}

function isV2Server(server: SessionRunnerServer): boolean {
  return server.v2 === true;
}

const TURN_COMPLETED_METHOD = "turn/completed";
const TURN_STARTED_METHOD = "turn/started";

interface Session {
  readonly serverId: string;
  readonly sessionKey: string;
  readonly client: AgentClient;
  readonly serverName: string;
  readonly agentName: string;
  readonly title: string;
  readonly provider: AgentProvider;
  readonly agentId: string;
  readonly workFolder: string;
  readonly startedAt: number;
  externalThreadId: string | null;
  lastUsedAt: number;
  /** A turn runs, also one that the provider started itself after its background work ended. */
  turnActive: boolean;
  running: number;
  turns: number;
  /** The files that the turns of this session carried in, outside the work folder. Removed on drop. */
  readonly attachments: Set<string>;
  /** The account digest when the provider of this session started. */
  readonly account: string | null;
}

interface OutQueue {
  messages: SessionRunnerOutMessage[];
  flushing: Promise<void> | null;
}

interface ExitRetries {
  /** The session key and whether the close was the normal idle close. */
  pending: Map<string, boolean>;
  /** Ignore an old acknowledgement after another state request or disconnect. */
  stateRequest: number;
  /** The last successful announcement. Each one allows one retry of a failed batch. */
  announced: number;
  failedAt: number;
}

export class SessionRunnerClient {
  readonly #options: SessionRunnerClientOptions;
  readonly #now: () => number;
  readonly #announced = new Set<string>();
  readonly #lastAnnouncedAt = new Map<string, number>();
  readonly #lastAnnouncedPayload = new Map<string, string>();
  readonly #staggerTimers = new Set<ReturnType<typeof setTimeout>>();
  /** serverId, then sessionKey. */
  readonly #sessions = new Map<string, Map<string, Session>>();
  readonly #stopped = new Set<string>();
  readonly #queues = new Map<string, OutQueue>();
  readonly #exitRetries = new Map<string, ExitRetries>();
  readonly #listeners = new Set<(sessions: SessionRunnerSession[]) => void>();
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  #started = false;
  #disposed = false;
  /** Quits into an update: a new call gets no answer, and the pause then puts it back in the host's queue. */
  #leaving = false;
  /** The servers that keep their turns for this computer. Nothing more goes to them. */
  readonly #paused = new Set<string>();
  #metrics: SessionRunnerMetrics | null = null;
  #activeTurns = 0;
  #pendingCalls = 0;

  constructor(options: SessionRunnerClientOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  start(): void {
    if (this.#started || this.#disposed) return;
    this.#started = true;
    this.reconcile();
  }

  /** The servers or the switches changed: tell each host what is true now. */
  readonly reconcile = (): void => {
    if (this.#disposed) return;
    this.#syncMetrics();
    this.#announce(false);
    const enabled = new Set(
      this.#options
        .servers()
        .filter((server) => server.enabled)
        .map((server) => server.serverId),
    );
    for (const serverId of [...this.#sessions.keys()]) {
      if (!this.#allowed(serverId))
        this.#endServer(serverId, "This computer is no longer available to run sessions for this server.");
    }
    for (const serverId of [...this.#stopped]) if (!enabled.has(serverId)) this.#stopped.delete(serverId);
  };

  onSessionsChanged(listener: (sessions: SessionRunnerSession[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  sessions(): SessionRunnerSession[] {
    const result: SessionRunnerSession[] = [];
    for (const [serverId, sessions] of this.#sessions)
      for (const session of sessions.values())
        result.push({
          serverId,
          serverName: session.serverName,
          sessionKey: session.sessionKey,
          agentName: session.agentName,
          title: session.title,
          provider: session.provider,
          workFolder: session.workFolder,
          startedAt: session.startedAt,
          busy: session.running > 0,
        });
    return result;
  }

  /** A turn outlives the reply to turn/start. Keep its final messages until the host receives them. */
  hasActiveWork(): boolean {
    return this.#pendingCalls > 0 || this.#activeTurns > 0 || this.#queues.size > 0 || this.#runsBackgroundWork();
  }

  /** Subagents and commands that run with no turn. Only an automatic update waits for them. */
  #runsBackgroundWork(): boolean {
    return [...this.#sessions.values()].some((sessions) =>
      [...sessions.values()].some(
        ({ client, externalThreadId, turnActive }) =>
          // The provider can start a turn itself when its background work ends.
          turnActive ||
          (externalThreadId !== null && (client.runningBackgroundWork?.(externalThreadId).length ?? 0) > 0),
      ),
    );
  }

  /**
   * Whether a session works for a server that cannot keep it while this computer restarts. Such a server
   * fails the turn when this computer goes away.
   */
  runsWorkWithoutPause(): boolean {
    const keeps = new Set(
      this.#options
        .servers()
        .filter((server) => server.pause === true)
        .map((server) => server.serverId),
    );
    return [...this.#sessions].some(
      ([serverId, sessions]) =>
        !keeps.has(serverId) && [...sessions.values()].some((session) => session.turns > 0 || session.running > 0),
    );
  }

  /** When the oldest session started, or null while no session of a server runs here. */
  activeSince(): number | null {
    let earliest: number | null = null;
    for (const sessions of this.#sessions.values())
      for (const session of sessions.values())
        if (earliest === null || session.startedAt < earliest) earliest = session.startedAt;
    return earliest;
  }

  /** The user turned a stopped server on again: its calls are taken again. */
  resume(serverId: string): void {
    this.#stopped.delete(serverId);
    this.reconcile();
  }

  /** Stop: the sessions of that server end now, and its switch goes off. */
  readonly stop = Effect.fn("SessionRunnerClient.stop")(function* (this: SessionRunnerClient, serverId: string) {
    this.#stopped.add(serverId);
    this.#exitRetries.delete(serverId);
    this.#endServer(serverId, "The user stopped sessions on this computer.");
    yield* this.#options.disable(serverId);
    this.reconcile();
  }).bind(this);

  readonly handleCall = (serverId: string, event: SessionRunnerCallEvent): void => {
    if (this.#disposed || this.#leaving) return;
    this.#pendingCalls += 1;
    void this.#answer(serverId, event)
      .catch((error) => logger.warn("A session runner call failed.", toLogValue(error)))
      .finally(() => {
        this.#pendingCalls -= 1;
      });
  };

  /** `returnsAfterUpdate`: this app restarts into an update, so the servers that can keep their turns do. */
  async dispose({ returnsAfterUpdate = false }: { returnsAfterUpdate?: boolean } = {}): Promise<void> {
    if (returnsAfterUpdate) await this.#pause();
    this.#disposed = true;
    this.#exitRetries.clear();
    this.#started = false;
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#heartbeat = null;
    for (const timer of this.#staggerTimers) clearTimeout(timer);
    this.#staggerTimers.clear();
    this.#metrics?.stop();
    this.#metrics = null;
    for (const serverId of [...this.#sessions.keys()])
      this.#endServer(serverId, "The session runner is shutting down.");
    const flushes = [...this.#queues.values()].map((queue) => queue.flushing ?? Promise.resolve());
    const goodbyes = [...this.#announced].map((serverId) =>
      Effect.runPromise(
        this.#options.send(serverId, this.#statePath(serverId), this.#stateBody(serverId, false)).pipe(
          Effect.timeoutOrElse({ duration: GOODBYE_TIMEOUT_MS, orElse: () => Effect.void }),
          Effect.catchCause(() => Effect.void),
        ),
      ),
    );
    this.#announced.clear();
    this.#lastAnnouncedAt.clear();
    this.#lastAnnouncedPayload.clear();
    await Promise.race([
      Promise.all([...flushes, ...goodbyes]),
      new Promise<void>((resolve) => setTimeout(resolve, GOODBYE_TIMEOUT_MS).unref?.()),
    ]);
  }

  /**
   * Tells each server that can keep its turns that this computer comes back, and stops its sessions with no
   * `exit`. A server that does not answer gets the exits and the goodbye of a usual stop.
   */
  async #pause(): Promise<void> {
    this.#leaving = true;
    this.#exitRetries.clear();
    const servers = this.#options
      .servers()
      .filter(
        (server) => server.pause === true && this.#announced.has(server.serverId) && this.#allowed(server.serverId),
      );
    if (servers.length === 0) return;
    // A turn that starts now gets its answer first, so the server knows the turn that it continues.
    const until = Date.now() + PAUSE_SETTLE_MS;
    while (this.#pendingCalls > 0 && Date.now() < until) await delay(20);
    await Promise.all(
      servers.map(async ({ serverId }) => {
        const flushing = this.#queues.get(serverId)?.flushing;
        // From here the server hears nothing of these sessions, so a stopped turn does not look ended.
        this.#paused.add(serverId);
        for (const session of this.#sessions.get(serverId)?.values() ?? []) this.#stopClient(session.client);
        if (flushing) await Promise.race([flushing, delay(PAUSE_SETTLE_MS)]);
        const kept = await Effect.runPromise(
          this.#options
            .send(serverId, SESSION_RUNNER_PAUSE_ROUTES.pause, {
              runnerId: serverRunnerId(this.#options.runnerId(), serverId),
            })
            .pipe(
              Effect.as(true),
              Effect.timeoutOrElse({ duration: GOODBYE_TIMEOUT_MS, orElse: () => Effect.succeed(false) }),
              Effect.catchCause(() => Effect.succeed(false)),
            ),
        );
        if (kept) {
          this.#sessions.delete(serverId);
          this.#announced.delete(serverId);
        } else this.#paused.delete(serverId);
      }),
    );
  }

  #allowed(serverId: string): SessionRunnerServer | null {
    if (this.#stopped.has(serverId)) return null;
    const server = this.#options.servers().find((candidate) => candidate.serverId === serverId);
    return !this.#disposed && server?.enabled && server.supported && server.connected ? server : null;
  }

  /** The client owns the sampler while at least one enabled v2 server uses this computer. */
  #syncMetrics(): void {
    const wants = this.#options.servers().some((server) => server.enabled && isV2Server(server));
    if (wants && !this.#metrics) {
      const metrics = new SessionRunnerMetrics(this.#options.dataPath ?? defaultSessionWorkRoot(), {
        ...this.#options.metricsDeps,
        onFirstSample: () => {
          this.#options.metricsDeps?.onFirstSample?.();
          this.#announce(false);
        },
        onBusyChanged: () => {
          this.#options.metricsDeps?.onBusyChanged?.();
          this.#announce(false);
        },
      });
      metrics.start();
      this.#metrics = metrics;
    } else if (!wants && this.#metrics) {
      this.#metrics.stop();
      this.#metrics = null;
    }
  }

  #statePath(serverId: string): string {
    const server = this.#options.servers().find((candidate) => candidate.serverId === serverId);
    return server && isV2Server(server) ? SESSION_RUNNER_V2_ROUTES.desktopState : SESSION_RUNNER_ROUTES.state;
  }

  #stateBody(serverId: string, available: boolean) {
    const base = {
      runnerId: serverRunnerId(this.#options.runnerId(), serverId),
      available,
      machineName: this.#options.machineName().slice(0, SESSION_RUNNER_NAME_MAX_LENGTH),
      providers: this.#options
        .providers()
        .map((provider) => provider.slice(0, 64))
        .slice(0, SESSION_RUNNER_PROVIDERS_MAX),
    };
    const server = this.#options.servers().find((candidate) => candidate.serverId === serverId);
    if (!server || !isV2Server(server)) return base;
    const snapshot = this.#metrics?.snapshot(this.#activeTurns, runnerMaxThreads());
    return { ...base, kind: "desktop" as const, ...snapshot };
  }

  #releaseTurns(session: Session): void {
    if (session.turns <= 0) return;
    this.#activeTurns = Math.max(0, this.#activeTurns - session.turns);
    session.turns = 0;
    this.#announce(false);
  }

  #completeTurn(session: Session): void {
    if (session.turns <= 0) return;
    session.turns -= 1;
    this.#activeTurns = Math.max(0, this.#activeTurns - 1);
    this.#announce(false);
  }

  #startTurn(session: Session): void {
    session.turns += 1;
    this.#activeTurns += 1;
    this.#announce(false);
  }

  #syncHeartbeat(hasActiveTarget: boolean): void {
    const needed = this.#started && !this.#disposed && (this.#announced.size > 0 || hasActiveTarget);
    if (needed && !this.#heartbeat) {
      this.#heartbeat = setInterval(() => {
        this.#closeIdle();
        this.#announce(true);
      }, HEARTBEAT_INTERVAL_MS);
      this.#heartbeat.unref?.();
    } else if (!needed && this.#heartbeat) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }

  #sendState(serverId: string, path: string, wanted: boolean, body: SendBody): void {
    if (this.#disposed || this.#leaving) return;
    const retries = wanted ? this.#exitRetries.get(serverId) : undefined;
    const request = retries ? ++retries.stateRequest : 0;
    void Effect.runPromise(
      this.#options.send(serverId, path, body).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (
              !retries ||
              this.#exitRetries.get(serverId) !== retries ||
              retries.stateRequest !== request ||
              !this.#allowed(serverId)
            )
              return;
            retries.announced = request;
            if (retries.pending.size > 0) this.#startFlush(serverId);
          }),
        ),
        Effect.catch((failure) =>
          Effect.sync(() => {
            // Sent again at the next change or heartbeat.
            if (wanted) {
              this.#announced.delete(serverId);
              this.#lastAnnouncedAt.delete(serverId);
              this.#lastAnnouncedPayload.delete(serverId);
            }
            logger.warn("A server was not told whether this computer runs sessions.", toLogValue(failure.cause));
          }),
        ),
      ),
    ).catch(() => undefined);
  }

  #announce(repeat: boolean): void {
    // A state after the pause would say that this computer is back, and the server would start its turns here.
    if (this.#disposed || this.#leaving) return;
    const now = this.#now();
    let hasActiveTarget = false;
    let staggerIndex = 0;
    const servers = this.#options.servers();
    const eligible = new Set(
      servers
        .filter(
          (server) => server.enabled && !this.#stopped.has(server.serverId) && (server.supported || !server.connected),
        )
        .map((server) => server.serverId),
    );
    for (const serverId of this.#exitRetries.keys()) if (!eligible.has(serverId)) this.#exitRetries.delete(serverId);
    for (const serverId of eligible) {
      if (!this.#exitRetries.has(serverId))
        this.#exitRetries.set(serverId, { pending: new Map(), stateRequest: 0, announced: 0, failedAt: 0 });
    }
    for (const server of servers) {
      if (!server.supported || !server.connected) {
        if (!server.connected) {
          const retries = this.#exitRetries.get(server.serverId);
          if (retries) {
            retries.stateRequest += 1;
            retries.failedAt = retries.announced;
          }
          this.#announced.delete(server.serverId);
          this.#lastAnnouncedAt.delete(server.serverId);
          this.#lastAnnouncedPayload.delete(server.serverId);
        }
        continue;
      }
      const wanted = server.enabled && !this.#stopped.has(server.serverId);
      if (wanted) hasActiveTarget = true;
      const announced = this.#announced.has(server.serverId);
      if (!wanted && !announced) continue;
      const body = this.#stateBody(server.serverId, wanted);
      const serialized = JSON.stringify(body);
      const payloadUnchanged = this.#lastAnnouncedPayload.get(server.serverId) === serialized;
      if (wanted && announced && payloadUnchanged) {
        if (!repeat) continue;
        const lastSentAt = this.#lastAnnouncedAt.get(server.serverId) ?? 0;
        if (now - lastSentAt < HEARTBEAT_MIN_GAP_MS) continue;
      }
      if (wanted) {
        this.#announced.add(server.serverId);
        this.#lastAnnouncedAt.set(server.serverId, now);
        this.#lastAnnouncedPayload.set(server.serverId, serialized);
      } else {
        this.#announced.delete(server.serverId);
        this.#lastAnnouncedAt.delete(server.serverId);
        this.#lastAnnouncedPayload.delete(server.serverId);
      }
      const path = isV2Server(server) ? SESSION_RUNNER_V2_ROUTES.desktopState : SESSION_RUNNER_ROUTES.state;
      const delayMs = repeat ? staggerIndex * HEARTBEAT_STAGGER_MS : 0;
      if (repeat) staggerIndex += 1;
      if (delayMs > 0) {
        const timer = setTimeout(() => {
          this.#staggerTimers.delete(timer);
          this.#sendState(server.serverId, path, wanted, body);
        }, delayMs);
        timer.unref?.();
        this.#staggerTimers.add(timer);
      } else {
        this.#sendState(server.serverId, path, wanted, body);
      }
    }
    this.#syncHeartbeat(hasActiveTarget);
  }

  #emitSessions(): void {
    const sessions = this.sessions();
    for (const listener of this.#listeners) {
      try {
        listener(sessions);
      } catch (error) {
        logger.warn("A session runner listener failed.", toLogValue(error));
      }
    }
  }

  /** Ends every session of a server: the clients stop, which aborts their runs, and the host hears it. */
  #endServer(serverId: string, reason: string): void {
    const sessions = this.#sessions.get(serverId);
    if (!sessions) return;
    this.#sessions.delete(serverId);
    for (const session of sessions.values()) {
      this.#releaseTurns(session);
      this.#stopClient(session.client);
      this.#enqueue(serverId, {
        kind: "exit",
        payload: reason,
        sessionKey: session.sessionKey,
      });
    }
    this.#emitSessions();
  }

  #stopClient(client: AgentClient): void {
    void Effect.runPromise(client.stop().pipe(Effect.catchCause(() => Effect.void))).catch(() => undefined);
  }

  #drop(session: Session): boolean {
    const sessions = this.#sessions.get(session.serverId);
    if (sessions?.get(session.sessionKey) !== session) return false;
    sessions.delete(session.sessionKey);
    if (sessions.size === 0) this.#sessions.delete(session.serverId);
    this.#releaseTurns(session);
    if (session.attachments.size > 0) {
      const files = [...session.attachments];
      session.attachments.clear();
      for (const dir of files) void removeRunnerAttachments(dir);
    }
    this.#emitSessions();
    return true;
  }

  // ---- out queue ----

  #enqueue(serverId: string, message: SessionRunnerOutMessage): void {
    if (this.#paused.has(serverId)) return;
    let item = { ...message, payload: redactSecrets(message.payload) };
    if (item.payload.length > SESSION_RUNNER_PAYLOAD_MAX_LENGTH) {
      if (item.kind !== "reply") {
        logger.warn("A message of a session was too large and was dropped.", { kind: item.kind });
        return;
      }
      item = {
        ...item,
        ok: false,
        payload: JSON.stringify({ message: TOO_LARGE, kind: "other" } satisfies SessionRunnerFailure),
      };
    }
    this.#outQueue(serverId).messages.push(item);
    this.#startFlush(serverId);
  }

  #outQueue(serverId: string): OutQueue {
    let queue = this.#queues.get(serverId);
    if (!queue) {
      queue = { messages: [], flushing: null };
      this.#queues.set(serverId, queue);
    }
    return queue;
  }

  #startFlush(serverId: string): void {
    const queue = this.#outQueue(serverId);
    if (queue.flushing) return;
    queue.flushing = this.#flush(serverId, queue).finally(() => {
      queue.flushing = null;
    });
  }

  async #flush(serverId: string, queue: OutQueue): Promise<void> {
    // One batch at a time keeps the order of replies and notifications.
    for (;;) {
      const retries = this.#exitRetries.get(serverId);
      const announced = retries?.announced ?? 0;
      if (retries && retries.pending.size > 0 && announced > retries.failedAt && this.#allowed(serverId)) {
        // The host removes a session by its unique key and ignores a second exit.
        // It supplies the standard stop reason for an empty payload. Never replay a provider request.
        const messages: SessionRunnerOutMessage[] = [...retries.pending].map(([sessionKey, idle]) => ({
          kind: "exit",
          sessionKey,
          payload: idle ? RUNNER_IDLE_CLOSED_MESSAGE : "",
        }));
        try {
          await Effect.runPromise(this.#options.send(serverId, SESSION_RUNNER_ROUTES.out, { messages }));
          retries.pending.clear();
          recoveryLogger.info("Resent session exit notices.", { count: messages.length });
        } catch {
          retries.failedAt = Math.max(retries.failedAt, announced);
          recoveryLogger.warn("Session exit notices were not sent again.", { count: messages.length });
        }
        continue;
      }

      if (queue.messages.length === 0) break;
      const batch: SessionRunnerOutMessage[] = [];
      let size = 0;
      while (queue.messages.length > 0 && batch.length < SESSION_RUNNER_OUT_MAX_MESSAGES) {
        const next = queue.messages[0];
        if (!next) break;
        const length = next.payload.length + 200;
        if (batch.length > 0 && size + length > OUT_BODY_MAX_LENGTH) break;
        batch.push(next);
        size += length;
        queue.messages.shift();
      }
      try {
        await Effect.runPromise(this.#options.send(serverId, SESSION_RUNNER_ROUTES.out, { messages: batch }));
      } catch {
        let droppedExits = 0;
        if (retries && this.#exitRetries.get(serverId) === retries) {
          // A newer announcement may have succeeded while this send was in flight.
          retries.failedAt = Math.max(retries.failedAt, announced);
          for (const { kind, sessionKey, payload } of batch) {
            if (kind !== "exit" || !sessionKey || this.#find(serverId, sessionKey) || retries.pending.has(sessionKey))
              continue;
            if (retries.pending.size < SESSION_RUNNER_OUT_MAX_MESSAGES)
              retries.pending.set(sessionKey, payload === RUNNER_IDLE_CLOSED_MESSAGE);
            else droppedExits += 1;
          }
        }
        recoveryLogger.warn("Messages of a session were not sent.", {
          count: batch.length,
          pendingExits: retries?.pending.size ?? 0,
          droppedExits,
        });
      }
    }
    if (queue.messages.length === 0 && this.#queues.get(serverId) === queue) this.#queues.delete(serverId);
  }

  #reply(serverId: string, event: SessionRunnerCallEvent, ok: boolean, value: unknown): void {
    this.#enqueue(serverId, {
      kind: "reply",
      callId: event.callId,
      sessionKey: event.sessionKey,
      ok,
      payload: JSON.stringify(value ?? {}),
    });
  }

  #fail(serverId: string, event: SessionRunnerCallEvent, kind: SessionRunnerFailureKind, message: string): void {
    const failure: SessionRunnerFailure = { message: redactText(message).slice(0, 2_000), kind };
    this.#reply(serverId, event, false, failure);
  }

  // ---- calls ----

  async #answer(serverId: string, event: SessionRunnerCallEvent): Promise<void> {
    const replies = new Set(["open", "request", "release", "work-steps", "work-push", "work-fetch"]);
    if (!this.#allowed(serverId)) {
      if (replies.has(event.operation))
        this.#fail(serverId, event, "refused", "This computer does not let the bots of this server run sessions now.");
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(event.payload);
    } catch {
      if (replies.has(event.operation)) this.#fail(serverId, event, "other", "The call is not JSON.");
      return;
    }
    if (!isDynamicRecord(payload)) {
      if (replies.has(event.operation)) this.#fail(serverId, event, "other", "The call is not an object.");
      return;
    }
    try {
      switch (event.operation) {
        case "open":
          return await this.#open(serverId, event, payload);
        case "request":
          return await this.#request(serverId, event, payload);
        case "notify": {
          const session = this.#find(serverId, event.sessionKey);
          if (session && isString(payload.method)) {
            session.client.notify(payload.method, payload.params);
          }
          return;
        }
        case "respond": {
          const session = this.#find(serverId, event.sessionKey);
          if (session && (isString(payload.id) || typeof payload.id === "number"))
            session.client.respond(payload.id, payload.result);
          return;
        }
        case "respond-error": {
          const session = this.#find(serverId, event.sessionKey);
          const error = payload.error;
          if (
            session &&
            (isString(payload.id) || typeof payload.id === "number") &&
            isDynamicRecord(error) &&
            typeof error.code === "number" &&
            isString(error.message)
          )
            session.client.respondError(payload.id, { code: error.code, message: error.message, data: error.data });
          return;
        }
        case "release": {
          const session = this.#find(serverId, event.sessionKey);
          if (!session) return this.#fail(serverId, event, "stopped", "The session is not running on this computer.");
          if (isString(payload.externalThreadId) && session.client.releaseThread)
            await Effect.runPromise(
              session.client.releaseThread(
                payload.externalThreadId,
                payload.resumes === true,
                payload.waitForUnload === true,
              ),
            );
          return this.#reply(serverId, event, true, {});
        }
        case "work-steps": {
          const session = this.#find(serverId, event.sessionKey);
          const { externalThreadId } = payload;
          if (!session || !isString(externalThreadId) || session.externalThreadId !== externalThreadId)
            return this.#fail(serverId, event, "refused", "The provider thread is not open in this session.");
          if (!session.client.readHistory) return this.#reply(serverId, event, true, "{}");
          const steps = await Effect.runPromise(readCapturedSteps(session.client, externalThreadId));
          return this.#reply(serverId, event, true, JSON.stringify(Object.fromEntries(steps)));
        }
        case "close": {
          const session = this.#find(serverId, event.sessionKey);
          if (!session) return;
          this.#drop(session);
          await Effect.runPromise(session.client.stop().pipe(Effect.catchCause(() => Effect.void)));
          return;
        }
        case "work-push": {
          if (!isString(payload.agentId) || !isString(payload.threadId) || !isString(payload.branch))
            return this.#fail(serverId, event, "other", "The call is incomplete.");
          const folder = this.#folder(serverId, payload.agentId, payload.threadId);
          return this.#reply(serverId, event, true, await pushSessionWork(folder, payload.branch));
        }
        case "work-fetch": {
          if (
            !isString(payload.agentId) ||
            !isString(payload.threadId) ||
            !isString(payload.branch) ||
            !isString(payload.remoteUrl)
          )
            return this.#fail(serverId, event, "other", "The call is incomplete.");
          const folder = this.#folder(serverId, payload.agentId, payload.threadId);
          return this.#reply(serverId, event, true, await fetchSessionWork(folder, payload.remoteUrl, payload.branch));
        }
      }
    } catch (error) {
      if (replies.has(event.operation))
        this.#fail(serverId, event, "other", error instanceof Error ? error.message : "The call failed.");
      else logger.warn("A session runner call failed.", toLogValue(error));
    }
  }

  #folder(serverId: string, agentId: string, threadId: string): string {
    return sessionWorkFolder((this.#options.workRoot ?? defaultSessionWorkRoot)(), serverId, agentId, threadId);
  }

  #find(serverId: string, sessionKey: string): Session | undefined {
    return this.#sessions.get(serverId)?.get(sessionKey);
  }

  async #open(serverId: string, event: SessionRunnerCallEvent, payload: DynamicRecord): Promise<void> {
    const server = this.#allowed(serverId);
    const { provider, agentId, threadId } = payload;
    if (!server || !isAgentProvider(provider) || !isString(agentId) || !isString(threadId))
      return this.#fail(serverId, event, "other", "The session cannot start here.");
    const workFolder = this.#folder(serverId, agentId, threadId);
    await mkdir(workFolder, { recursive: true, mode: 0o700 });
    // The user can press Stop while the folder is made.
    if (!this.#allowed(serverId))
      return this.#fail(
        serverId,
        event,
        "refused",
        "This computer does not let the bots of this server run sessions now.",
      );
    this.#exitRetries.get(serverId)?.pending.delete(event.sessionKey);
    // The same key opened again replaces the old client.
    const old = this.#find(serverId, event.sessionKey);
    if (old) {
      this.#drop(old);
      this.#stopClient(old.client);
    }
    // A server that restarted opens the session of this folder again under a new key. Two processes must
    // not do the same work in one folder.
    for (const other of [...(this.#sessions.get(serverId)?.values() ?? [])])
      if (other.workFolder === workFolder) {
        this.#drop(other);
        this.#stopClient(other.client);
      }
    const client = this.#options.createClient(provider);
    const session: Session = {
      serverId,
      sessionKey: event.sessionKey,
      agentId,
      client,
      serverName: server.serverName,
      agentName: isString(payload.agentName) ? payload.agentName.slice(0, 200) : "",
      title: isString(payload.title) ? payload.title.slice(0, 200) : "",
      provider,
      workFolder,
      startedAt: this.#now(),
      externalThreadId: null,
      lastUsedAt: this.#now(),
      turnActive: false,
      running: 0,
      turns: 0,
      attachments: new Set(),
      account: this.#options.accountDigest?.(provider) ?? null,
    };
    const current = () => this.#find(serverId, event.sessionKey) === session;
    client.on("notification", (notification) => {
      if (!current()) return;
      session.lastUsedAt = this.#now();
      if (notification.method === TURN_STARTED_METHOD) session.turnActive = true;
      if (notification.method === TURN_COMPLETED_METHOD) {
        session.turnActive = false;
        this.#completeTurn(session);
      }
      this.#enqueue(serverId, {
        kind: "notification",
        sessionKey: event.sessionKey,
        payload: JSON.stringify({ method: notification.method, params: notification.params }),
      });
    });
    client.on("request", (request) => {
      if (!current()) return;
      this.#enqueue(serverId, {
        kind: "request",
        sessionKey: event.sessionKey,
        payload: JSON.stringify({ id: request.id, method: request.method, params: request.params }),
      });
    });
    client.on("diagnostic", (message, origin) => {
      if (!current() || origin?.duringStop) return;
      this.#enqueue(serverId, { kind: "diagnostic", sessionKey: event.sessionKey, payload: redactText(message) });
    });
    client.once("exit", (error) => {
      if (!this.#drop(session)) return;
      this.#enqueue(serverId, { kind: "exit", sessionKey: event.sessionKey, payload: redactText(error.message) });
    });
    let sessions = this.#sessions.get(serverId);
    if (!sessions) {
      sessions = new Map();
      this.#sessions.set(serverId, sessions);
    }
    sessions.set(event.sessionKey, session);
    client.start();
    this.#emitSessions();
    const opened: SessionRunnerOpened = {
      workFolder,
      contextCompaction: client.contextCompaction ?? null,
      compactsItself: client.compactsItself === true,
      provisionalAnswers: client.provisionalAnswers === true,
      turnContext: client.turnContext === true,
      userInputNote: client.userInputNote === true,
    };
    this.#reply(serverId, event, true, opened);
  }

  /**
   * Closes the idle sessions while memory is low. Without it, their processes could hold the memory that
   * the queued turns wait for. The server opens and resumes a closed session at its next turn.
   */
  #closeIdle(): void {
    if (this.#leaving || !this.#metrics?.lowMemory()) return;
    const idleSince = this.#now() - IDLE_CLOSE_AFTER_MS;
    for (const session of [...this.#sessions.values()].flatMap((sessions) => [...sessions.values()])) {
      const { serverId, client, externalThreadId, sessionKey } = session;
      if (session.turnActive || session.turns > 0 || session.running > 0 || session.lastUsedAt > idleSince) continue;
      if (externalThreadId !== null && (client.runningBackgroundWork?.(externalThreadId).length ?? 0) > 0) continue;
      this.#drop(session);
      this.#stopClient(client);
      this.#enqueue(serverId, { kind: "exit", sessionKey, payload: RUNNER_IDLE_CLOSED_MESSAGE });
    }
  }

  async #request(serverId: string, event: SessionRunnerCallEvent, payload: DynamicRecord): Promise<void> {
    const session = this.#find(serverId, event.sessionKey);
    if (!session) return this.#fail(serverId, event, "stopped", "The session is not running on this computer.");
    if (!isString(payload.method)) return this.#fail(serverId, event, "other", "The request has no method.");
    // Only session methods run here: never the provider's sign-in, configuration or commands.
    if (!isRunnerRequestMethod(payload.method))
      return this.#fail(serverId, event, "refused", `${payload.method} does not run on this computer.`);
    const startsTurn = payload.method === "turn/start";
    // The chat chose an account. A sign-in can change after the home placed it here.
    if (startsTurn && Array.isArray(payload.account)) {
      const accounts: readonly unknown[] = payload.account;
      const now = this.#options.accountDigest?.(session.provider) ?? null;
      if (now === null || !accounts.includes(now))
        return this.#fail(serverId, event, "refused", RUNNER_ACCOUNT_CHANGED_MESSAGE);
      // The process started with another sign-in, which it can still use. The next one reads it again.
      if (session.account === null || !accounts.includes(session.account)) {
        if (session.running > 0 || session.turns > 0)
          return this.#fail(serverId, event, "refused", RUNNER_ACCOUNT_CHANGED_MESSAGE);
        if (this.#drop(session)) {
          this.#stopClient(session.client);
          this.#enqueue(serverId, {
            kind: "exit",
            sessionKey: session.sessionKey,
            payload: "The provider on the computer stopped.",
          });
        }
        return this.#fail(serverId, event, "stopped", "The session is not running on this computer.");
      }
    }
    const raw = payload.params ?? {};
    if (!isDynamicRecord(raw)) return this.#fail(serverId, event, "other", "The request parameters are not an object.");
    // Both versions hold a restart until turn/completed. Only v2 enforces the limit of the owner.
    const v2 = this.#options.servers().some((server) => server.serverId === serverId && isV2Server(server));
    if (v2 && startsTurn && threadLimitReached(this.#activeTurns, runnerMaxThreads()))
      return this.#fail(serverId, event, "refused", RUNNER_FULL_MESSAGE);
    // Only a turn may carry files in. A carried file on any other request, or one that does not
    // check out, refuses the request: nothing of it runs and no file is written from it.
    const isTurn = startsTurn || payload.method === "turn/steer";
    let attachmentPaths: ReadonlyMap<number, string> | undefined;
    if (
      Array.isArray(raw.input) &&
      raw.input.some((item) => isDynamicRecord(item) && RUNNER_ATTACHMENT_FIELD in item)
    ) {
      if (!isTurn || !this.#options.acceptManagedAttachments)
        return this.#fail(serverId, event, "refused", sourceText("error.attachment.unavailable"));
      try {
        const made = await materializeRunnerAttachments(raw);
        if (made.dir) {
          if (this.#find(serverId, event.sessionKey) !== session) {
            await removeRunnerAttachments(made.dir);
            return;
          }
          if (v2 && startsTurn && threadLimitReached(this.#activeTurns, runnerMaxThreads())) {
            await removeRunnerAttachments(made.dir);
            return this.#fail(serverId, event, "refused", RUNNER_FULL_MESSAGE);
          }
          session.attachments.add(made.dir);
        }
        attachmentPaths = made.paths;
      } catch (error) {
        return this.#fail(
          serverId,
          event,
          error instanceof RunnerAttachmentError ? "refused" : "other",
          sourceText("error.attachment.unavailable"),
        );
      }
    }
    let params = sanitizeRunnerRequest(payload.method, raw, session.workFolder, attachmentPaths);
    if (
      this.#options.workspaceFor &&
      (startsTurn || payload.method === "thread/start" || payload.method === "thread/resume")
    ) {
      const folder = this.#options.workspaceFor(session.agentId);
      if (!folder) return this.#fail(serverId, event, "refused", "The shared workspace is offline.");
      if (!startsTurn && typeof params.developerInstructions === "string") {
        params = {
          ...params,
          developerInstructions: params.developerInstructions
            .replaceAll(`/data/OpenBot/Agents/${session.agentId}`, folder)
            .replaceAll(`/data/Pokebots/Agents/${session.agentId}`, folder),
        };
      }
    }
    const timeoutMs = typeof payload.timeoutMs === "number" && payload.timeoutMs > 0 ? payload.timeoutMs : undefined;
    session.running += 1;
    session.lastUsedAt = this.#now();
    if (session.running === 1) this.#emitSessions();
    if (startsTurn) this.#startTurn(session);
    try {
      const outcome = await Effect.runPromise(
        session.client
          .request(payload.method, params, (value: unknown) => value, timeoutMs)
          .pipe(
            Effect.map((value) => ({ ok: true as const, value })),
            Effect.catchCause((cause) => Effect.succeed({ ok: false as const, error: Cause.squash(cause) })),
          ),
      );
      if (outcome.ok) {
        if (
          payload.method === "thread/start" ||
          payload.method === "thread/resume" ||
          payload.method === "thread/fork"
        ) {
          session.externalThreadId = getString(getRecord(outcome.value, "thread"), "id");
        }
        this.#reply(serverId, event, true, outcome.value ?? null);
      } else {
        if (startsTurn) this.#completeTurn(session);
        const failure = classifyFailure(outcome.error);
        // A stalled Codex turn can leave the process alive but unable to accept this thread.
        // Only a refused start is safe to retry. Never retire a client with other work.
        if (
          startsTurn &&
          failure.kind === "session-busy" &&
          session.running === 1 &&
          session.turns === 0 &&
          session.externalThreadId !== null &&
          session.client.replaceForNextTurn
        ) {
          const thread = session.externalThreadId;
          const replace = await Effect.runPromise(
            session.client.replaceForNextTurn([thread]).pipe(Effect.catchCause(() => Effect.succeed(false))),
          );
          if (
            replace &&
            session.running === 1 &&
            session.turns === 0 &&
            session.externalThreadId === thread &&
            this.#drop(session)
          ) {
            logger.warn("Retired a provider after an abandoned turn blocked a start.", { provider: session.provider });
            this.#stopClient(session.client);
            // The host must forget the old client before it retries this unsent delivery.
            this.#enqueue(serverId, {
              kind: "exit",
              sessionKey: session.sessionKey,
              payload: "The provider on the computer stopped.",
            });
            return this.#fail(serverId, event, "stopped", "The session is not running on this computer.");
          }
        }
        this.#fail(serverId, event, failure.kind, failure.message);
      }
    } finally {
      session.running = Math.max(0, session.running - 1);
      session.lastUsedAt = this.#now();
      if (session.running === 0 && this.#find(serverId, event.sessionKey) === session) this.#emitSessions();
    }
  }
}

function classifyFailure(error: unknown): SessionRunnerFailure {
  const cause = error instanceof ProviderClientOperationError ? error.cause : error;
  const message = cause instanceof Error ? cause.message : "The request failed on this computer.";
  let kind: SessionRunnerFailureKind = "other";
  if (cause instanceof RequestTimeoutError) kind = "timeout";
  else if (cause instanceof ProviderStoppedError || cause instanceof AgentProcessExitError) kind = "stopped";
  else if (cause instanceof ProviderSessionBusyError) kind = "session-busy";
  else if (cause instanceof ProviderTurnActiveError) kind = "turn-active";
  else if (cause instanceof MissingClaudeSessionError || cause instanceof MissingPiSessionError)
    kind = "missing-session";
  return { message: redactText(message), kind };
}
