import { readFileSync, renameSync } from "node:fs";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { createOpenBotLogger } from "@pokebots/logging";
import { Option, Schema } from "effect";
import { writeJsonFileDurablySync } from "../durable-json-file";
import type { CodingWork } from "./types";

const logger = createOpenBotLogger("coding-completion");

const VERSION = 1;
const FINISHED_LIMIT = 200;

const list = <Item extends Schema.Top>(item: Item) => Schema.mutable(Schema.Array(item));
const NullableText = Schema.NullOr(Schema.String);
const NullableTime = Schema.NullOr(Schema.Finite);

const BLOCKER_CODES = [
  "no-pull-request",
  "not-merged",
  "draft",
  "checks-failed",
  "conflict",
  "changes-requested",
  "closed",
  "wrong-base",
  "deployment",
  "report",
  "waiting-checks",
  "waiting-review",
  "github-unreadable",
] as const;

const StatusSchema = Schema.Struct({
  state: Schema.Literals(["open", "merged", "closed", "unknown"]),
  draft: Schema.Boolean,
  baseRef: NullableText,
  defaultBranch: NullableText,
  headRef: NullableText,
  headSha: NullableText,
  mergeSha: NullableText,
  mergedAt: NullableTime,
  autoMerge: Schema.Boolean,
  merge: Schema.Literals(["clean", "conflict", "blocked", "unknown"]),
  checks: Schema.Literals(["passed", "failed", "pending", "none", "unknown"]),
  review: Schema.Literals(["approved", "changes-requested", "required", "none", "unknown"]),
});

const WorkSchema = Schema.Struct({
  id: Schema.String,
  agentId: Schema.String,
  taskId: NullableText,
  requestId: Schema.String,
  messages: list(Schema.String),
  requestedAt: Schema.Finite,
  askedAt: Schema.Finite,
  origin: Schema.Literals(["request", "pull-request"]),
  explicit: Schema.Boolean,
  landsOnly: Schema.optionalKey(Schema.Literal(true)),
  held: Schema.optionalKey(Schema.Literal(true)),
  repositories: Schema.optionalKey(list(Schema.String)),
  criteria: Schema.Struct({
    finish: Schema.Literals(["merged", "pull-request"]),
    base: NullableText,
    deployment: Schema.Boolean,
    draft: Schema.optionalKey(Schema.Literal(true)),
  }),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
  state: Schema.Literals(["open", "needs-user", "paused", "reporting", "done", "canceled"]),
  pullRequests: list(
    Schema.Struct({
      owner: Schema.String,
      repo: Schema.String,
      number: Schema.Int,
      status: Schema.NullOr(StatusSchema),
      source: Schema.Literals(["person", "opened", "agent"]),
      confirmed: Schema.optionalKey(Schema.Literal(true)),
      addedAt: Schema.Finite,
      waitingSince: NullableTime,
    }),
  ),
  replaced: list(Schema.String),
  blockers: list(
    Schema.Struct({
      code: Schema.Literals(BLOCKER_CODES),
      pullRequest: Schema.optionalKey(Schema.String),
      detail: Schema.optionalKey(Schema.String),
    }),
  ),
  deploymentUrl: NullableText,
  deploymentConfirmedBy: Schema.NullOr(Schema.Literals(["github", "verified-completion", "person"])),
  progress: Schema.String,
  attempts: Schema.Int,
  wake: Schema.NullOr(
    Schema.Struct({
      key: Schema.String,
      reason: Schema.Literals(BLOCKER_CODES),
      at: Schema.Finite,
      settled: Schema.Boolean,
      merged: Schema.optionalKey(Schema.Int),
    }),
  ),
  wakes: Schema.Int,
  wakesAtMessage: Schema.Int,
  unreadableSince: NullableTime,
  questions: Schema.Int,
  question: Schema.NullOr(
    Schema.Struct({
      key: Schema.String,
      code: Schema.Literals([...BLOCKER_CODES, "agent"]),
      explanation: Schema.String,
      options: list(Schema.String),
      answers: list(Schema.Literals(["try-again", "leave-open", "cancel", "it-is-live", "mark-done"])),
    }),
  ),
  finishedAt: NullableTime,
});

const decodeWork = Schema.decodeUnknownOption(WorkSchema);

export function isFinished(work: CodingWork): boolean {
  return work.state === "done" || work.state === "canceled";
}

/**
 * An older version settled a report wake also when its turn completed, and then sent the next one. The host
 * still knows how that turn ended, so the engine asks for it once more instead of a new report.
 */
function askReportAgain(work: CodingWork): CodingWork {
  const { wake, state, question, criteria } = work;
  if (wake?.reason !== "report" || wake.merged !== undefined || criteria.deployment) return work;
  if (state !== "reporting" && question?.code !== "report") return work;
  return { ...work, wake: { ...wake, settled: false } };
}

/**
 * Owns the coding work file. It does not exist until the first coding request, and each change is on the
 * disk before the change is visible to a reader. A record that it returns is a snapshot: change a copy.
 */
export class CodingCompletionStore {
  readonly #file: string;
  readonly #now: () => number;
  #works: CodingWork[] = [];
  #enrollAfter: number;
  #written = false;
  #usable = true;

  constructor(file: string, now: () => number) {
    this.#file = file;
    this.#now = now;
    this.#enrollAfter = now();
    this.#load();
  }

  /** False while the file has records that this version cannot read. Then nothing is written over them. */
  get usable(): boolean {
    return this.#usable;
  }

  /** Evidence from before this time belongs to chats that the engine never watched, or that it forgot. */
  get enrollAfter(): number {
    return Math.min(this.#enrollAfter, this.#now());
  }

  works(): readonly CodingWork[] {
    return this.#works;
  }

  find(id: string): CodingWork | undefined {
    return this.#works.find((work) => work.id === id);
  }

  /** Keeps the start time from now on, so a restart does not hide a pull request that opened before it. */
  keepStart(): void {
    if (this.#usable && !this.#written) this.#write(this.#works, this.#enrollAfter);
  }

  add(work: CodingWork): void {
    this.#write([...this.#works, work], this.#enrollAfter);
  }

  /** Applies `change` to the newest state of the record. Writes only when it changed something. */
  update(id: string, change: (work: CodingWork) => void): CodingWork | undefined {
    const current = this.find(id);
    if (!current) return undefined;
    const next = structuredClone(current);
    change(next);
    if (JSON.stringify(next) === JSON.stringify(current)) return current;
    next.updatedAt = this.#now();
    this.#write(
      this.#works.map((work) => (work.id === id ? next : work)),
      this.#enrollAfter,
    );
    return next;
  }

  #write(works: readonly CodingWork[], enrollAfter: number): void {
    const finished = works.filter(isFinished).sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    const forgotten = new Set(finished.slice(0, Math.max(0, finished.length - FINISHED_LIMIT)));
    const kept = works.filter((work) => !forgotten.has(work));
    const after = Math.max(enrollAfter, ...[...forgotten].map((work) => work.finishedAt ?? 0));
    writeJsonFileDurablySync(this.#file, { version: VERSION, enrollAfter: after, works: kept });
    this.#works = kept;
    this.#enrollAfter = after;
    this.#written = true;
  }

  #load(): void {
    let text: string;
    try {
      text = readFileSync(this.#file, "utf8");
    } catch (cause) {
      const code = isDynamicRecord(cause) && typeof cause.code === "string" ? cause.code : "unknown";
      if (code !== "ENOENT") this.#leaveAlone("The coding work file cannot be read.", { code });
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      this.#setAside(0);
      return;
    }
    if (isDynamicRecord(value) && typeof value.version === "number" && value.version > VERSION) {
      this.#leaveAlone("The coding work file is from a newer version of the app.", { version: value.version });
      return;
    }
    if (!isDynamicRecord(value) || value.version !== VERSION || !Array.isArray(value.works)) {
      this.#setAside(0);
      return;
    }
    const works = value.works.flatMap((work) => Option.toArray(decodeWork(work))).map(askReportAgain);
    const enrollAfter = Schema.is(Schema.Finite)(value.enrollAfter) ? value.enrollAfter : this.#enrollAfter;
    if (works.length < value.works.length) {
      if (!this.#setAside(works.length)) return;
      this.#works = works;
      this.#enrollAfter = enrollAfter;
      try {
        this.#write(works, enrollAfter);
      } catch {
        logger.warn("The coding work file could not be written again.");
      }
      return;
    }
    this.#works = works;
    this.#enrollAfter = enrollAfter;
    this.#written = true;
  }

  #setAside(kept: number): boolean {
    try {
      renameSync(this.#file, `${this.#file}.corrupt-${this.#now()}`);
    } catch {
      this.#leaveAlone("The damaged coding work file could not be moved.", { kept });
      return false;
    }
    logger.warn("The coding work file is damaged. It was moved aside.", { kept });
    return true;
  }

  #leaveAlone(message: string, detail: Record<string, string | number>): void {
    this.#usable = false;
    logger.error(`${message} It stays as it is, and coding completion is off until the next start.`, detail);
  }
}
