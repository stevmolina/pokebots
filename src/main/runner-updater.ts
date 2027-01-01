// The runner side of a program update. The home that this runner is paired with offers its own runner
// program in a poll answer. This downloads it beside the running file, checks it, waits until no work
// runs, and hands it to the supervisor (`runner-supervisor.ts`), which tries it.
import { createHash } from "node:crypto";
import { open, rm, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import {
  isRunnerProgramOffer,
  type RunnerProgramFailure,
  type RunnerProgramOffer,
  type RunnerProgramStep,
  type SessionRunnerProgram,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { type RunnerProgram, runnerProgramRevision } from "./runner-program-file";

const logger = createPokebotsLogger("runner-updater");

const IDLE_CHECK_MS = 1_000;

export interface RunnerUpdaterOptions {
  program: RunnerProgram;
  /** True while a turn, a call or background work runs here. */
  busy: () => boolean;
  download: (bytes: number) => Promise<Buffer>;
  /** The report changed: tell the home. */
  changed: () => void;
  /** Ends the sessions and starts `file`. Null when nothing can start it. */
  replace: ((id: string, file: string) => Promise<void>) | null;
}

/** The new program, on disk before the restart. Its name has the offer, so two runners of one file differ. */
const candidatePath = (program: string, id: string): string => `${program}.${id}.next`;

export class RunnerUpdater {
  readonly #options: RunnerUpdaterOptions;
  #requestId: string | null;
  #step: RunnerProgramStep | null = null;
  #failure: RunnerProgramFailure | null;

  constructor(options: RunnerUpdaterOptions) {
    this.#options = options;
    this.#requestId = options.program.failed?.id ?? null;
    this.#failure = options.program.failed?.reason ?? null;
  }

  report(): SessionRunnerProgram {
    const { kind, revision } = this.#options.program;
    return {
      // Without a supervisor, nothing starts the new file.
      update: kind === "file" && !this.#options.replace ? "read-only" : kind,
      ...(revision ? { revision } : {}),
      ...(this.#requestId ? { requestId: this.#requestId } : {}),
      ...(this.#step ? { step: this.#step } : {}),
      ...(this.#failure ? { failure: this.#failure } : {}),
    };
  }

  /** What the poll carried. The same offer can come twice; one update runs at a time. */
  offer(value: unknown): void {
    const { program, replace } = this.#options;
    if (!isRunnerProgramOffer(value) || program.kind !== "file" || !replace) return;
    if (this.#step || value.id === this.#requestId) return;
    this.#requestId = value.id;
    void this.#run(value, replace);
  }

  #set(step: RunnerProgramStep | null, failure: RunnerProgramFailure | null = null): void {
    this.#step = step;
    this.#failure = failure;
    this.#options.changed();
  }

  async #run(offer: RunnerProgramOffer, replace: NonNullable<RunnerUpdaterOptions["replace"]>): Promise<void> {
    const file = candidatePath(this.#options.program.path, offer.id);
    let reason: RunnerProgramFailure = "download";
    try {
      this.#set("downloading");
      const content = await this.#options.download(offer.bytes);
      reason = "checksum";
      if (
        createHash("sha256").update(content).digest("hex") !== offer.sha256 ||
        runnerProgramRevision(content) !== offer.revision
      )
        throw new Error("The runner program does not match its offer.");
      reason = "write";
      const { mode } = await stat(this.#options.program.path);
      const handle = await open(file, "wx", mode & 0o777);
      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }
      this.#set("waiting");
      while (this.#options.busy()) await delay(IDLE_CHECK_MS);
      // No `changed` here: the goodbye of `replace` carries this step.
      this.#step = "restarting";
      reason = "start";
      logger.info("The runner restarts into a new program.", { revision: offer.revision });
      await replace(offer.id, file);
    } catch (error) {
      logger.warn("The runner update stopped.", { reason, error: toLogValue(error) });
      await rm(file, { force: true }).catch(() => undefined);
      this.#set(null, reason);
    }
  }
}
