import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { agentProviderName, isAgentProvider } from "@pokebots/contracts/agent-providers";
import { HOME_MACHINE_ID, type SessionMachine } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  isSessionRunnerFailure,
  SESSION_RUNNER_CALL_EVENT,
  SESSION_RUNNER_PAYLOAD_MAX_LENGTH,
  SESSION_RUNNER_STATE_INTERVAL_MS,
  type SessionRunnerCallEvent,
  type SessionRunnerOpened,
  type SessionRunnerOperation,
  type SessionRunnerOutMessage,
  type SessionWorkFetched,
  type SessionWorkPushed,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  type RunnerMachineKind,
  runnerSessionId,
  SESSION_RUNNER_NO_THREAD_LIMIT,
  type SessionRunnerAccounts,
  type SessionRunnerLoad,
  type SessionRunnerReadiness,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { canonicalToolNamespace, TOOL_NAMESPACE } from "@pokebots/contracts/tool-names";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, redactSecrets, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import { providerLabel } from "../backend/agent/thread-items";
import { type AgentProvider, ProviderStoppedError } from "../backend/agent-client";
import { SignInExpiredError } from "../backend/provider-client-effects";
import { RemoteSessionClient, SessionRunnerCallFailed } from "../backend/session-runner/remote-session-client";
import {
  type AutoPlacement,
  type AutoPlacementRequest,
  RUNNER_ACCOUNT_CHANGED_MESSAGE,
  type RunnerAccountState,
  type SessionRunnerPort,
} from "../backend/session-runner/session-runner-port";
import { accountDigest } from "./session-runner-account";
import {
  hasRunnerLoad,
  isResourcePressured,
  runnerMaxThreads,
  runnerPressure,
  SessionRunnerMetrics,
  type SessionRunnerMetricsDeps,
  TURN_RESERVE_BYTES,
  threadLimitReached,
} from "./session-runner-metrics";
import {
  openRunnerPairingStore,
  RUNNER_PAIRING_DIR_NAME,
  RunnerDialOut,
  type RunnerPairingStore,
} from "./session-runner-pairing";
import { fetchSessionBranch, pushSessionWork } from "./session-runner-work";

// The host end of `session-runner-v1`: the sessions of a member's agents that run on that member's own
// computer. A runner is the desktop app of one member, named by a stable id that it makes itself. The
// host keeps the runners that it saw in a small file, so that the Run on menu shows an offline runner as
// offline after a restart; whether a runner is online is kept in memory only.
//
// Access: a runner runs a session only for an agent that its member manages, and only while that member
// is the only enabled member of the server (the rule of `remote-computer-use-v1`): another member could
// otherwise reach the computer through a message to one of their own agents or a shared channel. Each call
// goes to the event connections of the session that sent `state`, and each message back is taken only from
// that same member and session, for a call or a session that this host opened on that runner.

const logger = createPokebotsLogger("session-runner-host");

// A JSON Schema property is a name, not a value. Protect this one name while the
// redactor scans the schema itself, including descriptions and nested values.
function askUserProperties(value: unknown): DynamicRecord | null {
  if (!isDynamicRecord(value) || !isDynamicRecord(value.params) || !Array.isArray(value.params.dynamicTools))
    return null;
  const namespace = value.params.dynamicTools.find(
    (item) =>
      isDynamicRecord(item) &&
      isString(item.name) &&
      canonicalToolNamespace(item.name) === TOOL_NAMESPACE &&
      item.type === "namespace",
  );
  if (!isDynamicRecord(namespace) || !Array.isArray(namespace.tools)) return null;
  const tool = namespace.tools.find(
    (item) => isDynamicRecord(item) && item.name === "ask_user" && item.type === "function",
  );
  if (!isDynamicRecord(tool) || !isDynamicRecord(tool.inputSchema) || !isDynamicRecord(tool.inputSchema.properties))
    return null;
  const questions = tool.inputSchema.properties.questions;
  if (!isDynamicRecord(questions) || !isDynamicRecord(questions.items) || !isDynamicRecord(questions.items.properties))
    return null;
  return questions.items.properties;
}

function redactRunnerPayload(operation: SessionRunnerOperation, payload: unknown): string | null {
  const serialized = JSON.stringify(payload ?? {});
  if (operation !== "request" || !isDynamicRecord(payload) || payload.method !== "thread/start")
    return redactSecrets(serialized);
  const value = parseJson(serialized);
  const properties = askUserProperties(value);
  const declaration = properties?.isSecret;
  if (!properties || !isDynamicRecord(declaration) || declaration.type !== "boolean") return redactSecrets(serialized);
  // Redact both documents. Only the schema declaration has a different parent key during the scan.
  const safe = parseJson(redactSecrets(serialized));
  const safeProperties = askUserProperties(safe);
  const safeDeclaration = parseJson(redactSecrets(JSON.stringify(declaration)));
  if (!safeProperties || !isDynamicRecord(safeDeclaration) || safeDeclaration.type !== "boolean") return null;
  return JSON.stringify(safe, (_key, entry: unknown) =>
    entry === safeProperties ? { ...safeProperties, isSecret: safeDeclaration } : entry,
  );
}

/** A runner that sent no state for four intervals has gone to sleep or lost the network. */
const RUNNER_EXPIRY_MS = SESSION_RUNNER_STATE_INTERVAL_MS * 4;
const SWEEP_INTERVAL_MS = 10_000;
/** How long `open` and the git work may take on the runner. */
const OPEN_TIMEOUT_MS = 120_000;
const WORK_TIMEOUT_MS = 180_000;
/** How long the turns of a runner that restarts into an update wait for it (`session-runner-pause-v1`). */
const RUNNER_AWAY_MS = 3 * 60_000;
/** The most runners that the file keeps. The oldest seen is dropped first. */
const KNOWN_RUNNERS_MAX = 64;
/** A started turn counts this long, until the readings show it. Heartbeats lag. */
const TURN_RESERVE_MS = 60_000;
/** How long a runner that said it is full gets no turn. */
const REFUSED_FULL_MS = 30_000;
/** How long after a start the home waits for its first reading. */
const FIRST_SAMPLE_WAIT_MS = 60_000;
/** After a start, Auto waits this long for the Team API, which brings the trusted servers. */
const ATTACH_WAIT_MS = 30_000;
const GIB = 1_073_741_824;

/** What the Team API server lends the host. */
export interface SessionRunnerHostLink {
  /** Sends a call to the event connections of one session that took the capability. False when there is none. */
  send(sessionId: string, event: SessionRunnerCallEvent): boolean;
  /**
   * The agents that may run on this member's computer: the agents the member manages, only while the
   * member is the only enabled member. Empty otherwise.
   */
  agentsOnlyFor(memberId: string): readonly string[];
}

export interface SessionRunnerState {
  runnerId: string;
  available: boolean;
  machineName: string;
  providers: readonly string[];
  kind?: RunnerMachineKind;
  load?: SessionRunnerLoad;
  readiness?: SessionRunnerReadiness;
  busy?: boolean;
  sharedWorkspaces?: boolean;
  accounts?: SessionRunnerAccounts;
}

function sameMetrics(a: SessionRunnerState, b: SessionRunnerState): boolean {
  return (
    a.kind === b.kind &&
    JSON.stringify(a.load ?? null) === JSON.stringify(b.load ?? null) &&
    JSON.stringify(a.readiness ?? null) === JSON.stringify(b.readiness ?? null) &&
    a.sharedWorkspaces === b.sharedWorkspaces &&
    (a.busy ?? false) === (b.busy ?? false) &&
    JSON.stringify(a.accounts ?? null) === JSON.stringify(b.accounts ?? null)
  );
}

interface KnownRunner {
  readonly runnerId: string;
  readonly memberId: string;
  name: string;
  lastSeenAt: number;
}

interface LiveRunner {
  state: SessionRunnerState;
  readonly runnerId: string;
  readonly memberId: string;
  readonly sessionId: string;
  providers: AgentProvider[];
  seenAt: number;
}

interface PendingCall {
  readonly runnerId: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: SessionRunnerCallFailed) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface OpenSession {
  readonly runnerId: string;
  readonly session: string;
  readonly sessionKey: string;
  readonly client: RemoteSessionClient;
}

interface OpenSessionInput {
  session: string;
  agentId: string;
  agentName: string;
  threadId: string;
  title: string;
  provider: AgentProvider;
}

function failure(kind: "stopped" | "timeout" | "refused" | "other", message: string): SessionRunnerCallFailed {
  return new SessionRunnerCallFailed({ kind, message });
}

/** A JSON value from the computer. The provider client of the session decodes it, as it does a local answer. */
type RunnerPayload = DynamicRecord | readonly RunnerPayload[] | string | number | boolean | null | undefined;

function parseJson(text: string): RunnerPayload {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function decodeOpened(value: unknown): SessionRunnerOpened {
  if (!isDynamicRecord(value) || !isString(value.workFolder)) throw new Error("Invalid session runner answer.");
  const compaction = value.contextCompaction;
  const modes = ["events", "request", "native", "handoff", "unsupported"] as const;
  return {
    workFolder: value.workFolder,
    contextCompaction: modes.find((mode) => mode === compaction) ?? null,
    compactsItself: value.compactsItself === true,
    provisionalAnswers: value.provisionalAnswers === true,
    turnContext: value.turnContext === true,
    userInputNote: value.userInputNote === true,
  };
}

function decodePushed(value: unknown): SessionWorkPushed {
  const states = ["moved", "not-git", "no-remote", "failed"] as const;
  if (!isDynamicRecord(value)) throw new Error("Invalid session runner answer.");
  const state = states.find((one) => one === value.state);
  if (!state) throw new Error("Invalid session runner answer.");
  const text = (field: unknown) => (isString(field) ? field : null);
  return {
    state,
    remoteUrl: text(value.remoteUrl),
    branch: text(value.branch),
    commit: text(value.commit),
    message: text(value.message),
  };
}

function decodeFetched(value: unknown): SessionWorkFetched {
  if (!isDynamicRecord(value) || (value.state !== "moved" && value.state !== "failed"))
    throw new Error("Invalid session runner answer.");
  return { state: value.state, message: isString(value.message) ? value.message : null };
}

interface PlacementReading {
  machine: number;
  reason: string;
  /** CPU busy in percent points, reservations included. Null when busy or with no complete reading. */
  score: number | null;
  /** What Auto read, for each machine that it judged by load. */
  cpuPercent?: number | null;
  memoryMiB?: number | null;
  diskMiB?: number | null;
  reserved?: number;
  /** The machine said itself that it is busy. */
  reportsBusy?: boolean;
}

/** Machines this close in CPU busy percent points count as equal. */
const AUTO_NEAR_TIE_PERCENT = 10;
/** The score of a machine with no complete reading. Such machines rank only against each other. */
const NO_READING_SCORE = 100;

function loadFacts(load: SessionRunnerLoad | undefined, reserved: number): Partial<PlacementReading> {
  const mib = (bytes: number | null | undefined) => (bytes == null ? null : Math.floor(bytes / 1_048_576));
  return {
    cpuPercent: load?.cpuPercent ?? null,
    memoryMiB: mib(load?.memoryAvailableBytes),
    diskMiB: mib(load?.diskFreeBytes),
    reserved,
  };
}

interface SessionRunnerHostOptions {
  onPlacement?: (readings: readonly PlacementReading[]) => void;
  now?: () => number;
  storePath?: string | null;
  pairingDir?: string | null;
  awayMs?: number;
  autoHomeServer?: boolean;
  autoHomeName?: () => string;
  autoHomeProviders?: () => readonly AgentProvider[];
  /** The memory guard of a server: how many turns can start on the home now. Null when there is no guard. */
  homeStartRoom?: () => number | null;
  metricsDeps?: Pick<SessionRunnerMetricsDeps, "readMachine" | "checkReadiness">;
}

function quieterMachine(a: SessionMachine, b: SessionMachine): number {
  return (
    (a.load?.runningThreads ?? 0) - (b.load?.runningThreads ?? 0) ||
    (a.load?.cpuPercent ?? 0) - (b.load?.cpuPercent ?? 0)
  );
}

export class SessionRunnerHost implements SessionRunnerPort {
  independentServers?: (memberId: string, agentId: string) => { id: string; url: string }[];
  readonly #options: SessionRunnerHostOptions;
  readonly #now: () => number;
  readonly #storePath: string | null;
  readonly #pairing: { store: RunnerPairingStore; dialOut: RunnerDialOut } | null;
  readonly #known = new Map<string, KnownRunner>();
  readonly #live = new Map<string, LiveRunner>();
  readonly #pending = new Map<string, PendingCall>();
  /** By `runnerId \n session`. */
  readonly #sessions = new Map<string, OpenSession>();
  readonly #opening = new Map<string, Promise<RemoteSessionClient>>();
  readonly #listeners = new Set<() => void>();
  /** The runners that said they come back, or that this server waits for after its own restart. */
  readonly #awaited = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #awaitedListeners = new Set<() => void>();
  readonly #awayMs: number;
  #metrics: SessionRunnerMetrics | null = null;
  #samplingStartedAt = 0;
  readonly #createdAt: number;
  #sampled = false;
  /** By machine id, the home included. Each one is its own object, so its release removes only it. */
  readonly #reservations = new Map<string, Set<{ at: number }>>();
  readonly #refusedUntil = new Map<string, number>();
  #countLocalActiveTurns: (runOn?: string | null) => number = () => 0;
  #link: SessionRunnerHostLink | null = null;
  #accountIdentities: () => ReadonlyMap<string, readonly string[]> = () => new Map();
  /** By `runnerId \n session`: the account that the turns of the session must run on. */
  readonly #expectedAccounts = new Map<string, string>();
  #sweep: ReturnType<typeof setInterval> | null = null;
  #saving: Promise<void> = Promise.resolve();

  constructor(options: SessionRunnerHostOptions = {}) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#createdAt = this.#now();
    this.#awayMs = options.awayMs ?? RUNNER_AWAY_MS;
    this.#storePath = options.storePath ?? null;
    const pairingDir =
      options.pairingDir === undefined
        ? this.#storePath
          ? join(dirname(this.#storePath), RUNNER_PAIRING_DIR_NAME)
          : null
        : options.pairingDir;
    this.#pairing = pairingDir
      ? { store: openRunnerPairingStore(pairingDir, this.#now), dialOut: new RunnerDialOut() }
      : null;
    this.#load();
  }

  setAccountIdentities(read: () => ReadonlyMap<string, readonly string[]>): void {
    this.#accountIdentities = read;
  }

  expectAccount(runOn: string, session: string, account: string | undefined): void {
    const key = `${runOn}\n${session}`;
    if (account === undefined) this.#expectedAccounts.delete(key);
    else this.#expectedAccounts.set(key, account);
  }

  accountState(runOn: string, account: string): RunnerAccountState {
    const record = this.#pairing?.store.listPairedRunners().find((runner) => runner.runnerId === runOn);
    if (record?.trust !== "owner-server" || record.kind !== "server") return "unchecked";
    const reported = this.#reportedDigest(runOn, account);
    return reported !== undefined && this.#accountDigests(runOn, account).includes(reported) ? "match" : "mismatch";
  }

  /** What the runner says that its CLI of this account's provider is signed in to now. */
  #reportedDigest(runOn: string, account: string): string | undefined {
    const accounts = this.#live.get(runOn)?.state.accounts;
    const provider = account.slice(0, account.indexOf(":"));
    return provider === "claude" ? accounts?.claude : provider === "codex" ? accounts?.codex : undefined;
  }

  /** The digests that this runner can send for the home's account, or for each account of its pool. */
  #accountDigests(runOn: string, account: string, identities = this.#accountIdentities()): string[] {
    const key = this.#pairing?.store.accountDigestKey(runOn);
    if (!key) return [];
    const provider = account.slice(0, account.indexOf(":"));
    return (identities.get(account) ?? []).map((identity) => accountDigest(key, provider, identity));
  }

  /** The pairing store and the dial-out queue, or null when pairing is off (tests). */
  runnerPairing(): { store: RunnerPairingStore; dialOut: RunnerDialOut } | null {
    return this.#pairing;
  }

  setLocalActiveTurnCounter(count: (runOn?: string | null) => number): void {
    this.#countLocalActiveTurns = count;
  }

  /** The Team API server starts. Until then no runner can say it is available. */
  attach(link: SessionRunnerHostLink): void {
    this.#link = link;
    if (this.#storePath && !this.#metrics) {
      this.#samplingStartedAt = this.#now();
      this.#sampled = false;
      this.#metrics = new SessionRunnerMetrics(dirname(this.#storePath), {
        ...this.#options.metricsDeps,
        now: this.#now,
        onFirstSample: () => {
          this.#sampled = true;
          this.#changed();
        },
        onBusyChanged: () => this.#changed(),
      });
      this.#metrics.start();
    }
    if (!this.#sweep) {
      this.#sweep = setInterval(() => this.#expire(), SWEEP_INTERVAL_MS);
      this.#sweep.unref?.();
    }
  }

  /** The Team API server stops: every runner goes offline, because no event connection is left to reach it. */
  detach(): void {
    this.#link = null;
    this.#metrics?.stop();
    this.#metrics = null;
    if (this.#sweep) clearInterval(this.#sweep);
    this.#sweep = null;
    for (const runnerId of [...this.#live.keys()]) this.#offline(runnerId, "The server stopped.");
  }

  /** Told when a runner comes, goes or is renamed, so the Run on menus read the machines again. */
  onChanged(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        logger.warn("A session runner listener failed.", toLogValue(error));
      }
    }
  }

  /**
   * A member's app says whether its computer can run sessions now. False when the runner id belongs to
   * another member: an id names one computer of one member. A paired or revoked id never answers on
   * the member path, so v1 cannot impersonate a paired runner; pass `{ paired: true }` from the v2
   * route, which already checked the runner token.
   */
  setState(memberId: string, sessionId: string, state: SessionRunnerState, opts?: { paired?: boolean }): boolean {
    const paired = this.#pairing?.store.isPaired(state.runnerId) ?? false;
    const revoked = this.#pairing?.store.isRevoked(state.runnerId) ?? false;
    if (opts?.paired ? !paired : paired || revoked) return false;
    const known = this.#known.get(state.runnerId);
    if (known && known.memberId !== memberId) return false;
    const live = this.#live.get(state.runnerId);
    if (!state.available) {
      if (live && live.sessionId === sessionId)
        this.#offline(
          state.runnerId,
          sourceText("error.agent.runnerOffline", { machine: known?.name ?? state.machineName }),
        );
      return true;
    }
    // A runner that comes back on another session (a reconnect) loses what waited on the old one.
    if (live && live.sessionId !== sessionId)
      this.#offline(state.runnerId, "The computer reconnected.", "keep-waiting");
    const providers = state.providers.filter(isAgentProvider);
    const now = this.#now();
    const renamed = !known || known.name !== state.machineName;
    this.#known.set(state.runnerId, { runnerId: state.runnerId, memberId, name: state.machineName, lastSeenAt: now });
    const current = this.#live.get(state.runnerId);
    const returned = this.#awaited.has(state.runnerId) && current?.providers.join() !== providers.join();
    const changed = current && !sameMetrics(current.state, state);
    if (current) {
      current.state = state;
      current.providers = providers;
      current.seenAt = now;
    } else
      this.#live.set(state.runnerId, { runnerId: state.runnerId, memberId, sessionId, providers, seenAt: now, state });
    if (!current || renamed) this.#save();
    if (!current || renamed || changed) this.#changed();
    if (returned) this.#awaitedChanged();
    return true;
  }

  /**
   * The runner of this session restarts into an update and comes back (`session-runner-pause-v1`): its
   * turns wait for it and continue. False when the session runs no such runner.
   */
  pause(memberId: string, sessionId: string, runnerId: string): boolean {
    const live = this.#live.get(runnerId);
    if (!live || live.memberId !== memberId || live.sessionId !== sessionId) return false;
    this.expect(runnerId);
    const name = this.#known.get(runnerId)?.name ?? runnerId;
    this.#offline(runnerId, sourceText("error.agent.runnerOffline", { machine: name }), "returns");
    return true;
  }

  /** Waits for a runner for a limited time. After it, a start on the runner fails as for any offline one. */
  expect(runOn: string): void {
    if (!this.#known.has(runOn)) return;
    clearTimeout(this.#awaited.get(runOn));
    const timer = setTimeout(() => {
      this.#awaited.delete(runOn);
      this.#awaitedChanged();
    }, this.#awayMs);
    timer.unref?.();
    this.#awaited.set(runOn, timer);
  }

  /**
   * Whether a start of `provider` on this runner waits. A runner that just came back can still start its
   * providers, so the wait ends when it names this one.
   */
  awaits(runOn: string, provider: AgentProvider): boolean {
    return this.#awaited.has(runOn) && this.#live.get(runOn)?.providers.includes(provider) !== true;
  }

  onAwaitedChanged(listener: () => void): () => void {
    this.#awaitedListeners.add(listener);
    return () => this.#awaitedListeners.delete(listener);
  }

  #awaitedChanged(): void {
    for (const listener of this.#awaitedListeners) {
      try {
        listener();
      } catch (error) {
        logger.warn("A session runner listener failed.", toLogValue(error));
      }
    }
  }

  #stopWaiting(runnerId: string): void {
    const timer = this.#awaited.get(runnerId);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.#awaited.delete(runnerId);
    this.#awaitedChanged();
  }

  /** The event connections of a session closed: its runner cannot be reached any more. */
  sessionDisconnected(sessionId: string): void {
    for (const runner of [...this.#live.values()])
      if (runner.sessionId === sessionId) this.#offline(runner.runnerId, "The computer disconnected.", "keep-waiting");
  }

  /**
   * Messages from a runner. Each one must name a call or a session that this host opened on a runner of
   * the same member and session; anything else is dropped. False when the session runs no runner.
   */
  receive(memberId: string, sessionId: string, messages: readonly SessionRunnerOutMessage[]): boolean {
    const runner = [...this.#live.values()].find(
      (candidate) => candidate.sessionId === sessionId && candidate.memberId === memberId,
    );
    if (!runner) return false;
    if (this.#pairing?.store.isRevoked(runner.runnerId)) {
      this.forgetRunner(runner.runnerId);
      return false;
    }
    runner.seenAt = this.#now();
    for (const message of messages) {
      if (message.kind === "reply") {
        const pending = message.callId ? this.#pending.get(message.callId) : undefined;
        if (!pending || pending.runnerId !== runner.runnerId || !message.callId) continue;
        this.#pending.delete(message.callId);
        clearTimeout(pending.timer);
        const value = parseJson(message.payload);
        if (message.ok === true) pending.resolve(value);
        else
          pending.reject(
            isSessionRunnerFailure(value)
              ? new SessionRunnerCallFailed(value)
              : failure("other", "The computer failed."),
          );
        continue;
      }
      const open = [...this.#sessions.values()].find(
        (session) => session.runnerId === runner.runnerId && session.sessionKey === message.sessionKey,
      );
      if (!open) continue;
      if (message.kind === "exit") {
        this.#sessions.delete(`${open.runnerId}\n${open.session}`);
        open.client.lost(message.payload || "The provider on the computer stopped.");
      } else if (message.kind === "diagnostic") open.client.receive("diagnostic", message.payload);
      else open.client.receive(message.kind, parseJson(message.payload));
    }
    return true;
  }

  /**
   * The member whose runners may run `agentId`, or null. Only the one enabled member can have any, so at
   * most one member answers.
   */
  memberFor(agentId: string): string | null {
    const members = new Set([...this.#known.values()].map((runner) => runner.memberId));
    for (const memberId of members) if (this.#link?.agentsOnlyFor(memberId).includes(agentId)) return memberId;
    return null;
  }

  /** The machines that `memberId` may choose for `agentId`: this server, and that member's runners. */
  machines(memberId: string | null, agentId: string): SessionMachine[] {
    const name = this.#options.autoHomeServer ? (this.#options.autoHomeName?.().slice(0, 64) ?? "") : "";
    const home: SessionMachine = { id: HOME_MACHINE_ID, name, kind: "home", online: true };
    const link = this.#link;
    if (!link || memberId === null || !link.agentsOnlyFor(memberId).includes(agentId)) return [home];
    if (this.#metrics) {
      home.machineKind = this.#options.autoHomeServer === false ? "desktop" : "server";
      Object.assign(home, this.#metrics.snapshot(this.#countLocalActiveTurns(), runnerMaxThreads()));
    }
    const paired = this.#pairing?.store.listPairedRunners() ?? [];
    // Read only when a runner sent digests to compare them with.
    const identities = [...this.#live.values()].some((live) => live.state.accounts)
      ? this.#accountIdentities()
      : new Map<string, readonly string[]>();
    const runners = [...this.#known.values()]
      .filter((runner) => {
        if (this.#pairing?.store.isRevoked(runner.runnerId)) {
          this.forgetRunner(runner.runnerId);
          return false;
        }
        return runner.memberId === memberId;
      })
      .sort((left, right) => left.name.localeCompare(right.name) || left.runnerId.localeCompare(right.runnerId))
      .map((runner): SessionMachine => {
        const live = this.#live.get(runner.runnerId);
        const state = live?.state;
        const record = paired.find((entry) => entry.runnerId === runner.runnerId && entry.memberId === memberId);
        const machine: SessionMachine = {
          id: runner.runnerId,
          name: runner.name,
          kind: "computer",
          online: !!live,
          machineKind: record?.kind ?? state?.kind ?? "desktop",
          trust: record?.trust ?? "strict",
        };
        if (state?.load) machine.load = state.load;
        if (state?.readiness) machine.readiness = state.readiness;
        if (state?.busy !== undefined) machine.busy = state.busy;
        if (live && record?.trust === "owner-server" && record.kind === "server")
          machine.sameAccounts = [...identities.keys()].filter((account) => {
            const reported = this.#reportedDigest(runner.runnerId, account);
            return (
              reported !== undefined && this.#accountDigests(runner.runnerId, account, identities).includes(reported)
            );
          });
        return machine;
      });
    const all = [home, ...runners];
    this.#suggest(all);
    return all;
  }

  hasSharedWorkspace(agentId: string): boolean {
    return this.machines(this.memberFor(agentId), agentId).some(
      (machine) =>
        machine.kind === "computer" &&
        machine.machineKind === "server" &&
        machine.trust === "owner-server" &&
        this.#live.get(machine.id)?.state.sharedWorkspaces === true,
    );
  }

  autoPlacement({
    memberId,
    agentId,
    provider,
    homeOnly,
    needsWorkspace,
    homeReason,
    account,
    needsAttachments,
    needsGitHub,
  }: AutoPlacementRequest): AutoPlacement {
    const machines = this.machines(memberId, agentId);
    // Only these providers can use the agent's private tools through a trusted server.
    const remote = !homeOnly && ["codex", "claude", "muse", "grok", "antigravity"].includes(provider) ? provider : null;
    // Use positions in the authorized machine list. Names and session IDs stay out of logs.
    const readings: PlacementReading[] = [];
    const record = (
      id: string | null,
      reason: string,
      score: number | null = null,
      facts?: Partial<PlacementReading>,
    ) => {
      const machine = id === null ? 0 : machines.findIndex((entry) => entry.id === id);
      readings.push({ machine, reason, score, ...facts });
    };
    const finish = (result: AutoPlacement): AutoPlacement => {
      const selected = result.state === "ready" ? result.runOn : undefined;
      const winner =
        selected === undefined ? null : selected === null ? 0 : machines.findIndex((entry) => entry.id === selected);
      logger.info("Auto placement", { provider, state: result.state, winner, readings });
      this.#options.onPlacement?.(readings);
      return result;
    };
    // The queue drains before the Team API runs. Without this, a saved Auto chat always starts at home.
    if (
      remote &&
      !this.#link &&
      this.#now() - this.#createdAt < ATTACH_WAIT_MS &&
      this.#pairing?.store.listPairedRunners().some((runner) => runner.trust === "owner-server")
    ) {
      record(null, "waiting-for-link");
      return finish({ state: "offline" });
    }
    for (const machine of machines) {
      if (machine.kind !== "computer") continue;
      if (machine.machineKind !== "server" || machine.trust !== "owner-server") record(machine.id, "manual-only");
      else if (!remote) record(machine.id, homeOnly ? (homeReason ?? "home-only") : "provider-tools");
    }
    // A server that is online with another account takes no part. An offline one can still come back.
    const servers = remote
      ? machines.filter((machine) => {
          if (machine.kind !== "computer" || machine.machineKind !== "server" || machine.trust !== "owner-server")
            return false;
          if (needsWorkspace && !this.#live.get(machine.id)?.state.sharedWorkspaces) return false;
          if (!account || !this.#live.has(machine.id) || this.accountState(machine.id, account) === "match")
            return true;
          record(machine.id, "account");
          return false;
        })
      : [];
    /** A null score is a machine under pressure. `known` is false while it has no complete reading. */
    const eligible: { runOn: string | null; score: number | null; known: boolean; facts: Partial<PlacementReading> }[] =
      [];
    let offline = false;

    const homeAllowed =
      // The managed provider uses its own profile. A probe on PATH can see a different account.
      // Beside a trusted server, only a server home with that provider takes part.
      servers.length === 0
        ? !this.#options.autoHomeServer ||
          !this.#options.autoHomeProviders ||
          this.#options.autoHomeProviders().includes(provider)
        : this.#options.autoHomeServer === true && this.#options.autoHomeProviders?.().includes(provider) === true;
    if (homeAllowed) {
      const found = this.#homePlacement();
      // The GitHub check is not known before the first reading, so the work waits for it.
      if (found.starting || !needsGitHub || found.github !== false)
        eligible.push({ runOn: null, score: found.score, known: found.known, facts: found.facts });
      else record(null, "github");
    } else record(null, "home-provider");

    for (const machine of servers) {
      const live = this.#live.get(machine.id);
      if (!live || !this.#freshHeartbeat(machine.id)) {
        record(machine.id, "offline");
        offline = true;
        continue;
      }
      if (live.sessionId !== runnerSessionId(machine.id) || live.state.kind !== "server") {
        record(machine.id, "session");
        continue;
      }
      // The signed-in provider list comes from the live runtime. Only Codex and Claude
      // also have a separate CLI sign-in probe in the released heartbeat.
      const probe = provider === "claude" || provider === "codex" ? machine.readiness?.[provider] : true;
      if (!remote || !probe || this.providerRefusal(machine.id, provider)) {
        record(machine.id, "provider");
        continue;
      }
      if (needsGitHub && !machine.readiness?.github) {
        record(machine.id, "github");
        continue;
      }
      if (needsAttachments && !live.state.readiness?.managedAttachments) {
        record(machine.id, "attachments");
        continue;
      }
      const load = hasRunnerLoad(machine.load) ? machine.load : null;
      let score: number | null = null;
      const reserved = this.#reserved(machine.id);
      // `startRoom` already counts the limit, so the score looks at the resources only.
      if (this.startRoom(machine.id) > 0)
        score = load ? (runnerPressure({ ...load, runningThreads: 0 }, reserved) ?? null) : NO_READING_SCORE;
      const facts = loadFacts(machine.load, reserved);
      if (live.state.busy) facts.reportsBusy = true;
      eligible.push({ runOn: machine.id, score, known: load !== null, facts });
    }

    // Known readings first. Then each machine within the margin of the least busy one is equal, and a
    // runner goes before the home, because the home also runs this server.
    const open = eligible.flatMap((entry) => (entry.score === null ? [] : [{ ...entry, score: entry.score }]));
    const measured = open.filter((entry) => entry.known);
    const pool = measured.length > 0 ? measured : open;
    const lowest = Math.min(...pool.map((entry) => entry.score));
    const near = pool.filter((entry) => entry.score - lowest <= AUTO_NEAR_TIE_PERCENT);
    const [best] = near.sort((a, b) => Number(a.runOn === null) - Number(b.runOn === null) || a.score - b.score);
    for (const { runOn, score, known, facts } of eligible) {
      const reason =
        score === null
          ? "busy"
          : best?.runOn === runOn
            ? "selected"
            : !known
              ? "no-reading"
              : score - lowest <= AUTO_NEAR_TIE_PERCENT
                ? "near-tie"
                : "rank";
      record(runOn, reason, known && score !== null ? Math.round(score) : null, facts);
    }
    if (best) return finish({ state: "ready", runOn: best.runOn });
    if (eligible.length > 0) return finish({ state: "busy" });
    return finish({ state: offline ? "offline" : "unavailable" });
  }

  /** How the home stands for one more turn. */
  #homePlacement(): {
    score: number | null;
    known: boolean;
    starting: boolean;
    github: boolean | undefined;
    facts: Partial<PlacementReading>;
  } {
    const active = this.#countLocalActiveTurns();
    const reserved = this.#reserved(HOME_MACHINE_ID);
    const maxThreads = runnerMaxThreads();
    const snapshot = this.#metrics?.snapshot(active, maxThreads);
    const load = snapshot && hasRunnerLoad(snapshot.load) ? snapshot.load : null;
    const room = this.#options.homeStartRoom?.() ?? null;
    const starting =
      room === null &&
      this.#metrics !== null &&
      !this.#sampled &&
      this.#now() - this.#samplingStartedAt < FIRST_SAMPLE_WAIT_MS;
    // A server memory guard can veto a start. It cannot override CPU, disk or quota pressure.
    const busy =
      threadLimitReached(active, maxThreads) ||
      starting ||
      (room !== null && room <= 0) ||
      (snapshot !== undefined && (snapshot.busy || isResourcePressured(snapshot.load, reserved)));
    const measure = load && { ...load, ...this.#metrics?.cpuSignals(), runningThreads: 0 };
    const score = busy ? null : measure ? (runnerPressure(measure, reserved) ?? null) : NO_READING_SCORE;
    const facts = loadFacts(snapshot?.load, reserved);
    return { score, known: load !== null, starting, github: snapshot?.readiness.github, facts };
  }

  startRoom(runOn: string): number {
    if ((this.#refusedUntil.get(runOn) ?? 0) > this.#now()) return 0;
    const state = this.#live.get(runOn)?.state;
    if (!state || !this.#freshHeartbeat(runOn)) return Number.POSITIVE_INFINITY;
    // A released runner says busy at its limit, or after five minutes with low memory.
    if (state.busy === true) return 0;
    const load = state.load;
    if (!load) return Number.POSITIVE_INFINITY;
    const reserved = this.#reserved(runOn);
    // The home can see a new turn before the runner reports it.
    const running = Math.max(load.runningThreads, this.#countLocalActiveTurns(runOn));
    if (threadLimitReached(running, load.maxThreads) || isResourcePressured(load, reserved)) return 0;
    const underLimit =
      load.maxThreads < SESSION_RUNNER_NO_THREAD_LIMIT ? load.maxThreads - running : Number.POSITIVE_INFINITY;
    if (!hasRunnerLoad(load)) return underLimit;
    const free = load.memoryAvailableBytes - reserved * TURN_RESERVE_BYTES - GIB;
    return Math.min(underLimit, Math.max(1, Math.floor(free / TURN_RESERVE_BYTES)));
  }

  reserveTurn(runOn: string | null): () => void {
    const id = runOn ?? HOME_MACHINE_ID;
    const reservations = this.#reservations.get(id) ?? new Set();
    this.#reservations.set(id, reservations);
    const reservation = { at: this.#now() };
    reservations.add(reservation);
    return () => {
      reservations.delete(reservation);
    };
  }

  turnRefusedAsFull(runOn: string): void {
    this.#refusedUntil.set(runOn, this.#now() + REFUSED_FULL_MS);
  }

  #reserved(machineId: string): number {
    const reservations = this.#reservations.get(machineId);
    if (!reservations) return 0;
    const now = this.#now();
    for (const reservation of reservations)
      if (now - reservation.at >= TURN_RESERVE_MS) reservations.delete(reservation);
    return reservations.size;
  }

  /** Polls and replies update `seenAt`. Only a state heartbeat updates `lastSeenAt`, with a new load. */
  #freshHeartbeat(runnerId: string): boolean {
    const heartbeat = this.#known.get(runnerId)?.lastSeenAt;
    const now = this.#now();
    return heartbeat !== undefined && heartbeat <= now && now - heartbeat <= RUNNER_EXPIRY_MS;
  }

  /** A busy machine names the quietest other online machine with known load. Advice only. */
  #suggest(all: SessionMachine[]): void {
    const candidates = all
      .filter(
        (machine) =>
          machine.online && machine.busy !== true && machine.load !== undefined && machine.load.cpuPercent !== null,
      )
      .sort(quieterMachine);
    for (const machine of all) {
      if (!machine.online || machine.busy !== true) continue;
      const quieter = candidates.find((candidate) => candidate.id !== machine.id);
      if (quieter) machine.suggestedMachineId = quieter.id;
    }
  }

  /** Whether a runner is connected now. */
  isOnline(runnerId: string): boolean {
    return this.#live.has(runnerId);
  }

  /** The member who owns a runner, or null for one that this host does not know. */
  ownerOf(runnerId: string): string | null {
    return this.#known.get(runnerId)?.memberId ?? null;
  }

  refusal(runOn: string, agentId: string): string | null {
    if (this.#pairing?.store.isRevoked(runOn)) {
      this.forgetRunner(runOn);
      return sourceText("error.agent.runnerUnknown");
    }
    const known = this.#known.get(runOn);
    if (!known) return sourceText("error.agent.runnerUnknown");
    if (!this.#link?.agentsOnlyFor(known.memberId).includes(agentId)) return sourceText("error.agent.runnerNotAllowed");
    if (!this.#live.has(runOn)) return sourceText("error.agent.runnerOffline", { machine: known.name });
    return null;
  }

  providerRefusal(runOn: string, provider: AgentProvider): string | null {
    const live = this.#live.get(runOn);
    if (!live || live.providers.includes(provider)) return null;
    return sourceText("error.agent.runnerNoProvider", {
      machine: this.#known.get(runOn)?.name ?? runOn,
      provider: providerLabel(provider),
    });
  }

  machineName(runOn: string): string {
    return this.#known.get(runOn)?.name ?? runOn;
  }

  /**
   * The error for a runner that refused to start because its own sign-in does not work. The
   * `session-runner` protocols carry a refusal as its text only, so this compares the sentence. A
   * runner before `signInExpired` says only that the CLI is not ready or signed in.
   */
  #signInRefusal(runOn: string, provider: AgentProvider, reason: string): SignInExpiredError | null {
    const name = agentProviderName(provider);
    const signedOut =
      reason === sourceText("error.provider.signInExpired", { provider: name }) ||
      reason === sourceText("error.provider.cliNotReady", { provider: providerLabel(provider) });
    return signedOut
      ? new SignInExpiredError({
          message: sourceText("error.agent.runnerSignInExpired", { machine: this.machineName(runOn), provider: name }),
          provider,
          machineId: runOn,
        })
      : null;
  }

  client(runOn: string, session: string): RemoteSessionClient | null {
    return this.#sessions.get(`${runOn}\n${session}`)?.client ?? null;
  }

  open(runOn: string, input: OpenSessionInput): Effect.Effect<RemoteSessionClient, Error> {
    return Effect.tryPromise({
      try: async () => {
        const refusal = this.refusal(runOn, input.agentId);
        if (refusal !== null) throw new Error(refusal);
        const key = `${runOn}\n${input.session}`;
        const opening = this.#opening.get(key);
        if (opening) {
          const client = await opening;
          if (client.provider === input.provider && client.running) return client;
          throw failure("other", "The session is opening with a different provider.");
        }
        const operation = this.#openSession(runOn, key, input);
        this.#opening.set(key, operation);
        try {
          return await operation;
        } finally {
          this.#opening.delete(key);
        }
      },
      catch: (error) =>
        // The runner left before the session opened. Nothing ran, so the message goes back to the queue.
        error instanceof SessionRunnerCallFailed && error.failure.kind === "stopped"
          ? new ProviderStoppedError(input.provider, error.message)
          : error instanceof SessionRunnerCallFailed
            ? // The runner's own words can send the person to a setting that it does not have.
              (this.#signInRefusal(runOn, input.provider, error.message) ??
              new Error(
                this.providerRefusal(runOn, input.provider) ??
                  sourceText("error.agent.runnerRefused", { reason: error.message }),
              ))
            : error instanceof Error
              ? error
              : new Error(String(error)),
    });
  }

  async #openSession(runOn: string, key: string, input: OpenSessionInput): Promise<RemoteSessionClient> {
    const existing = this.#sessions.get(key);
    if (existing?.client.running && existing.client.provider === input.provider) return existing.client;
    if (existing) {
      this.#sessions.delete(key);
      this.#post(runOn, existing.sessionKey, "close", {});
      existing.client.lost("The session started again.");
    }
    const sessionKey = randomUUID();
    const runner = this.#live.get(runOn);
    let opened: SessionRunnerOpened;
    try {
      opened = decodeOpened(
        await this.#call(
          runOn,
          input.agentId,
          sessionKey,
          "open",
          {
            provider: input.provider,
            serverName: "",
            agentId: input.agentId,
            agentName: input.agentName,
            threadId: input.threadId,
            title: input.title,
          },
          OPEN_TIMEOUT_MS,
        ),
      );
      const refusal = this.refusal(runOn, input.agentId);
      if (refusal !== null) throw new Error(refusal);
      if (runner !== this.#live.get(runOn)) throw failure("stopped", "The computer reconnected.");
    } catch (error) {
      if (runner && runner === this.#live.get(runOn)) this.#post(runOn, sessionKey, "close", {});
      throw error;
    }
    // A member who joined later, or an access change, ends the session: the provider there stops.
    const end = () => {
      this.#post(runOn, sessionKey, "close", {});
      const current = this.#sessions.get(key);
      if (current?.sessionKey !== sessionKey) return;
      this.#sessions.delete(key);
      current.client.lost(sourceText("error.agent.runnerNotAllowed"));
    };
    const canUseHomeMcp = (agentId: string): boolean => {
      if (agentId !== input.agentId) return false;
      if (this.#sessions.get(key)?.sessionKey !== sessionKey) return false;
      if (this.#notAllowed(runOn, agentId)) return false;
      if (!runner || this.#live.get(runOn) !== runner || runner.sessionId !== runnerSessionId(runOn)) return false;
      const paired = this.#pairing?.store.listPairedRunners() ?? [];
      const found = paired.find((entry) => entry.runnerId === runOn);
      return found?.trust === "owner-server" && found.memberId === runner.memberId;
    };
    const client = new RemoteSessionClient({
      provider: input.provider,
      runnerId: runOn,
      opened,
      canUseHomeMcp,
      canSendAttachments: () =>
        canUseHomeMcp(input.agentId) &&
        runner?.state.kind === "server" &&
        runner.state.readiness?.managedAttachments === true,
      transport: {
        call: async (operation, payload, timeoutMs) => {
          if (this.#notAllowed(runOn, input.agentId)) end();
          const expected = this.#expectedAccounts.get(key);
          // The sign-in of the runner can change after the last heartbeat, so the runner checks it again.
          const checked =
            expected !== undefined &&
            operation === "request" &&
            isDynamicRecord(payload) &&
            payload.method === "turn/start" &&
            this.accountState(runOn, expected) !== "unchecked"
              ? { ...payload, account: this.#accountDigests(runOn, expected) }
              : payload;
          try {
            return await this.#call(runOn, input.agentId, sessionKey, operation, checked, timeoutMs);
          } catch (error) {
            if (error instanceof SessionRunnerCallFailed && error.failure.message === RUNNER_ACCOUNT_CHANGED_MESSAGE)
              throw failure(
                "refused",
                sourceText("error.agent.runnerOtherAccount", { machine: this.machineName(runOn) }),
              );
            throw error;
          }
        },
        post: (operation, payload) => {
          if (operation !== "close" && this.#notAllowed(runOn, input.agentId)) return end();
          this.#post(runOn, sessionKey, operation, payload);
          if (operation === "close") {
            const current = this.#sessions.get(key);
            if (current?.sessionKey === sessionKey) this.#sessions.delete(key);
          }
        },
      },
    });
    this.#sessions.set(key, { runnerId: runOn, session: input.session, sessionKey, client });
    logger.info("Opened a session on a member's computer.", { provider: input.provider });
    return client;
  }

  close(runOn: string, session: string): Effect.Effect<void> {
    return Effect.sync(() => {
      const key = `${runOn}\n${session}`;
      const open = this.#sessions.get(key);
      if (!open) return;
      this.#sessions.delete(key);
      if (open.client.running) Effect.runFork(open.client.stop().pipe(Effect.ignore));
    });
  }

  pushWork(
    runOn: string | null,
    input: { agentId: string; threadId: string; folder: string; branch: string },
  ): Effect.Effect<SessionWorkPushed, Error> {
    if (runOn === null) return Effect.promise(() => pushSessionWork(input.folder, input.branch));
    return Effect.tryPromise({
      try: async () =>
        decodePushed(
          await this.#call(
            runOn,
            input.agentId,
            randomUUID(),
            "work-push",
            { agentId: input.agentId, threadId: input.threadId, branch: input.branch },
            WORK_TIMEOUT_MS,
          ),
        ),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    });
  }

  fetchWork(
    runOn: string | null,
    input: { agentId: string; threadId: string; folder: string; remoteUrl: string; branch: string },
  ): Effect.Effect<SessionWorkFetched, Error> {
    if (runOn === null) return Effect.promise(() => fetchSessionBranch(input.folder, input.remoteUrl, input.branch));
    return Effect.tryPromise({
      try: async () =>
        decodeFetched(
          await this.#call(
            runOn,
            input.agentId,
            randomUUID(),
            "work-fetch",
            { agentId: input.agentId, threadId: input.threadId, remoteUrl: input.remoteUrl, branch: input.branch },
            WORK_TIMEOUT_MS,
          ),
        ),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    });
  }

  /** Stops the host: every waiting call fails and every session is lost. */
  stop(): void {
    this.detach();
    this.#listeners.clear();
    this.#awaitedListeners.clear();
    for (const timer of this.#awaited.values()) clearTimeout(timer);
    this.#awaited.clear();
  }

  #event(sessionKey: string, operation: SessionRunnerOperation, payload: unknown): SessionRunnerCallEvent | null {
    const text = redactRunnerPayload(operation, payload);
    if (text === null || text.length > SESSION_RUNNER_PAYLOAD_MAX_LENGTH) return null;
    return { type: SESSION_RUNNER_CALL_EVENT, callId: randomUUID(), sessionKey, operation, payload: text };
  }

  /** The runner's member may no longer use the agent there: another member joined, or access changed. */
  #notAllowed(runnerId: string, agentId: string): boolean {
    // Revoke is checked on each call, so revoking ends the turns of the runner at once.
    if (this.#pairing?.store.isRevoked(runnerId)) return true;
    const known = this.#known.get(runnerId);
    return !known || !this.#link?.agentsOnlyFor(known.memberId).includes(agentId);
  }

  /** A poll arrived: the paired runner is alive, without a full state heartbeat. */
  touchRunner(runnerId: string): void {
    if (this.#pairing?.store.isRevoked(runnerId)) {
      this.forgetRunner(runnerId);
      return;
    }
    const live = this.#live.get(runnerId);
    if (live) live.seenAt = this.#now();
  }

  /** Queues a call for the next poll of a paired runner. False once the runner is revoked. */
  sendPaired(runnerId: string, event: SessionRunnerCallEvent): boolean {
    if (this.#pairing?.store.isRevoked(runnerId)) return false;
    return this.#pairing?.dialOut.push(runnerId, event) ?? false;
  }

  /** Removes a runner: its calls fail, its sessions end, and it shows no more, until it pairs again. */
  forgetRunner(runnerId: string): void {
    this.#offline(runnerId, "The runner was removed.");
    this.#stopWaiting(runnerId);
    if (this.#known.delete(runnerId)) {
      this.#save();
      this.#changed();
    }
    this.#pairing?.dialOut.drop(runnerId);
  }

  #call(
    runnerId: string,
    agentId: string,
    sessionKey: string,
    operation: SessionRunnerOperation,
    payload: unknown,
    timeoutMs: number,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const runner = this.#live.get(runnerId);
      const link = this.#link;
      const name = this.#known.get(runnerId)?.name ?? runnerId;
      if (!runner || !link) {
        reject(failure("stopped", sourceText("error.agent.runnerOffline", { machine: name })));
        return;
      }
      // Checked at each call, not only when the session opened.
      if (this.#notAllowed(runnerId, agentId)) {
        reject(failure("refused", sourceText("error.agent.runnerNotAllowed")));
        return;
      }
      const event = this.#event(sessionKey, operation, payload);
      if (!event) {
        reject(failure("other", "The request is too large for the computer."));
        return;
      }
      const timer = setTimeout(() => {
        if (this.#pending.delete(event.callId)) reject(failure("timeout", `${name} did not answer in time.`));
      }, timeoutMs);
      timer.unref?.();
      this.#pending.set(event.callId, { runnerId, resolve, reject, timer });
      if (!link.send(runner.sessionId, event)) {
        this.#pending.delete(event.callId);
        clearTimeout(timer);
        reject(failure("stopped", sourceText("error.agent.runnerOffline", { machine: name })));
      }
    });
  }

  #post(runnerId: string, sessionKey: string, operation: SessionRunnerOperation, payload: unknown): void {
    const runner = this.#live.get(runnerId);
    const event = this.#event(sessionKey, operation, payload);
    if (!runner || !event || !this.#link?.send(runner.sessionId, event))
      logger.warn("A message for a member's computer was not sent.", { operation });
  }

  /**
   * The runner went away: its calls fail and its sessions are lost, so their turns end with a clear error.
   * One that `returns` keeps its turns for the time that `expect` gives. `keep-waiting`: only its connection
   * ended, so what already waits for it goes on waiting.
   */
  #offline(runnerId: string, reason: string, how: "gone" | "returns" | "keep-waiting" = "gone"): void {
    this.#pairing?.dialOut.drop(runnerId);
    if (!this.#live.delete(runnerId)) return;
    if (how === "gone") this.#stopWaiting(runnerId);
    for (const [callId, pending] of [...this.#pending]) {
      if (pending.runnerId !== runnerId) continue;
      this.#pending.delete(callId);
      clearTimeout(pending.timer);
      pending.reject(failure("stopped", reason));
    }
    for (const [key, open] of [...this.#sessions]) {
      if (open.runnerId !== runnerId) continue;
      this.#sessions.delete(key);
      open.client.lost(reason, how === "returns");
    }
    this.#changed();
  }

  #expire(): void {
    const now = this.#now();
    for (const runner of [...this.#live.values()]) {
      if (this.#pairing?.store.isRevoked(runner.runnerId)) {
        this.forgetRunner(runner.runnerId);
        continue;
      }
      if (now - runner.seenAt <= RUNNER_EXPIRY_MS) continue;
      const name = this.#known.get(runner.runnerId)?.name ?? runner.runnerId;
      this.#offline(runner.runnerId, sourceText("error.agent.runnerOffline", { machine: name }));
    }
  }

  #load(): void {
    if (!this.#storePath) return;
    try {
      const value: RunnerPayload = JSON.parse(readFileSync(this.#storePath, "utf8"));
      if (!isDynamicRecord(value) || !Array.isArray(value.runners)) return;
      for (const entry of value.runners) {
        if (
          isDynamicRecord(entry) &&
          isString(entry.runnerId) &&
          isString(entry.memberId) &&
          isString(entry.name) &&
          typeof entry.lastSeenAt === "number"
        )
          this.#known.set(entry.runnerId, {
            runnerId: entry.runnerId,
            memberId: entry.memberId,
            name: entry.name,
            lastSeenAt: entry.lastSeenAt,
          });
      }
    } catch {
      // No file yet, or one that cannot be read: the runners come back with their next state.
    }
  }

  #save(): void {
    const path = this.#storePath;
    if (!path) return;
    const runners = [...this.#known.values()]
      .sort((left, right) => right.lastSeenAt - left.lastSeenAt)
      .slice(0, KNOWN_RUNNERS_MAX);
    if (runners.length < this.#known.size) {
      const kept = new Set(runners.map((runner) => runner.runnerId));
      for (const runnerId of [...this.#known.keys()]) if (!kept.has(runnerId)) this.#known.delete(runnerId);
    }
    const text = JSON.stringify({ version: 1, runners });
    this.#saving = this.#saving
      .then(async () => {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${randomUUID()}.tmp`;
        await writeFile(temporary, text, { mode: 0o600 });
        await rename(temporary, path);
      })
      .catch((error) => logger.warn("The list of member computers was not saved.", toLogValue(error)));
  }
}
