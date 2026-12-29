/**
 * The opt-in "keeper" of a Docker server (docs/docker.md#agents-that-run-through-an-update). The
 * keeper Compose file sets `POKEBOTS_KEEPER=1`. Before the host script stops the app container for an
 * update, it writes a marker, so this stop is the one into an update and not the end of the server. A
 * `docker stop` or `docker compose down` by a person has no marker and ends the agents.
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { openRunnerKeeper, type RunnerKeeper } from "../backend/runner-client/runner-keeper";

/** Root on the host writes it (`openbot-vps-update`), and removes it after the stop. */
export const KEEP_AGENTS_MARKER = "/var/lib/openbot-update/status/keep-agents";
/** A marker of a killed script stays. It must not turn a later stop into an update. */
const MARKER_LIMIT_MS = 10 * 60_000;

/** Null on each server without a keeper. */
export function serverKeeper(environment: NodeJS.ProcessEnv = process.env): RunnerKeeper | null {
  if (environment.POKEBOTS_KEEPER !== "1" || process.platform !== "linux") return null;
  return openRunnerKeeper(join(homedir(), ".config", "openbot-container", "keeper"));
}

/** True when the stop signal that arrives now is the one of an update that keeps the agents. */
export function updateKeepsAgents(
  environment: NodeJS.ProcessEnv = process.env,
  marker: string = KEEP_AGENTS_MARKER,
): boolean {
  if (environment.POKEBOTS_KEEPER !== "1") return false;
  try {
    return Date.now() - statSync(marker).mtimeMs < MARKER_LIMIT_MS;
  } catch {
    return false;
  }
}
