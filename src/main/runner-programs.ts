// The home side of runner updates (`host-runners-v1`): which program each paired runner runs, compared with
// the runner program that this app ships, and the update that an admin asked for.
//
// The home offers only the `runner.js` of its own package, and only to a runner that an admin named. The
// offer waits in memory for the next poll of that runner. After a restart of the home there is no offer:
// the admin asks again.
//
// No Electron import: scripts load this file.
import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { HostRunner, HostRunners } from "@pokebots/contracts/team-protocol/host-runners-v1";
import {
  RUNNER_PROGRAM_FAILURES,
  RUNNER_PROGRAM_KINDS,
  RUNNER_PROGRAM_STEPS,
  type RunnerProgramOffer,
  type SessionRunnerProgram,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { runnerProgramRevision } from "./runner-program-file";
import type { RunnerDialOut, RunnerPairingStore } from "./session-runner-pairing";

const logger = createPokebotsLogger("runner-programs");

/** A runner that says nothing about its update for this long did not take it. A restart fits in it. */
const NO_ANSWER_MS = 3 * 60_000;
/** An offer that the runner did not confirm goes out again with a later poll. */
const OFFER_AGAIN_MS = 20_000;

interface PackagedProgram {
  readonly modifiedAt: number;
  readonly revision: string;
  readonly sha256: string;
  readonly bytes: number;
}

interface UpdateRequest {
  readonly offer: RunnerProgramOffer;
  /** When the runner last said something about this update, or when the admin asked. */
  at: number;
  sentAt: number | null;
  seen: boolean;
  failure: string | null;
}

export interface RunnerProgramsOptions {
  pairing: { store: Pick<RunnerPairingStore, "listPairedRunners">; dialOut: Pick<RunnerDialOut, "wake"> };
  isOnline: (runnerId: string) => boolean;
  /** The `runner.js` of this app. A build without one compares only. */
  programPath: string;
  /** The commit of this app, also a short one. Used when the package has no runner program. */
  ownRevision: string | undefined;
  now?: () => number;
}

const known = (words: readonly string[], value: string | undefined): string | null =>
  value !== undefined && words.includes(value) ? value : null;

export class RunnerPrograms {
  readonly #options: RunnerProgramsOptions;
  readonly #now: () => number;
  readonly #reports = new Map<string, SessionRunnerProgram>();
  readonly #requests = new Map<string, UpdateRequest>();
  #packaged: PackagedProgram | null = null;

  constructor(options: RunnerProgramsOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** A heartbeat arrived. `program` is absent from a runner of before the field. */
  report(runnerId: string, program: SessionRunnerProgram | undefined, available: boolean): void {
    if (program) this.#reports.set(runnerId, program);
    else this.#reports.delete(runnerId);
    const request = this.#requests.get(runnerId);
    if (!request) return;
    if (program && program.requestId === request.offer.id) {
      request.seen = true;
      request.at = this.#now();
      request.failure =
        program.failure === undefined ? null : (known(RUNNER_PROGRAM_FAILURES, program.failure) ?? "start");
      return;
    }
    if (!available) return;
    if (program?.revision === request.offer.revision) this.#requests.delete(runnerId);
    // It worked on the update and now knows nothing of it: the restart gave the previous program.
    else if (request.seen) request.failure ??= "start";
  }

  /** True when the next poll of this runner must not wait: it has an offer to carry. */
  hasOffer(runnerId: string): boolean {
    const request = this.#requests.get(runnerId);
    if (!request || request.seen || request.failure !== null) return false;
    return request.sentAt === null || this.#now() - request.sentAt >= OFFER_AGAIN_MS;
  }

  takeOffer(runnerId: string): RunnerProgramOffer | null {
    const request = this.#requests.get(runnerId);
    if (!request || !this.hasOffer(runnerId)) return null;
    request.sentAt = this.#now();
    return request.offer;
  }

  /** The bytes of the open offer of this runner. Null without one, or when the file is another one now. */
  async download(runnerId: string): Promise<Buffer | null> {
    const request = this.#requests.get(runnerId);
    if (!request || request.failure !== null) return null;
    const bytes = await readFile(this.#options.programPath).catch(() => null);
    return bytes && createHash("sha256").update(bytes).digest("hex") === request.offer.sha256 ? bytes : null;
  }

  async list(): Promise<HostRunners> {
    const packaged = await this.#readPackaged();
    const own = packaged?.revision ?? this.#options.ownRevision ?? null;
    const paired = this.#options.pairing.store.listPairedRunners();
    const ids = new Set(paired.map(({ runnerId }) => runnerId));
    for (const id of this.#reports.keys()) if (!ids.has(id)) this.#reports.delete(id);
    for (const id of this.#requests.keys()) if (!ids.has(id)) this.#requests.delete(id);
    return { runners: paired.map(({ runnerId, name }) => this.#runner(runnerId, name, packaged, own)) };
  }

  /** Offers this home's program. A runner that cannot take it now stays as it is, and the list says why. */
  async update(runnerId: string): Promise<HostRunners> {
    const before = await this.list();
    const packaged = this.#packaged;
    if (packaged && before.runners.find(({ id }) => id === runnerId)?.canUpdate) {
      this.#requests.set(runnerId, {
        offer: {
          id: randomUUID(),
          revision: packaged.revision,
          sha256: packaged.sha256,
          bytes: packaged.bytes,
        },
        at: this.#now(),
        sentAt: null,
        seen: false,
        failure: null,
      });
      logger.info("An admin asked for a runner update.", { runnerId, revision: packaged.revision });
      this.#options.pairing.dialOut.wake(runnerId);
    }
    return this.list();
  }

  #runner(id: string, name: string, packaged: PackagedProgram | null, own: string | null): HostRunner {
    const report = this.#reports.get(id);
    const online = this.#options.isOnline(id);
    const request = this.#requests.get(id);
    const step = known(RUNNER_PROGRAM_STEPS, report?.step);
    if (request && request.failure === null && this.#now() - request.at > NO_ANSWER_MS)
      request.failure = step === "restarting" ? "start" : "no-answer";
    const running = request && request.failure === null;
    // Without a request, this home restarted while the runner worked on the update.
    const shownStep = running
      ? (request.seen && step) || "requested"
      : request || !online || report?.failure !== undefined
        ? null
        : step;
    const version =
      !report?.revision || !own
        ? "unknown"
        : own.startsWith(report.revision) || report.revision.startsWith(own)
          ? "current"
          : "outdated";
    const reason =
      version === "current"
        ? null
        : !report
          ? "old-runner"
          : report.update !== "file"
            ? (known(RUNNER_PROGRAM_KINDS, report.update) ?? "source")
            : packaged
              ? null
              : "no-program";
    return {
      id,
      name: name.slice(0, 64),
      online,
      version,
      canUpdate: online && version !== "current" && reason === null && shownStep === null,
      step: shownStep,
      failure: request?.failure ?? null,
      // Nothing is known of a runner that this home did not hear since its start.
      reason: online ? reason : null,
    };
  }

  /** Read again only when the file changed, such as after a package update on disk. */
  async #readPackaged(): Promise<PackagedProgram | null> {
    try {
      const { mtimeMs, size } = await stat(this.#options.programPath);
      if (this.#packaged?.modifiedAt === mtimeMs && this.#packaged.bytes === size) return this.#packaged;
      const content = await readFile(this.#options.programPath);
      const revision = runnerProgramRevision(content);
      this.#packaged = revision
        ? {
            modifiedAt: mtimeMs,
            revision,
            sha256: createHash("sha256").update(content).digest("hex"),
            bytes: content.length,
          }
        : null;
    } catch (error) {
      if (this.#packaged) logger.warn("The runner program of this app cannot be read.", toLogValue(error));
      this.#packaged = null;
    }
    return this.#packaged;
  }
}
