/**
 * `pokebots-runner`: the process that owns provider children, so that an app restart does not end
 * them. No host starts it yet. `bun run build:pokebots-runner` compiles it to one executable.
 *
 *   pokebots-runner --dir=<private folder> [--build=<id>] [--idle-exit-ms=<n>] …
 */
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { startRunnerBroker } from "../src/runner/runner-broker";
import { runnerLog } from "../src/runner/runner-log";
import type { RunnerClient } from "../src/runner/runner-session";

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

/** Codex only. The other providers, and the account environment from the host, come later. */
function createClient(spec: DynamicRecord): RunnerClient {
  const { provider, executable, env } = spec;
  if (provider !== "codex" || !isString(executable)) throw new Error("The runner cannot make this provider client.");
  const extra: Record<string, string> = {};
  for (const [name, value] of Object.entries(isDynamicRecord(env) ? env : {})) {
    if (isString(value)) extra[name] = value;
  }
  return new CodexAppServerClient(executable, undefined, extra);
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
