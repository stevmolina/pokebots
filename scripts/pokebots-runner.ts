/**
 * `pokebots-runner`: the process that owns provider children, so that an app restart does not end
 * them. The app starts it only with "Keep agents running during updates" or `POKEBOTS_RUNNER`.
 * `bun run build:pokebots-runner` bundles it into one script, which the app's managed Bun runs.
 *
 *   bun pokebots-runner.js --dir=<private folder> [--build=<id>] [--idle-exit-ms=<n>] …
 */
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import { AcpAgentClient } from "../src/backend/acp-client";
import { showAgentComputerTools, showDeviceTools } from "../src/backend/agent/tool-catalog";
import { TurnContext } from "../src/backend/agent/turn-context";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { ClaudeAgentClient } from "../src/backend/claude-client";
import { type OpenCodeEndpoint, openCodeClientOptions } from "../src/backend/opencode-client-options";
import { type ProviderClientOperationError, providerFailure } from "../src/backend/provider-client-effects";
import { acpRunnerSources } from "../src/backend/runner-client/acp-setup";
import { CLAUDE_THREAD_SETUP, isClaudeThreadSetup } from "../src/backend/runner-client/claude-thread-setup";
import { startRunnerBroker } from "../src/runner/runner-broker";
import { runnerLog } from "../src/runner/runner-log";
import type { RunnerClient, RunnerClientListener } from "../src/runner/runner-session";

const MIB = 1024 * 1024;

const flags = new Map(
  process.argv.slice(2).flatMap((argument) => {
    const match = /^--([a-z-]+)=(.*)$/u.exec(argument);
    return match?.[1] && match[2] !== undefined ? [[match[1], match[2]] as const] : [];
  }),
);

function numberFlag(name: string, fallback: number): number {
  const value = Number(flags.get(name) ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} is not a number.`);
  return value;
}

/** One for the broker, as the host keeps one for its service: a new client resumes the same threads. */
const codexTurnContext = new TurnContext();

function strings(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, entry] of Object.entries(isDynamicRecord(value) ? value : {})) {
    if (isString(entry)) result[name] = entry;
  }
  return result;
}

/** The CLI gets the environment of the host and nothing of this process. */
function createClient(spec: DynamicRecord, context: DynamicRecord): RunnerClient {
  if (spec.provider === "codex") return codexClient(context);
  if (spec.provider === "claude") return claudeClient(context);
  if (spec.provider === "opencode") return opencodeClient(context);
  throw new Error("The runner cannot make this provider client.");
}

function codexClient(context: DynamicRecord): RunnerClient {
  const { executable, requestTimeoutMs, environment, configOverrides, modelAddressVariable } = context;
  if (!isString(executable)) throw new Error("The runner cannot make this provider client.");
  return new CodexAppServerClient(
    executable,
    isNumber(requestTimeoutMs) ? requestTimeoutMs : undefined,
    strings(environment),
    codexTurnContext,
    Array.isArray(configOverrides) ? configOverrides.filter(isString) : [],
    isString(modelAddressVariable) ? modelAddressVariable : undefined,
    {},
  );
}

/** The host sends the context again before each request, so a changed setting applies as in the host. */
function claudeClient(first: DynamicRecord): RunnerClient {
  let context = first;
  const { cli, requestTimeoutMs, stateDirectory } = first;
  if (!isDynamicRecord(cli) || !isString(cli.executable))
    throw new Error("The runner cannot make this provider client.");
  const source = cli.source === "system" || cli.source === "managed" ? cli.source : undefined;
  const show = () => {
    showAgentComputerTools(() => context.agentComputerTools === true);
    showDeviceTools(() => context.deviceTools === true);
  };
  show();
  let listener: RunnerClientListener | null = null;
  const client: ClaudeAgentClient = new ClaudeAgentClient(
    {
      executable: cli.executable,
      version: isString(cli.version) ? cli.version : "",
      ...(source ? { source } : {}),
      ...(isString(cli.launchPath) ? { launchPath: cli.launchPath } : {}),
    },
    undefined,
    undefined,
    isNumber(requestTimeoutMs) ? requestTimeoutMs : undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    isString(stateDirectory) ? stateDirectory : undefined,
    () => strings(context.agentEnvironment),
    undefined,
    () => (isString(context.fallbackApiKey) ? context.fallbackApiKey : null),
    () => context.userSetup === true,
    () => context.claudeAiTools === true,
    {
      environment: () => strings(context.environment),
      threadSetup: (input) =>
        client
          .askHost(CLAUDE_THREAD_SETUP, input)
          .pipe(
            Effect.flatMap((setup) =>
              isClaudeThreadSetup(setup)
                ? Effect.succeed(setup)
                : Effect.fail<ProviderClientOperationError>(
                    providerFailure(new Error("The app sent no thread setup.")),
                  ),
            ),
          ),
      stateChanged: () => listener?.stateChanged(),
      processChanged: (pid, running) => listener?.processChanged(pid, running),
    },
  );
  return Object.assign(client, {
    watch: (next: RunnerClientListener) => {
      listener = next;
    },
    updateContext: (next: DynamicRecord) => {
      context = next;
      show();
    },
  });
}

/** As `claudeClient`: the newest context holds what the client reads while it runs. */
function opencodeClient(first: DynamicRecord): RunnerClient {
  let context = first;
  const { cli, requestTimeoutMs } = first;
  if (!isDynamicRecord(cli) || !isString(cli.executable))
    throw new Error("The runner cannot make this provider client.");
  const source = cli.source === "system" || cli.source === "managed" ? cli.source : undefined;
  const show = () => {
    showAgentComputerTools(() => context.agentComputerTools === true);
    showDeviceTools(() => context.deviceTools === true);
  };
  show();
  const endpoints = () => (Array.isArray(context.endpoints) ? context.endpoints.filter(isOpenCodeEndpoint) : []);
  let listener: RunnerClientListener | null = null;
  const client: AcpAgentClient = new AcpAgentClient(
    {
      executable: cli.executable,
      version: isString(cli.version) ? cli.version : "",
      ...(source ? { source } : {}),
      ...(isString(cli.launchPath) ? { launchPath: cli.launchPath } : {}),
    },
    isNumber(requestTimeoutMs) ? requestTimeoutMs : undefined,
    {
      ...openCodeClientOptions({
        endpoints,
        hasApiKey: () => context.hasApiKey === true,
        environment: () => ({ ...strings(context.environment), ...strings(context.agentEnvironment) }),
        servesModel: (modelId) => {
          const released = Array.isArray(context.releasedEndpoints) ? context.releasedEndpoints.filter(isString) : [];
          return !released.some((id) => modelId.startsWith(`${id}/`));
        },
      }),
      ...acpRunnerSources((method, params) => client.askHost(method, params), "opencode"),
      baseEnv: () => strings(context.environment),
      extraEnv: () => strings(context.agentEnvironment),
      stateChanged: () => listener?.stateChanged(),
      processChanged: (pid, running) => listener?.processChanged(pid, running),
    },
  );
  return Object.assign(client, {
    watch: (next: RunnerClientListener) => {
      listener = next;
    },
    updateContext: (next: DynamicRecord) => {
      context = next;
      show();
    },
  });
}

function isOpenCodeEndpoint(value: unknown): value is OpenCodeEndpoint {
  return (
    isDynamicRecord(value) && isString(value.id) && isString(value.name) && typeof value.hasCredentials === "boolean"
  );
}

const dir = flags.get("dir");
if (!dir) throw new Error("Give the private folder of the runner with --dir.");
// Windows stays off: it has no Unix socket folder with these permissions.
if (process.platform === "win32") throw new Error("The runner does not run on Windows.");

const broker = startRunnerBroker({
  dir,
  build: flags.get("build") ?? "development",
  createClient,
  toolHoldMs: numberFlag("tool-hold-ms", 15_000),
  updateLeaseMs: numberFlag("update-lease-ms", 10 * 60_000),
  disconnectLeaseMs: numberFlag("disconnect-lease-ms", 2 * 60_000),
  idleExitMs: numberFlag("idle-exit-ms", 60_000),
  limits: {
    turnBytes: numberFlag("turn-limit-bytes", 32 * MIB),
    totalBytes: numberFlag("total-limit-bytes", 256 * MIB),
  },
  front: {
    holdMs: numberFlag("front-hold-ms", 15_000),
    claimMs: numberFlag("front-claim-ms", 60_000),
  },
  resultLimit: numberFlag("result-limit", 10_000),
  resultLimitBytes: numberFlag("result-limit-bytes", 64 * MIB),
});

if (!broker) {
  runnerLog("Another runner already serves this folder.");
} else {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => broker.stop());
  process.on("uncaughtException", (error) => {
    runnerLog(`Unexpected error: ${error.stack ?? error.message}`);
    broker.stop();
  });
  await broker.closed;
}
process.exit(0);
