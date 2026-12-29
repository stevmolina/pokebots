/**
 * The keeper of a Docker server: a second container that owns the network and PID namespaces that
 * the app container joins (`docker/vps-update/compose.keeper.yaml`). The app cannot start a process
 * that stays when its container is replaced, so the keeper starts `pokebots-runner` for it
 * (`scripts/hosting/openbot-keeper`). A request is one line into a FIFO on the data volume. A FIFO
 * with no reader refuses a writer at once, so a keeper that is gone is found with no time limit.
 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";

export interface RunnerStartRequest {
  /** The private folder of the runner. */
  readonly dir: string;
  readonly build: string;
  /** The managed Bun, which the build hash names. The keeper starts the copy under the hash. */
  readonly bun: string;
  readonly flags: readonly string[];
}

export interface RunnerKeeper {
  /** False when no keeper reads the requests. */
  answers(): Promise<boolean>;
  /** Asks for a runner. It does not wait for the start: `runner.json` shows that. */
  start(request: RunnerStartRequest): Promise<void>;
}

/** `dir` is the folder of the keeper, such as `~/.config/openbot-container/keeper`. */
export function openRunnerKeeper(dir: string): RunnerKeeper {
  const send = async (line: string) => {
    const pipe = await open(join(dir, "requests"), constants.O_WRONLY | constants.O_NONBLOCK);
    try {
      if (!(await pipe.stat()).isFIFO()) throw new Error("The request pipe of the keeper is not a pipe.");
      // One write below PIPE_BUF (4096 bytes) arrives as one line.
      await pipe.write(`${line}\n`);
    } finally {
      await pipe.close();
    }
  };
  return {
    answers: () =>
      send("").then(
        () => true,
        () => false,
      ),
    start: async ({ dir: runnerDir, build, bun, flags }) => {
      const parts = ["start", runnerDir, build, bun, ...flags];
      if (parts.some((part) => /[\t\n]/u.test(part))) throw new Error("The keeper cannot take this request.");
      await send(parts.join("\t"));
    },
  };
}
