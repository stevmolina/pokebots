import {
  DEFAULT_THREAD_AUTO_ARCHIVE,
  parseThreadAutoArchiveSetting,
  type ThreadAutoArchiveSetting,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Fiber } from "effect";
import {
  type PullRequestRef,
  type PullRequestState,
  type PullRequestStates,
  pullRequestKey,
} from "../backend/agent-tasks/thread-pull-requests";
import { GitHubApi, type GitHubApiOptions } from "./github-api";
import { PreferenceStore } from "./preference-file";

const logger = createPokebotsLogger("thread-auto-archive");

/** How often the host looks for side threads to archive. */
const THREAD_AUTO_ARCHIVE_INTERVAL_MS = 5 * 60_000;
/** The first sweep waits for the start of the agents. */
const FIRST_SWEEP_DELAY_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
// Give people time to continue a conversation that still links completed pull requests.
const PULL_REQUEST_IDLE_MS = DAY_MS;
/** The GitHub calls of one sweep, and those of them without a sign-in (GitHub permits 60 an hour without). */
const SIGNED_IN_BUDGET = 30;
const ANONYMOUS_BUDGET = 4;
/** An open pull request is read again after this time; one that could not be read, after the longer one. */
const OPEN_RECHECK_MS = 10 * 60_000;
const UNKNOWN_RECHECK_MS = 60 * 60_000;
const CACHE_LIMIT = 5_000;

/** A development override in milliseconds from the environment, or null when it is not set or not valid. */
export function developmentDurationMs(value: string | undefined): number | null {
  const parsed = Number(value);
  return value && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export type ThreadAutoArchiveControl = ReturnType<typeof createThreadAutoArchiveControl>;

/**
 * When the host archives the side threads of its agents by itself (`thread-auto-archive-v1`). A file
 * that is missing or invalid reads as the default: archive after 1 idle day, and when the linked pull
 * requests are merged or closed. The sweep reads it each time, so a change applies at the next sweep.
 */
export function createThreadAutoArchiveControl(path: string) {
  const store = new PreferenceStore({
    path,
    defaultValue: DEFAULT_THREAD_AUTO_ARCHIVE,
    decode: (parsed) => {
      if (!isDynamicRecord(parsed) || parsed.version !== 1) return null;
      try {
        return parseThreadAutoArchiveSetting(parsed);
      } catch {
        return null;
      }
    },
  });
  return {
    load: () => store.load(),
    get: () => store.get(),
    set: (setting: ThreadAutoArchiveSetting) => store.set(setting),
  };
}

interface CachedState extends PullRequestDetails {
  checkedAt: number;
}

/** What GitHub says about a pull request, with the time it merged. */
export interface PullRequestDetails {
  mergeSha?: string | undefined;
  state: PullRequestState;
  mergedAt: number | null;
  closedAt?: number | null;
}

export type GitHubPullRequestStatesOptions = Pick<GitHubApiOptions, "connectionToken" | "fetch" | "ghPath" | "now">;

/**
 * Reads the state of GitHub pull requests for the automatic archive. It uses the host's GitHub
 * connection when it has one, else the `gh` command when it is installed and signed in, else GitHub's
 * public API, which reads only public repositories. A merged or closed pull request stays known; an
 * open one is read again after 10 minutes. Each sweep has a small budget of GitHub calls; past it, or
 * when GitHub refuses, the state is `unknown` and the thread stays open.
 */
export class GitHubPullRequestStates {
  readonly #options: GitHubPullRequestStatesOptions;
  readonly #api: GitHubApi;
  readonly #cache = new Map<string, CachedState>();

  constructor(options: GitHubPullRequestStatesOptions) {
    this.#options = options;
    this.#api = new GitHubApi({
      ...options,
      onError: (error) => logger.debug("Could not read a pull request from GitHub.", { error }),
    });
  }

  /** Starts the budget of one sweep. */
  beginSweep(): void {
    this.#api.beginSweep(SIGNED_IN_BUDGET, ANONYMOUS_BUDGET);
  }

  readonly state: PullRequestStates = (ref) => this.details(ref).pipe(Effect.map((details) => details.state));

  /** The state and the merge time of a pull request, from the cache or GitHub, within the sweep budget. */
  readonly details = Effect.fn("GitHubPullRequestStates.details")(function* (
    this: GitHubPullRequestStates,
    ref: PullRequestRef,
  ) {
    const key = pullRequestKey(ref);
    const now = this.#now();
    const cached = this.#cache.get(key);
    if (cached && fresh(cached, now))
      return {
        mergeSha: cached.mergeSha,
        state: cached.state,
        mergedAt: cached.mergedAt,
        closedAt: cached.closedAt ?? null,
      };
    if (this.#api.signedInBudget <= 0)
      return { state: cached?.state === "open" ? ("open" as const) : ("unknown" as const), mergedAt: null };
    this.#api.signedInBudget -= 1;
    const details = yield* this.#read(ref);
    this.#cache.delete(key);
    this.#cache.set(key, { ...details, checkedAt: now });
    if (this.#cache.size > CACHE_LIMIT) {
      const oldest = this.#cache.keys().next().value;
      if (oldest !== undefined) this.#cache.delete(oldest);
    }
    return details;
  }).bind(this);

  readonly #read = Effect.fn("GitHubPullRequestStates.read")(function* (
    this: GitHubPullRequestStates,
    ref: PullRequestRef,
  ) {
    const path = `repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/pulls/${ref.number}`;
    const answer = yield* this.#api.get(path, {
      jq: "{state: .state, merged: .merged, merged_at: .merged_at, closed_at: .closed_at, merge_commit_sha: .merge_commit_sha}",
    });
    return answer.ok ? pullRequestDetails(answer.body) : UNKNOWN;
  });

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }
}

function fresh(cached: CachedState, now: number): boolean {
  if (cached.state === "merged") return true;
  if (cached.state === "closed") return now - cached.checkedAt < OPEN_RECHECK_MS;
  return now - cached.checkedAt < (cached.state === "open" ? OPEN_RECHECK_MS : UNKNOWN_RECHECK_MS);
}

const UNKNOWN: PullRequestDetails = { state: "unknown", mergedAt: null };

function pullRequestDetails(value: unknown): PullRequestDetails {
  const state = pullRequestState(value);
  const mergedAt =
    state === "merged" && isDynamicRecord(value) && typeof value.merged_at === "string"
      ? Date.parse(value.merged_at) || null
      : null;
  const closedAt =
    state === "closed" && isDynamicRecord(value) && typeof value.closed_at === "string"
      ? Date.parse(value.closed_at) || null
      : null;
  return {
    state,
    mergedAt,
    closedAt,
    mergeSha:
      state === "merged" && isDynamicRecord(value) && typeof value.merge_commit_sha === "string"
        ? value.merge_commit_sha
        : undefined,
  };
}

function pullRequestState(value: unknown): PullRequestState {
  if (!isDynamicRecord(value)) return "unknown";
  if (value.merged === true || (typeof value.merged_at === "string" && value.merged_at.length > 0)) return "merged";
  if (value.state === "closed") return "closed";
  if (value.state === "open") return "open";
  return "unknown";
}

export interface ThreadAutoArchiveSchedulerOptions {
  preference: () => ThreadAutoArchiveSetting;
  sweep: (policy: {
    idleBefore: string | null;
    pullRequestIdleBefore: string;
    pullRequests: PullRequestStates | null;
  }) => Effect.Effect<{ idle: number; pullRequests: number }>;
  pullRequests: GitHubPullRequestStates;
  intervalMs?: number;
  /** A development override of the idle time, so a check does not wait for days. */
  idleMs?: number;
  now?: () => number;
}

/**
 * Runs the automatic archive of side threads every 5 minutes, on the host that owns the threads. It
 * reads the setting at each sweep, so a change applies at the next one. One sweep runs at a time;
 * `close` stops the timer and interrupts a running sweep.
 */
export class ThreadAutoArchiveScheduler {
  readonly #options: ThreadAutoArchiveSchedulerOptions;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #running: Fiber.Fiber<unknown> | null = null;
  #closed = false;

  constructor(options: ThreadAutoArchiveSchedulerOptions) {
    this.#options = options;
  }

  start(): void {
    if (this.#closed || this.#timer) return;
    const interval = this.#options.intervalMs ?? THREAD_AUTO_ARCHIVE_INTERVAL_MS;
    this.#schedule(Math.min(FIRST_SWEEP_DELAY_MS, interval), interval);
  }

  #schedule(delay: number, interval: number): void {
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (this.#closed) return;
      if (!this.#running) {
        const fiber = Effect.runFork(this.sweepNow());
        this.#running = fiber;
        fiber.addObserver(() => {
          if (this.#running === fiber) this.#running = null;
        });
      }
      this.#schedule(interval, interval);
    }, delay);
    this.#timer.unref?.();
  }

  /** One sweep with the current setting. */
  readonly sweepNow = Effect.fn("ThreadAutoArchive.sweep")(function* (this: ThreadAutoArchiveScheduler) {
    const setting = this.#options.preference();
    const now = this.#options.now?.() ?? Date.now();
    const idleMs = setting.idleDays === 0 ? null : (this.#options.idleMs ?? setting.idleDays * DAY_MS);
    this.#options.pullRequests.beginSweep();
    const result = yield* this.#options.sweep({
      idleBefore: idleMs === null ? null : new Date(now - idleMs).toISOString(),
      pullRequestIdleBefore: new Date(now - PULL_REQUEST_IDLE_MS).toISOString(),
      pullRequests: setting.mergedPullRequests ? this.#options.pullRequests.state : null,
    });
    if (result.idle + result.pullRequests > 0) logger.info("Archived side threads by themselves.", result);
    return result;
  }).bind(this);

  readonly close = Effect.fn("ThreadAutoArchive.close")(function* (this: ThreadAutoArchiveScheduler) {
    this.#closed = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const running = this.#running;
    this.#running = null;
    if (running) yield* Fiber.interrupt(running);
  }).bind(this);
}
