import { pullRequestKey } from "../agent-tasks/thread-pull-requests";
import type { CodingBlocker, CodingPullRequestStatus, CodingWork, TrackedPullRequest } from "./types";

/** `verification` when the verified completion policy of the server decides, and it did not pass yet. */
export type DeploymentFact = "yes" | "no" | "unknown" | "verification";

export function pullRequestName(ref: { owner: string; repo: string; number: number }): string {
  return `${ref.owner}/${ref.repo}#${ref.number}`;
}

export function pullRequestUrl(ref: { owner: string; repo: string; number: number }): string {
  return `https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`;
}

function sameBranch(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && a.toLowerCase() === b.toLowerCase();
}

/** The branch that must hold this pull request. Null while its repository could not be read. */
export function targetBranch(work: CodingWork, status: CodingPullRequestStatus | null): string | null {
  const { base } = work.criteria;
  const defaultBranch = status?.defaultBranch ?? null;
  if (base === null) return defaultBranch;
  // People say "main" for the default branch of an older repository, and the reverse.
  const names = [base.toLowerCase(), defaultBranch?.toLowerCase()];
  return names.includes("main") && names.includes("master") ? defaultBranch : base;
}

/** The tracked pull requests that carry the branch into which `pull` goes. */
function carriers(work: CodingWork, pull: TrackedPullRequest): TrackedPullRequest[] {
  const base = pull.status?.baseRef ?? null;
  return work.pullRequests.filter(
    (other) =>
      other !== pull &&
      other.owner.toLowerCase() === pull.owner.toLowerCase() &&
      other.repo.toLowerCase() === pull.repo.toLowerCase() &&
      sameBranch(other.status?.headRef ?? null, base),
  );
}

/**
 * Whether the commits of a merged pull request reach the target. A stacked one does it through the pull
 * request of its base branch, but not when that one was merged first: then the commits stay behind.
 */
function reachesTarget(work: CodingWork, pull: TrackedPullRequest, seen: readonly TrackedPullRequest[] = []): boolean {
  const status = pull.status;
  if (!status || seen.includes(pull)) return false;
  if (sameBranch(status.baseRef, targetBranch(work, status))) return true;
  return carriers(work, pull).some((carrier) => {
    if (carrier.status?.state === "open") return true;
    if (carrier.status?.state !== "merged") return false;
    if ((carrier.status.mergedAt ?? 0) < (status.mergedAt ?? 0)) return false;
    return reachesTarget(work, carrier, [...seen, pull]);
  });
}

function pullRequestBlockers(work: CodingWork, pull: TrackedPullRequest): CodingBlocker[] {
  const pullRequest = pullRequestName(pull);
  const status = pull.status;
  if (!status || status.state === "unknown") return [{ code: "github-unreadable", pullRequest }];
  if (status.state === "closed") return [{ code: "closed", pullRequest }];
  const { finish, base, draft } = work.criteria;
  const anyBranch = finish === "pull-request" && base === null;
  const target = targetBranch(work, status);
  if (!anyBranch && target === null) return [{ code: "github-unreadable", pullRequest }];
  const wrongBase: CodingBlocker = {
    code: "wrong-base",
    pullRequest,
    detail: `${status.baseRef} instead of ${target}`,
  };

  if (status.state === "merged") return anyBranch || reachesTarget(work, pull) ? [] : [wrongBase];

  const blockers: CodingBlocker[] = [];
  if (status.draft && !(finish === "pull-request" && draft)) blockers.push({ code: "draft", pullRequest });
  if (!anyBranch && !sameBranch(status.baseRef, target) && carriers(work, pull).length === 0) blockers.push(wrongBase);
  if (finish === "pull-request" && draft) return blockers;

  if (status.merge === "conflict") blockers.push({ code: "conflict", pullRequest });
  if (status.checks === "failed") blockers.push({ code: "checks-failed", pullRequest });
  if (status.review === "changes-requested") blockers.push({ code: "changes-requested", pullRequest });
  if (blockers.length > 0) return blockers;
  if (status.checks === "pending") blockers.push({ code: "waiting-checks", pullRequest });
  if (finish === "pull-request") {
    if (status.checks === "unknown" || status.merge === "unknown")
      blockers.push({ code: "github-unreadable", pullRequest });
    return blockers;
  }
  if (status.review === "required" && status.merge !== "clean") blockers.push({ code: "waiting-review", pullRequest });
  if (blockers.length > 0) return blockers;
  // GitHub merges it by itself as soon as its rules allow it.
  if (status.autoMerge) return [{ code: "waiting-checks", pullRequest, detail: "auto-merge" }];
  return [{ code: "not-merged", pullRequest, ...(status.merge === "blocked" ? { detail: "blocked" } : {}) }];
}

/**
 * Whether this pull request can be the answer to the newest request, not a merge from before it. A request
 * for new code is not answered by an old merge, also when the person named it, until the owner says that it checked it.
 */
function answersRequest(work: CodingWork, pull: TrackedPullRequest): boolean {
  return (
    pull.status?.state !== "merged" ||
    (pull.confirmed === true && pull.addedAt >= work.requestedAt) ||
    (pull.addedAt >= work.requestedAt && (pull.source !== "person" || work.landsOnly === true)) ||
    (pull.status.mergedAt ?? 0) >= work.requestedAt
  );
}

/** What GitHub still has to show for the code itself, without the deployment. */
export function codeBlockers(work: CodingWork): CodingBlocker[] {
  if (!work.pullRequests.some((pull) => answersRequest(work, pull))) return [{ code: "no-pull-request" }];
  return work.pullRequests.flatMap((pull) => pullRequestBlockers(work, pull));
}

/** Everything that keeps the work open. `deployment` is undefined when it was not read. */
export function codingBlockers(work: CodingWork, deployment: DeploymentFact | undefined): CodingBlocker[] {
  const blockers = codeBlockers(work);
  if (blockers.length > 0) return blockers;
  if (deployment === "verification") return [{ code: "deployment", detail: "verification" }];
  if (!work.criteria.deployment || work.deploymentConfirmedBy) return [];
  return deployment === "unknown" ? [{ code: "github-unreadable", detail: "deployment" }] : [{ code: "deployment" }];
}

/** The newest commit of the work in each repository. An earlier one is part of it. */
export function deploymentCommits(work: CodingWork): { pull: TrackedPullRequest; sha: string }[] {
  const commits = new Map<string, { pull: TrackedPullRequest; sha: string; at: number }>();
  for (const pull of work.pullRequests) {
    const { status } = pull;
    const merged = status?.state === "merged";
    // The commit of a stacked merge is in another branch, so a deployment of the target never names it.
    if (merged && work.criteria.finish === "merged" && !sameBranch(status.baseRef, targetBranch(work, status)))
      continue;
    const sha = merged ? status.mergeSha : (status?.headSha ?? null);
    if (!sha) continue;
    const at = status?.mergedAt ?? 0;
    const repository = `${pull.owner}/${pull.repo}`.toLowerCase();
    if (at >= (commits.get(repository)?.at ?? 0)) commits.set(repository, { pull, sha, at });
  }
  return [...commits.values()].map(({ pull, sha }) => ({ pull, sha }));
}

/** The facts that count as progress. A wake that changes none of them was an attempt without a result. */
export function progressOf(work: CodingWork): string {
  return JSON.stringify([
    work.criteria.finish,
    work.criteria.base,
    work.criteria.deployment,
    work.deploymentUrl,
    work.deploymentConfirmedBy,
    ...work.pullRequests
      .map(({ status, ...ref }) => [
        pullRequestKey(ref),
        status?.state ?? null,
        status?.draft ?? null,
        status?.baseRef ?? null,
        status?.headSha ?? null,
        status?.checks ?? null,
        status?.review ?? null,
        status?.merge === "conflict",
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
}

/**
 * Keeps a fact that GitHub gave before when it cannot give it now, so an outage is no progress and no
 * lost merge.
 */
export function joinStatus(
  before: CodingPullRequestStatus | null,
  read: CodingPullRequestStatus,
): CodingPullRequestStatus | null {
  if (read.state === "unknown") return before;
  if (!before || before.headSha !== read.headSha) return read;
  return {
    ...read,
    defaultBranch: read.defaultBranch ?? before.defaultBranch,
    checks: read.checks === "unknown" ? before.checks : read.checks,
    review: read.review === "unknown" ? before.review : read.review,
  };
}

const MERGED = /\b(?:merged|landed|shipped|merge(?:ado|ada|ados|adas)|fusionad[oa]s?)\b/iu;
const LIVE =
  /\b(?:deployed|live|released|published|installed|in production|desplegad[oa]s?|publicad[oa]s?|instalad[oa]s?|en producci[oó]n)\b/iu;
const NOT_YET_BEFORE =
  "\\b(?:not|never|isn'?t|aren'?t|wasn'?t|hasn'?t|will|to be|once|until|when|if|before|being|cannot|can'?t|no (?:est[aá]n?|ha sido|fue)|sin|cuando|hasta que)\\s+(?:[^\\s,.;:]+\\s+){0,2}?";
const NOT_YET = new RegExp(
  `${NOT_YET_BEFORE}(?:merged|landed|shipped|merge(?:ado|ada)|fusionad[oa]|deployed|live|released|published|installed|desplegad[oa]|publicad[oa])\\b`,
  "iu",
);

// A merge and a partial rollout can appear in the same answer.
const DELIVERY_PENDING =
  /\b(?:testflight|installation|deployment|rollout|upload|device verification|mac build|simulator check)\b[^.!?\n]{0,60}\b(?:pending|unverified|queued|waiting|not started|not confirmed|not verified|in progress|failed)\b|\b(?:cannot|couldn['’]t|can['’]t|unable to) verify (?:the |its )?(?:installation|deployment|upload)\b/iu;

/** Whether an answer says in clear words that the requested delivery is not there yet. */
export function saysPending(text: string): boolean {
  return NOT_YET.test(text) || DELIVERY_PENDING.test(text);
}

/** How many pull requests of the work GitHub shows as merged. */
export function mergedCount(work: CodingWork): number {
  return work.pullRequests.filter((pull) => pull.status?.state === "merged").length;
}

/**
 * Whether the last answer already gave the person the final result. GitHub proves the merge, so an answer
 * after it that names each pull request is enough, in any language. A requested deployment also needs words,
 * because the answer can be older than its proof.
 */
export function reportsResult(work: CodingWork, reply: { text: string; at: number } | null): boolean {
  if (!reply) return false;
  for (const pull of work.pullRequests) {
    if (!new RegExp(`(?:#|/pull/|\\b(?:PR|pull request)\\s+)${pull.number}(?!\\d)`, "iu").test(reply.text))
      return false;
    // A person can merge a pull request that had to stay open. Then the report says so.
    const merged = work.criteria.finish === "merged" || pull.status?.state === "merged";
    if (merged && work.criteria.deployment && !MERGED.test(reply.text)) return false;
    const knownAt = merged ? pull.status?.mergedAt : pull.addedAt;
    if (knownAt === null || knownAt === undefined || reply.at < knownAt) return false;
  }
  if (!work.criteria.deployment) return true;
  return !saysPending(reply.text) && LIVE.test(reply.text);
}
