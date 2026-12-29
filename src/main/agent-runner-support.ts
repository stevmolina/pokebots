/**
 * Whether this app can keep agents running during updates, and what starts `pokebots-runner`: the
 * bundled script of this build and the Bun that the app manages (`native-runtime.lock.json`). The app
 * holds no Bun of its own, so an update stays small; the managed one downloads when it is not there.
 */
import { existsSync } from "node:fs";
import { Effect } from "effect";
import type { RunnerCommand } from "../backend/runner-client/runner-process";
import type { ProviderRuntimeManager } from "./provider-runtime-manager";

/** The script in `out/main` (`bun run build:pokebots-runner`). */
export const RUNNER_SCRIPT = "pokebots-runner.js";

export interface AgentRunnerSupport {
  /** True for a server, whose update stops the runner with it. */
  readonly server: boolean;
  /** True when Settings can offer the switch. */
  readonly available: boolean;
  /** Null while the managed Bun is not installed. */
  command(): RunnerCommand | null;
  /** Starts the download of the managed Bun when it is not there. */
  prepare(): void;
}

export function agentRunnerSupport(options: {
  platform: NodeJS.Platform;
  server: boolean;
  /** A Docker server with a keeper uses the runner too, with no switch in Settings. */
  keeper?: boolean;
  script: string;
  providerRuntimes: Pick<ProviderRuntimeManager, "executablePath" | "getStatus" | "ensureToolRuntimes">;
}): AgentRunnerSupport {
  const { platform, server, script, providerRuntimes } = options;
  const available =
    !server && platform !== "win32" && existsSync(script) && providerRuntimes.executablePath("bun") !== null;
  return {
    server,
    available,
    command() {
      const bun = providerRuntimes.executablePath("bun");
      const ready = providerRuntimes.getStatus().toolRuntimes.bun.phase === "ready";
      return ready && bun && existsSync(script) ? { bun, script } : null;
    },
    prepare() {
      if (available || options.keeper) Effect.runFork(providerRuntimes.ensureToolRuntimes());
    },
  };
}
