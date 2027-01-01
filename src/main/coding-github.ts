import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect } from "effect";
import { type PullRequestRef, pullRequestKey } from "../backend/agent-tasks/thread-pull-requests";
import type { CodingGitHub, CodingPullRequestStatus } from "../backend/coding-completion/types";
import { GitHubApi, type GitHubApiAnswer, type GitHubApiOptions } from "./github-api";

const logger = createPokebotsLogger("coding-github");

const SIGNED_IN_BUDGET = 60;
const ANONYMOUS_BUDGET = 8;
const OPEN_RECHECK_MS = 45_000;
/** For closed and unknown states, and for a deployment that is not proven. */
const RECHECK_MS = 60_000;
const CACHE_LIMIT = 5_000;
const PAGE_LIMIT = 3;
const PAGE_SIZE = 100;
const GH_OUTPUT_LIMIT = 16 * 1024 * 1024;
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);
const PASSED_CONCLUSIONS = new Set(["success", "skipped", "neutral"]);
/** A workflow with one of these words puts a version somewhere. A green lint run proves no deployment. */
const DEPLOY_RUN = /deploy|releas|publish|rollout|roll[ _-]out|ship|install|deliver|production|\bprod\b|promot/i;
/** "Deploy preview" and "Test deploy script" put no version anywhere. */
const NO_DEPLOY_RUN =
  /(?<![a-z])(?:notes?|dry[ _-]?run|previews?|(?:checks?|lint|tests?)[ _-]deploy\w*|deploy\w*[ _-](?:checks?|lint|tests?))(?![a-z])/i;
/** "Release lint" is a check, but "Build, lint and deploy" also deploys. */
const CHECK_RUN = /(?<![a-z])(?:checks?|lint(?:er|ing)?|tests?|testing)(?![a-z])/i;
const SHA = /^[0-9a-f]{40}$/i;

export type CodingGitHubReaderOptions = Pick<
  GitHubApiOptions,
  "connectionToken" | "fetch" | "ghPath" | "now" | "timeoutMs"
>;

type Checks = CodingPullRequestStatus["checks"];
type Review = CodingPullRequestStatus["review"];
type Deployed = "yes" | "no" | "unknown";

/** A deployment can have many statuses. The newest ones say whether it was live. */
const STATUS_SIZE = 30;

interface CachedStatus {
  status: CodingPullRequestStatus;
  /** The last status that GitHub gave, for when the budget is spent. */
  known: CodingPullRequestStatus | null;
  checkedAt: number;
}

/** A value from a read, and whether the budget stopped one of its calls. */
interface Read<Value> {
  value: Value;
  limited: boolean;
}

const UNKNOWN: CodingPullRequestStatus = {
  state: "unknown",
  draft: false,
  baseRef: null,
  defaultBranch: null,
  headRef: null,
  headSha: null,
  mergeSha: null,
  mergedAt: null,
  autoMerge: false,
  merge: "unknown",
  checks: "unknown",
  review: "unknown",
};

/** The GitHub reads of the coding completion reconciler. It only sends GET requests. */
export class CodingGitHubReader implements CodingGitHub {
  readonly #api: GitHubApi;
  readonly #now: () => number;
  readonly #cache = new Map<string, CachedStatus>();
  readonly #deployments = new Map<string, { result: Deployed; checkedAt: number }>();

  constructor(options: CodingGitHubReaderOptions) {
    this.#now = options.now ?? Date.now;
    this.#api = new GitHubApi({
      ...options,
      keepAccessOnRefusal: true,
      onError: (error) => logger.debug("Could not read from GitHub.", { error }),
    });
  }

  beginSweep(): void {
    this.#api.beginSweep(SIGNED_IN_BUDGET, ANONYMOUS_BUDGET);
  }

  readonly pullRequest = Effect.fn("CodingGitHubReader.pullRequest")(function* (
    this: CodingGitHubReader,
    ref: PullRequestRef,
  ) {
    const key = pullRequestKey(ref);
    const now = this.#now();
    const cached = this.#cache.get(key);
    if (cached && fresh(cached, now)) return cached.status;
    const repository = repositoryPath(ref);
    if (!repository) return UNKNOWN;
    const answer = yield* this.#get(`${repository}/pulls/${ref.number}`);
    if (!answer.ok && answer.limited) return { ...(cached?.known ?? UNKNOWN), limited: true as const };
    let status = answer.ok ? pullRequestStatus(answer.body) : UNKNOWN;
    if (status.state === "open") {
      const checks = yield* this.#checks(repository, status.headSha);
      // `unstable` says that the failed check is not a required one.
      const unstable = answer.ok && isDynamicRecord(answer.body) && answer.body.mergeable_state === "unstable";
      const combined = unstable && checks.value === "failed" ? "passed" : checks.value;
      const review = yield* this.#review(repository, ref.number);
      status = {
        ...status,
        checks: combined,
        review:
          review.value === "none" && status.merge === "blocked" && combined === "passed" ? "required" : review.value,
      };
      if (checks.limited || review.limited) {
        const known = cached?.known;
        return { ...(known?.headSha === status.headSha ? known : UNKNOWN), limited: true as const };
      }
    }
    remember(this.#cache, key, {
      status,
      known: status.state === "unknown" ? (cached?.known ?? null) : status,
      checkedAt: now,
    });
    return status;
  }).bind(this);

  readonly deployed = Effect.fn("CodingGitHubReader.deployed")(function* (
    this: CodingGitHubReader,
    ref: PullRequestRef,
    sha: string,
    evidenceUrl: string | null,
  ) {
    const repository = repositoryPath(ref);
    if (!repository || !SHA.test(sha)) return "unknown" as const;
    const commit = sha.toLowerCase();
    const runId = evidenceUrl === null ? null : actionsRunId(ref, evidenceUrl);
    const proven = `${repository.toLowerCase()}@${commit}`;
    const key = `${proven}/${runId ?? ""}`;
    const now = this.#now();
    if (this.#deployments.get(proven)?.result === "yes") return "yes" as const;
    const cached = this.#deployments.get(key);
    if (cached && now - cached.checkedAt < RECHECK_MS) return cached.result;

    let unreadable = false;
    let limited = false;
    let result: Deployed | null = null;
    if (runId !== null) {
      const run = yield* this.#get(`${repository}/actions/runs/${runId}`);
      if (run.ok) {
        if (runProves(run.body, commit)) result = "yes";
      } else if (run.status !== 404) {
        unreadable = true;
        limited = run.limited;
      }
    }
    if (result === null) {
      const read = yield* this.#deploymentState(repository, commit);
      limited ||= read.limited;
      result = read.value === "no" && unreadable ? "unknown" : read.value;
    }
    if (result !== "yes" && limited) return "limited" as const;
    remember(this.#deployments, result === "yes" ? proven : key, { result, checkedAt: now });
    return result;
  }).bind(this);

  /** One GET within the budget of the sweep. */
  #get(path: string): Effect.Effect<GitHubApiAnswer> {
    return Effect.suspend(() => {
      if (this.#api.signedInBudget <= 0)
        return Effect.succeed<GitHubApiAnswer>({ ok: false, status: null, limited: true });
      this.#api.signedInBudget -= 1;
      return this.#api.get(path, { maxBuffer: GH_OUTPUT_LIMIT });
    });
  }

  /** The check runs and the commit statuses of the head commit, as one result. */
  #checks(repository: string, sha: string | null): Effect.Effect<Read<Checks>> {
    return Effect.gen({ self: this }, function* () {
      if (!sha || !SHA.test(sha)) return { value: "unknown" as const, limited: false };
      let limited = false;
      let unreadable = false;
      const results: Checks[] = [];
      let seen = 0;
      for (let page = 1; ; page += 1) {
        const answer = yield* this.#get(
          `${repository}/commits/${sha}/check-runs?per_page=${PAGE_SIZE}&filter=latest&page=${page}`,
        );
        const runs = answer.ok && isDynamicRecord(answer.body) ? answer.body.check_runs : null;
        if (!Array.isArray(runs)) {
          limited ||= !answer.ok && answer.limited;
          unreadable = true;
          break;
        }
        results.push(...runs.map(checkRunResult));
        seen += runs.length;
        const total = answer.ok && isDynamicRecord(answer.body) ? Number(answer.body.total_count) : 0;
        if (runs.length === 0 || !(total > seen)) break;
        if (page === PAGE_LIMIT) {
          unreadable = true;
          break;
        }
      }
      const answer = yield* this.#get(`${repository}/commits/${sha}/status?per_page=${PAGE_SIZE}`);
      const combined = answer.ok && isDynamicRecord(answer.body) ? answer.body : null;
      if (!combined || !Array.isArray(combined.statuses)) {
        limited ||= !answer.ok && answer.limited;
        unreadable = true;
      } else if (combined.statuses.length > 0) {
        // `state` is the combination of all statuses, also of those on other pages.
        results.push(combined.state === "success" ? "passed" : combined.state === "pending" ? "pending" : "failed");
      }
      const value: Checks = results.includes("failed")
        ? "failed"
        : results.includes("pending")
          ? "pending"
          : unreadable
            ? "unknown"
            : results.length === 0
              ? "none"
              : "passed";
      return { value, limited };
    });
  }

  /** The latest review of each author that is more than a comment. */
  #review(repository: string, number: number): Effect.Effect<Read<Review>> {
    return Effect.gen({ self: this }, function* () {
      const latest = new Map<string, string>();
      for (let page = 1; page <= PAGE_LIMIT; page += 1) {
        const answer = yield* this.#get(`${repository}/pulls/${number}/reviews?per_page=${PAGE_SIZE}&page=${page}`);
        if (!answer.ok || !Array.isArray(answer.body))
          return { value: "unknown" as const, limited: !answer.ok && answer.limited };
        const reviews: unknown[] = answer.body;
        for (const review of reviews) {
          if (!isDynamicRecord(review) || !isDynamicRecord(review.user)) continue;
          const { login } = review.user;
          const { state } = review;
          if (typeof login !== "string" || typeof state !== "string") continue;
          // GitHub lists reviews from the oldest to the newest.
          if (state !== "COMMENTED" && state !== "PENDING") latest.set(login, state);
        }
        if (answer.body.length < PAGE_SIZE) break;
      }
      const states = new Set(latest.values());
      const value: Review = states.has("CHANGES_REQUESTED")
        ? "changes-requested"
        : states.has("APPROVED")
          ? "approved"
          : "none";
      return { value, limited: false };
    });
  }

  /** Whether the newest deployment of `sha` in one of its lasting environments succeeded. */
  #deploymentState(repository: string, sha: string): Effect.Effect<Read<Deployed>> {
    return Effect.gen({ self: this }, function* () {
      const answer = yield* this.#get(`${repository}/deployments?sha=${sha}&per_page=20`);
      if (!answer.ok || !Array.isArray(answer.body))
        return { value: "unknown" as const, limited: !answer.ok && answer.limited };
      const newest = new Map<string, number>();
      const deployments: unknown[] = answer.body;
      for (const deployment of deployments) {
        if (!isDynamicRecord(deployment)) continue;
        const { id, environment, transient_environment: transient } = deployment;
        if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof environment !== "string") continue;
        if (transient === true || environment.toLowerCase().includes("preview")) continue;
        // GitHub lists deployments from the newest to the oldest.
        if (!newest.has(environment)) newest.set(environment, id);
      }
      let unreadable = false;
      let limited = false;
      for (const id of newest.values()) {
        const statuses = yield* this.#get(`${repository}/deployments/${id}/statuses?per_page=${STATUS_SIZE}`);
        if (!statuses.ok || !Array.isArray(statuses.body)) {
          unreadable = true;
          limited ||= !statuses.ok && statuses.limited;
          continue;
        }
        // A newer deployment makes this one `inactive`. It was live when it had a success before that.
        const states = statuses.body.map((status: unknown) => (isDynamicRecord(status) ? status.state : null));
        const live = states[0] === "success" || (states[0] === "inactive" && states.includes("success"));
        if (live) return { value: "yes" as const, limited: false };
      }
      return { value: unreadable ? ("unknown" as const) : ("no" as const), limited };
    });
  }
}

function fresh(cached: CachedStatus, now: number): boolean {
  const { state } = cached.status;
  if (state === "merged") return true;
  return now - cached.checkedAt < (state === "open" ? OPEN_RECHECK_MS : RECHECK_MS);
}

function remember<Value>(cache: Map<string, Value>, key: string, value: Value): void {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size <= CACHE_LIMIT) return;
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) cache.delete(oldest);
}

/** `repos/{owner}/{repo}`, or null for a name that would change the path. */
function repositoryPath({ owner, repo }: PullRequestRef): string | null {
  if ([owner, repo].some((part) => part === "" || part === "." || part === "..")) return null;
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function pullRequestStatus(value: unknown): CodingPullRequestStatus {
  if (!isDynamicRecord(value)) return UNKNOWN;
  const merged = value.merged === true || typeof value.merged_at === "string";
  const state = merged ? "merged" : value.state === "open" || value.state === "closed" ? value.state : "unknown";
  if (state === "unknown") return UNKNOWN;
  const base = isDynamicRecord(value.base) ? value.base : {};
  const head = isDynamicRecord(value.head) ? value.head : {};
  const repo = isDynamicRecord(base.repo) ? base.repo : {};
  return {
    state,
    draft: value.draft === true,
    baseRef: text(base.ref),
    defaultBranch: text(repo.default_branch),
    headRef: text(head.ref),
    headSha: text(head.sha),
    // Before the merge, `merge_commit_sha` is a test commit of GitHub.
    mergeSha: merged ? text(value.merge_commit_sha) : null,
    mergedAt: merged && typeof value.merged_at === "string" ? Date.parse(value.merged_at) || null : null,
    autoMerge: value.auto_merge != null,
    merge: mergeState(value.mergeable_state),
    checks: "unknown",
    review: "unknown",
  };
}

function mergeState(value: unknown): CodingPullRequestStatus["merge"] {
  if (value === "dirty") return "conflict";
  if (value === "blocked") return "blocked";
  if (value === "clean" || value === "unstable" || value === "has_hooks" || value === "behind") return "clean";
  return "unknown";
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function checkRunResult(run: unknown): Checks {
  if (!isDynamicRecord(run) || run.status !== "completed" || typeof run.conclusion !== "string") return "pending";
  if (FAILED_CONCLUSIONS.has(run.conclusion)) return "failed";
  return PASSED_CONCLUSIONS.has(run.conclusion) ? "passed" : "pending";
}

/** The run ID of an Actions run URL of the repository of `ref`, or null. */
function actionsRunId(ref: PullRequestRef, evidenceUrl: string): string | null {
  const url = URL.parse(evidenceUrl);
  if (url?.protocol !== "https:" || url.host !== "github.com") return null;
  const [, owner, repo, actions, runs, id] = url.pathname.split("/");
  if (owner?.toLowerCase() !== ref.owner.toLowerCase() || repo?.toLowerCase() !== ref.repo.toLowerCase()) return null;
  if (actions !== "actions" || runs !== "runs" || !id || !/^\d{1,18}$/.test(id)) return null;
  return id;
}

function runProves(run: unknown, sha: string): boolean {
  if (!isDynamicRecord(run)) return false;
  const names = [run.name, run.path].filter((name) => typeof name === "string");
  return (
    run.status === "completed" &&
    run.conclusion === "success" &&
    typeof run.head_sha === "string" &&
    run.head_sha.toLowerCase() === sha &&
    names.some((name) => DEPLOY_RUN.test(name)) &&
    !names.some((name) => NO_DEPLOY_RUN.test(name)) &&
    (names.some((name) => /deploy/i.test(name)) || !names.some((name) => CHECK_RUN.test(name)))
  );
}
