// The headless server runner: `SessionRunnerClient` with the provider
// CLIs of this machine and the v2 HTTPS transport,
// with no Electron and no window.
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { AgentEvent, SessionRunnerServer } from "@pokebots/contracts/ipc";
import type { DynamicRecord } from "@pokebots/contracts/runtime-values";
import { SESSION_RUNNER_PAUSE_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-pause-v1";
import {
  SESSION_RUNNER_ROUTES,
  SESSION_RUNNER_STATE_INTERVAL_MS,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  SESSION_RUNNER_V2_ROUTES,
  type SessionRunnerAccounts,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { createPokebotsLogger, redactText, registerSecretValue, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import { ConversationRuntime } from "../backend/agent/conversation-runtime";
import { ProviderRuntime } from "../backend/agent/provider-runtime";
import type { AgentClient, AgentProvider } from "../backend/agent-client";
import { AgentStore } from "../backend/agent-store";
import { runCauseEffect } from "../backend/effect-boundary";
import { PokebotsDatabase } from "../backend/pokebots-database";
import { BUILT_IN_PROVIDER_DRIVERS, NO_PROVIDER_CREDENTIALS } from "../backend/provider-drivers";
import { ensureRunnerDir, homeServerId, readRunnerId } from "./headless-runner-store";
import {
  downloadRunnerProgram,
  parseRunnerCall,
  pollRunnerOnce,
  postRunnerJson,
  RUNNER_V2_ROUTES,
  RunnerHomeError,
  type RunnerMachineKind,
  resolveHomeUrl,
  runnerSendEffect,
} from "./headless-runner-transport";
import type { RunnerProgram } from "./runner-program-file";
import { RunnerUpdater } from "./runner-updater";
import { accountDigest, runnerAccountKey } from "./session-runner-account";
import { SessionRunnerClient, type SessionRunnerClientOptions } from "./session-runner-client";

import type { SessionRunnerMetricsDeps } from "./session-runner-metrics";

const logger = createPokebotsLogger("headless-runner");

/** The providers a headless runner offers: only this machine's own sign-ins. */
const HEADLESS_RUNNER_PROVIDERS: readonly AgentProvider[] = ["claude", "codex", "antigravity", "muse", "grok"];

/** How long the runner waits between poll reconnects, from 1 s to 30 s with jitter. */
const POLL_RETRY_BASE_MS = 1_000;
const POLL_RETRY_MAX_MS = 30_000;
/** The first paired homes expire runners after three state intervals. */
const RUNNER_EXPIRY_MS = SESSION_RUNNER_STATE_INTERVAL_MS * 3;

function isTransient(error: unknown): boolean {
  if (!(error instanceof RunnerHomeError) || error.status === null) return true;
  return error.status === 408 || error.status === 429 || error.status >= 500;
}

export interface HeadlessRunnerOptions {
  /** The runner data dir. Made with mode 0700 when missing. */
  dir: string;
  /** The home base URL, normalized with `resolveHomeUrl`. */
  homeUrl: string;
  /** The v2 runner token (`sr2_...`). Held in memory only, never logged. */
  token: string;
  /** The human name the home shows for this machine. */
  name: string;
  kind: RunnerMachineKind;
  appVersion?: string | null;
  /** Called once when the home rejects the token, so the CLI can exit instead of hanging. */
  onUnauthorized: () => void;
  /** The file that this process runs from, and what it can do about it. Absent: the home learns no version. */
  program?: RunnerProgram;
  /** Told once, when the home took the first state of this process. */
  onConnected?: () => void;
  /** A checked program is on disk, and the sessions ended. The caller starts it and ends this process. */
  onReplace?: (id: string, file: string) => void;
  /** Where the machine readings come from. Only a check sets this. */
  metricsDeps?: SessionRunnerMetricsDeps;
}

export interface HeadlessRunner {
  readonly runnerId: string;
  readonly serverId: string;
  readonly providers: () => string[];
  stop(): Promise<void>;
}

function sleep(ms: number, aborted: { current: boolean }): Promise<void> {
  const end = Date.now() + ms;
  return new Promise((resolve) => {
    const tick = () => {
      if (aborted.current || Date.now() >= end) return resolve();
      setTimeout(tick, Math.min(250, end - Date.now()));
    };
    tick();
  });
}

function machineName(): string {
  try {
    return hostname().slice(0, 64) || "server";
  } catch {
    return "server";
  }
}

interface RunnerProviderSet {
  providers: ProviderRuntime;
  database: PokebotsDatabase;
  stopProviders(): Promise<void>;
}

/** The providers of this machine, on a private profile in the runner dir. */
function createRunnerProviders(dir: string, stopping: { current: boolean }): RunnerProviderSet {
  const database = new PokebotsDatabase(join(dir, "profile"));
  const store = new AgentStore(join(dir, "profile"), join(dir, "home"), database);
  const conversation = new ConversationRuntime(
    store,
    (_event: AgentEvent) => undefined,
    () => [],
  );
  const providers = new ProviderRuntime({
    offProviders: BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id).filter(
      (id): id is AgentProvider => !HEADLESS_RUNNER_PROVIDERS.includes(id),
    ),
    conversation,
    hooks: {
      bindClient: (_client: AgentClient) => undefined,
      onProvidersReady: () => Effect.void,
      onProviderLost: (_client: AgentClient) => undefined,
      onClientStopped: (_client: AgentClient) => Effect.void,
      isStopping: () => stopping.current,
      isProviderBusy: (_provider: AgentProvider) => false,
      isAgentBusy: (_agentId: string) => false,
      isProviderAssigned: (_provider: AgentProvider) => true,
      onAgentClientLost: (_agentId: string, _client: AgentClient) => Effect.void,
      sharedRoot: () => join(dir, "shared"),
      onProviderResumed: (_provider: AgentProvider) => undefined,
      onProviderActivated: (_provider: AgentProvider, _revision: number) => Effect.void,
      captureConfigRevision: () => 0,
    },
    emit: (_event: AgentEvent) => undefined,
    emitError: (code: string, error: unknown) => {
      logger.warn("A provider reported an error.", { code, error: redactText(String(error)) });
    },
    requestTimeoutMs: 30_000,
    preferredProvider: "claude",
    clientFactory: null,
    bundledExecutables: {},
    credentials: { ...NO_PROVIDER_CREDENTIALS, useAntigravityCliProfile: true },
    redactMcp: (text: string) => redactText(text),
  });
  const stopProviders = async (): Promise<void> => {
    const shared = await runCauseEffect(providers.dispose()).catch(() => []);
    for (const item of shared ?? []) {
      try {
        await runCauseEffect(item.stop().pipe(Effect.ignore));
      } catch {
        // Best effort: the process ends anyway.
      }
    }
    providers.markStopped();
  };
  return { providers, database, stopProviders };
}

/**
 * Starts the providers, the runner client and the poll loop. Resolves when
 * the runner is up; `stop` ends it. The process stays alive on the client's
 * heartbeat and the poll loop.
 */
export async function startHeadlessRunner(options: HeadlessRunnerOptions): Promise<HeadlessRunner> {
  const dir = ensureRunnerDir(options.dir);
  // Exact-match masking in every later log line: the token is random text that no rule can see.
  registerSecretValue(options.token);
  const homeUrl = resolveHomeUrl(options.homeUrl);
  const runnerId = readRunnerId(dir);
  const serverId = homeServerId(homeUrl);
  const stopped = { current: false };
  const appVersion = options.appVersion ?? null;

  const { providers, database, stopProviders } = createRunnerProviders(dir, stopped);
  await runCauseEffect(providers.start());
  logger.info("The runner providers started.", { providers: providers.sessionRunnerProviders() });

  let linkUp = true;
  let accessDenied = false;
  let flushOnStop = true;
  let link = new AbortController();
  const shutdown = new AbortController();
  let reconnecting: ReturnType<typeof Promise.withResolvers<boolean>> | null = null;
  let latestState: DynamicRecord | null = null;
  let connected = false;
  /** True while this runner ends into an update: the home keeps the queued turns for the new program. */
  let restarting = false;
  let deadline = performance.now() + RUNNER_EXPIRY_MS;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const digestKey = runnerAccountKey(options.token);
  const sharedRoot = options.kind === "server" ? process.env.POKEBOTS_SHARED_AGENT_ROOT : undefined;
  const sharedReady = () => !!sharedRoot && existsSync(join(sharedRoot, ".pokebots-shared"));
  const accountDigestOf = (provider: AgentProvider): string | null => {
    const identity = providers.accountIdentity(provider);
    return identity === null ? null : accountDigest(digestKey, provider, identity);
  };
  /** Read at each state, so a new sign-in on this machine reaches the home with the next heartbeat. */
  const accountDigests = (): SessionRunnerAccounts => {
    const claude = accountDigestOf("claude");
    const codex = accountDigestOf("codex");
    return { ...(claude ? { claude } : {}), ...(codex ? { codex } : {}) };
  };
  const servers = (): readonly SessionRunnerServer[] => [
    {
      serverId,
      serverName: options.name,
      enabled: !stopped.current,
      supported: true,
      connected: linkUp,
      v2: true,
      pause: restarting,
    },
  ];
  /** The home took a state of this process, so the program works. */
  const announced = (): void => {
    if (connected || stopped.current) return;
    connected = true;
    options.onConnected?.();
  };
  const finishReconnect = (ok: boolean): void => {
    reconnecting?.resolve(ok);
    reconnecting = null;
  };
  const disconnect = (): void => {
    clearTimeout(expiry);
    finishReconnect(false);
    if (!linkUp) return;
    linkUp = false;
    link.abort();
    link = new AbortController();
    client.reconcile();
  };
  const expire = (): void => {
    if (!stopped.current && linkUp && performance.now() >= deadline) disconnect();
  };
  const contact = (): void => {
    expire();
    if (!linkUp || stopped.current) return;
    deadline = performance.now() + RUNNER_EXPIRY_MS;
    clearTimeout(expiry);
    expiry = setTimeout(disconnect, RUNNER_EXPIRY_MS);
  };
  const handleDenial = (error: unknown): boolean => {
    if (!(error instanceof RunnerHomeError) || (error.status !== 401 && error.status !== 403)) return false;
    accessDenied = true;
    disconnect();
    if (error.status === 401 && !stopped.current) {
      logger.warn("The home rejected the runner token; pairing again is needed.");
      stopped.current = true;
      shutdown.abort();
      options.onUnauthorized();
    }
    return true;
  };
  const suspendOutput = (): void => {
    expire();
    if (linkUp) reconnecting ??= Promise.withResolvers<boolean>();
  };
  const markStopped = (): void => {
    stopped.current = true;
    shutdown.abort();
    clearTimeout(expiry);
    if (reconnecting) flushOnStop = false;
    finishReconnect(false);
  };
  const sendHome = (path: string, body: DynamicRecord, epoch: AbortController, signal?: AbortSignal) => {
    const pending = reconnecting;
    return runnerSendEffect(homeUrl, options.token, path, body, { appVersion, signal }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (epoch !== link || body.available === false || stopped.current) return;
          if (path === RUNNER_V2_ROUTES.state) announced();
          // The state route can be healthy while long polls time out. Only a fresh announcement
          // from this outage can release queued output.
          if (reconnecting && (pending !== reconnecting || body !== latestState)) return;
          contact();
          if (pending && pending === reconnecting) finishReconnect(true);
        }),
      ),
      Effect.tapError(({ cause }) =>
        Effect.sync(() => {
          if (handleDenial(cause) || epoch !== link || stopped.current || !linkUp || body.available === false) return;
          if (isTransient(cause)) suspendOutput();
          else if (path === RUNNER_V2_ROUTES.state || (cause instanceof RunnerHomeError && cause.status === 404))
            disconnect();
        }),
      ),
      Effect.asVoid,
    );
  };
  const send: SessionRunnerClientOptions["send"] = (target, path, body) =>
    Effect.suspend(() => {
      if (target !== serverId || !options.token || accessDenied) return Effect.void;
      expire();
      const epoch = link;
      if (path === SESSION_RUNNER_V2_ROUTES.desktopState && "available" in body) {
        const state = {
          ...body,
          kind: options.kind,
          ...(updater ? { program: updater.report() } : {}),
          ...(body.available && sharedReady() ? { sharedWorkspaces: true } : {}),
          ...(body.available ? { accounts: accountDigests() } : {}),
          ...(body.readiness && options.kind === "server"
            ? { readiness: { ...body.readiness, managedAttachments: true } }
            : {}),
        };
        if (body.available) {
          latestState = state;
          if (!linkUp || stopped.current) return Effect.void;
        }
        return sendHome(
          RUNNER_V2_ROUTES.state,
          state,
          epoch,
          body.available ? AbortSignal.any([epoch.signal, shutdown.signal]) : undefined,
        );
      }
      // The end of the process into an update. The home reads the step and waits for the new program.
      if (path === SESSION_RUNNER_PAUSE_ROUTES.pause)
        return latestState && updater
          ? sendHome(RUNNER_V2_ROUTES.state, { ...latestState, available: false, program: updater.report() }, epoch)
          : Effect.void;
      if (path !== SESSION_RUNNER_ROUTES.out || !("messages" in body)) return Effect.void;
      // Waiting here holds later batches in the client's ordered queue.
      const deliver = () =>
        Effect.gen(function* () {
          const gate = reconnecting;
          if (gate && !(yield* Effect.promise(() => gate.promise))) return;
          expire();
          if (accessDenied || epoch !== link) return;
          const messages = linkUp && flushOnStop ? body.messages : body.messages.filter(({ kind }) => kind === "exit");
          if (messages.length > 0)
            yield* sendHome(RUNNER_V2_ROUTES.out, { messages }, epoch, linkUp ? epoch.signal : undefined);
        });
      // Retry refused replies and notifications once after recovery. A missing response is
      // ambiguous, and replaying a provider request could run the same tool twice.
      return deliver().pipe(
        Effect.catchIf(
          ({ cause }) =>
            cause instanceof RunnerHomeError &&
            (cause.status === 429 || cause.status === 503) &&
            body.messages.every(({ kind }) => kind === "notification" || kind === "reply") &&
            epoch === link &&
            linkUp &&
            !stopped.current,
          deliver,
        ),
      );
    });
  const client = new SessionRunnerClient({
    acceptManagedAttachments: options.kind === "server",
    ...(sharedRoot
      ? {
          workspaceFor: (id: string) => {
            if (!/^agent-[a-zA-Z0-9-]+$/.test(id) || !sharedReady()) return null;
            const folder = join(sharedRoot, id);
            return existsSync(folder) ? folder : null;
          },
        }
      : {}),
    accountDigest: accountDigestOf,
    servers,
    disable: () => Effect.sync(markStopped),
    send,
    createClient: (provider: AgentProvider) => providers.createSessionRunnerClient(provider),
    providers: () => providers.sessionRunnerProviders(),
    machineName: () => options.name || machineName(),
    runnerId: () => runnerId,
    workRoot: () => join(dir, "work"),
    dataPath: dir,
    ...(options.metricsDeps ? { metricsDeps: options.metricsDeps } : {}),
  });
  const onReplace = options.onReplace;
  const updater = options.program
    ? new RunnerUpdater({
        program: options.program,
        busy: () => client.hasActiveWork(),
        download: (bytes) =>
          downloadRunnerProgram(homeUrl, options.token, bytes, { appVersion, signal: shutdown.signal }),
        changed: () => {
          if (!latestState || !updater || stopped.current) return;
          latestState = { ...latestState, program: updater.report() };
          // A lost report goes out again with the next heartbeat.
          if (linkUp && !accessDenied)
            void Effect.runPromise(sendHome(RUNNER_V2_ROUTES.state, latestState, link).pipe(Effect.ignore));
        },
        replace: onReplace
          ? async (id, file) => {
              restarting = true;
              await client.dispose({ returnsAfterUpdate: true });
              markStopped();
              await stopProviders();
              database.close();
              onReplace(id, file);
            }
          : null,
      })
    : null;
  client.start();
  contact();

  const restore = async (epoch: AbortController): Promise<void> => {
    // The host needs a state announcement before it accepts output, including after a restart.
    const pending = reconnecting;
    let state: DynamicRecord | null;
    do {
      state = latestState;
      if (!state) return;
      await postRunnerJson(homeUrl, options.token, RUNNER_V2_ROUTES.state, state, {
        appVersion,
        signal: AbortSignal.any([epoch.signal, shutdown.signal]),
      });
      if (epoch !== link || stopped.current || pending !== reconnecting) return;
      announced();
      contact();
    } while (state !== latestState && epoch === link);
    if (epoch !== link) return;
    finishReconnect(true);
    accessDenied = false;
    if (!linkUp) {
      deadline = performance.now() + RUNNER_EXPIRY_MS;
      linkUp = true;
      contact();
      client.reconcile();
    }
  };

  const poll = async (): Promise<void> => {
    let retryMs = POLL_RETRY_BASE_MS;
    while (!stopped.current) {
      const epoch = link;
      try {
        const { events, update } = await pollRunnerOnce(homeUrl, options.token, {
          appVersion,
          signal: AbortSignal.any([epoch.signal, shutdown.signal]),
        });
        if (stopped.current || epoch !== link) continue;
        expire();
        if (epoch !== link) continue;
        if (reconnecting || !linkUp) {
          try {
            await restore(epoch);
          } catch (error) {
            if (!handleDenial(error) && epoch === link && !isTransient(error)) disconnect();
            logger.warn("The runner state could not be sent after a poll.", toLogValue(error));
          }
        } else contact();
        retryMs = POLL_RETRY_BASE_MS;
        if (epoch !== link || !linkUp) continue;
        updater?.offer(update);
        for (const raw of events) {
          if (stopped.current) break;
          try {
            const event = parseRunnerCall(raw);
            if (event) client.handleCall(serverId, event);
          } catch (error) {
            logger.warn("The home polled an invalid call.", toLogValue(error));
          }
        }
      } catch (error) {
        if (stopped.current) break;
        if (handleDenial(error)) {
          if (stopped.current) break;
        } else if (epoch !== link) continue;
        else if (isTransient(error)) suspendOutput();
        else disconnect();
        const wait = Math.min(POLL_RETRY_MAX_MS, retryMs * (1 + Math.random() * 0.2));
        logger.warn("The home is not reached; the poll tries again.", toLogValue(error));
        await sleep(wait, stopped);
        retryMs = Math.min(POLL_RETRY_MAX_MS, retryMs * 2);
      }
    }
  };
  void poll().catch((error) => logger.warn("The poll loop ended.", toLogValue(error)));

  const stop = async (): Promise<void> => {
    if (restarting) return;
    markStopped();
    await client.dispose();
    await stopProviders();
    database.close();
  };

  return {
    runnerId,
    serverId,
    providers: () => providers.sessionRunnerProviders(),
    stop,
  };
}
