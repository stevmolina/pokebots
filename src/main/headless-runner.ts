// The headless server runner: `SessionRunnerClient` with the provider
// CLIs of this machine (Claude and Codex) and the v2 HTTPS transport,
// with no Electron and no window.
import { hostname } from "node:os";
import { join } from "node:path";
import type { AgentEvent, SessionRunnerServer } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { SESSION_RUNNER_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v1";
import { createOpenBotLogger, redactText, registerSecretValue, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import { ConversationRuntime } from "../backend/agent/conversation-runtime";
import { ProviderRuntime } from "../backend/agent/provider-runtime";
import type { AgentClient, AgentProvider } from "../backend/agent-client";
import { AgentStore } from "../backend/agent-store";
import { runCauseEffect } from "../backend/effect-boundary";
import { OpenBotDatabase } from "../backend/openbot-database";
import { BUILT_IN_PROVIDER_DRIVERS, NO_PROVIDER_CREDENTIALS } from "../backend/provider-drivers";
import { ensureRunnerDir, homeServerId, readRunnerId } from "./headless-runner-store";
import {
  parseRunnerCall,
  pollRunnerOnce,
  RUNNER_V2_ROUTES,
  RunnerHomeError,
  type RunnerMachineKind,
  resolveHomeUrl,
  runnerSendEffect,
} from "./headless-runner-transport";
import { SessionRunnerClient } from "./session-runner-client";

const logger = createOpenBotLogger("headless-runner");

/** The providers a headless runner offers: this machine's own sign-ins of Claude and Codex. */
const HEADLESS_RUNNER_PROVIDERS: readonly AgentProvider[] = ["claude", "codex"];

/** How long the runner waits between poll reconnects, from 1 s to 30 s with jitter. */
const POLL_RETRY_BASE_MS = 1_000;
const POLL_RETRY_MAX_MS = 30_000;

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
  database: OpenBotDatabase;
  stopProviders(): Promise<void>;
}

/** The providers of this machine (Claude and Codex), on a private profile in the runner dir. */
function createRunnerProviders(dir: string, stopping: { current: boolean }): RunnerProviderSet {
  const database = new OpenBotDatabase(join(dir, "profile"));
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
    credentials: NO_PROVIDER_CREDENTIALS,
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
  const servers = (): readonly SessionRunnerServer[] => [
    {
      serverId,
      serverName: options.name,
      enabled: !stopped.current,
      supported: true,
      connected: linkUp,
    },
  ];
  const send = (
    target: string,
    path: string,
    body: { runnerId?: string; available?: boolean; machineName?: string; providers?: string[]; messages?: unknown },
  ) => {
    if (target !== serverId) return Effect.void;
    if (path === SESSION_RUNNER_ROUTES.state && isDynamicRecord(body)) {
      if (
        !isString(body.runnerId) ||
        typeof body.available !== "boolean" ||
        !isString(body.machineName) ||
        !Array.isArray(body.providers) ||
        !body.providers.every(isString)
      )
        return Effect.void;
      return runnerSendEffect(
        homeUrl,
        options.token,
        RUNNER_V2_ROUTES.state,
        {
          runnerId: body.runnerId,
          available: body.available,
          machineName: body.machineName,
          providers: body.providers,
          kind: options.kind,
        },
        { appVersion },
      );
    }
    if (path === SESSION_RUNNER_ROUTES.out && isDynamicRecord(body))
      return runnerSendEffect(homeUrl, options.token, RUNNER_V2_ROUTES.out, body, { appVersion });
    return Effect.void;
  };
  const client = new SessionRunnerClient({
    servers,
    disable: () =>
      Effect.sync(() => {
        stopped.current = true;
      }),
    send: (target, path, body) => send(target, path, body),
    createClient: (provider: AgentProvider) => providers.createSessionRunnerClient(provider),
    providers: () => providers.sessionRunnerProviders(),
    machineName: () => options.name || machineName(),
    runnerId: () => runnerId,
    workRoot: () => join(dir, "work"),
  });
  client.start();

  const poll = async (): Promise<void> => {
    let retryMs = POLL_RETRY_BASE_MS;
    while (!stopped.current) {
      try {
        const events = await pollRunnerOnce(homeUrl, options.token, { appVersion });
        retryMs = POLL_RETRY_BASE_MS;
        if (!linkUp) {
          linkUp = true;
          client.reconcile();
        }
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
        if (error instanceof RunnerHomeError && error.status === 401) {
          logger.warn("The home rejected the runner token; pairing again is needed.");
          stopped.current = true;
          options.onUnauthorized();
          break;
        }
        if (linkUp) {
          linkUp = false;
          client.reconcile();
        }
        const wait = Math.min(POLL_RETRY_MAX_MS, retryMs * (1 + Math.random() * 0.2));
        logger.warn("The home is not reached; the poll tries again.", toLogValue(error));
        await sleep(wait, stopped);
        retryMs = Math.min(POLL_RETRY_MAX_MS, retryMs * 2);
      }
    }
  };
  void poll().catch((error) => logger.warn("The poll loop ended.", toLogValue(error)));

  const stop = async (): Promise<void> => {
    if (!stopped.current) stopped.current = true;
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
