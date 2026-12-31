import type { Effect } from "effect";
import type { PullRequestRef } from "../agent-tasks/thread-pull-requests";

/** Where a coding request ends: in the target branch, or with a pull request that a person merges. */
type CodingFinish = "merged" | "pull-request";

/** What must be true before the host lets a coding chat read as done. Stored before the first turn. */
export interface CodingCriteria {
  finish: CodingFinish;
  /** The branch that must hold the work. Null is the default branch of each repository. */
  base: string | null;
  /** The person asked for a deployment too, so a merge alone does not finish the work. */
  deployment: boolean;
  /** The person asked for a draft, so a draft pull request is enough for `pull-request`. */
  draft?: true;
}

/** What one message of a person says about coding work. */
export type CodingIntent =
  | { kind: "implement"; criteria: CodingCriteria; pullRequests: PullRequestRef[]; explicit: boolean }
  | { kind: "amend"; change: Partial<CodingCriteria> }
  | { kind: "cancel" }
  /** No code now, or work that stays on this computer. It starts nothing and holds open work. */
  | { kind: "pause" }
  | { kind: "none" };

type CodingWorkState =
  /** Not finished. The host watches GitHub and wakes the owner. */
  | "open"
  /** Only a person can continue. The chat shows a question with the reason. */
  | "needs-user"
  /** A person stopped it. The next message of a person continues it; see `held` for a stop with words. */
  | "paused"
  /** The criteria hold. The owner still has to report the result. */
  | "reporting"
  | "done"
  | "canceled";

/** Why the work is not finished. `quiet` blockers need no turn of the owner. */
export type CodingBlockerCode =
  | "no-pull-request"
  | "not-merged"
  | "draft"
  | "checks-failed"
  | "conflict"
  | "changes-requested"
  | "closed"
  | "wrong-base"
  | "deployment"
  | "report"
  | "waiting-checks"
  | "waiting-review"
  | "github-unreadable";

export interface CodingBlocker {
  code: CodingBlockerCode;
  /** `owner/repo#number`, when the blocker is about one pull request. */
  pullRequest?: string;
  detail?: string;
}

/** What GitHub says about one required pull request. `unknown` when it could not be read now. */
export interface CodingPullRequestStatus {
  state: "open" | "merged" | "closed" | "unknown";
  draft: boolean;
  baseRef: string | null;
  defaultBranch: string | null;
  headRef: string | null;
  headSha: string | null;
  mergeSha: string | null;
  mergedAt: number | null;
  autoMerge: boolean;
  /** GitHub's `mergeable_state` in fewer words. */
  merge: "clean" | "conflict" | "blocked" | "unknown";
  checks: "passed" | "failed" | "pending" | "none" | "unknown";
  review: "approved" | "changes-requested" | "required" | "none" | "unknown";
  /**
   * The budget or a rate limit stopped this read. The other fields are the last known ones, and it says
   * nothing about GitHub now. Never stored.
   */
  limited?: true;
}

/** The GitHub reads of the reconciler. The adapter owns tokens, caches and budgets. It never writes. */
export interface CodingGitHub {
  beginSweep(): void;
  pullRequest(ref: PullRequestRef): Effect.Effect<CodingPullRequestStatus>;
  /**
   * Whether GitHub proves a successful deployment of `sha`: a deployment with a success status, or the
   * workflow run at `evidenceUrl` that succeeded for exactly this commit.
   */
  deployed(
    ref: PullRequestRef,
    sha: string,
    evidenceUrl: string | null,
  ): Effect.Effect<"yes" | "no" | "unknown" | "limited">;
}

/** What the host knows now about the chat that owns coding work. */
export interface CodingChat {
  agentId: string;
  /** Null for the agent's own chat. */
  taskId: string | null;
  status: "busy" | "needs-user" | "failed" | "interrupted" | "limited" | "completed" | "other";
  /** The last visible answer, with the end of its turn in milliseconds of the host clock. */
  lastReply: { text: string; at: number } | null;
  /** Pull requests that this chat or a worker below it opened, with `openedAt`. Null when they are too many. */
  opened: PullRequestRef[] | null;
}

/** The host actions of the reconciler. Each one is safe to repeat with the same key, also after a restart. */
export interface CodingHost {
  /** Null when the chat is archived; undefined when it, or its agent, is deleted. */
  chat(agentId: string, taskId: string | null): CodingChat | null | undefined;
  /**
   * Starts a turn of the owner. A second call with the same key starts no second turn. The result says
   * how the delivery of that key stands now.
   */
  wake(input: {
    agentId: string;
    taskId: string | null;
    key: string;
    text: string;
  }): Effect.Effect<"queued" | "running" | "completed" | "failed" | "refused">;
  /** Shows a question with a reason in the chat (Needs You). The same key shows it once. */
  askPerson(input: {
    agentId: string;
    taskId: string | null;
    key: string;
    explanation: string;
    options: readonly string[];
  }): void;
  /** Closes the question of this key, when it is still open. */
  closeQuestion(agentId: string, taskId: string | null, key: string): void;
  /** The state of a chat changed, so clients must read it again. */
  changed(agentId: string): void;
  /** The verified completion policy (`docs/verified-completion.md`) for this chat, when a server uses it. */
  verification(agentId: string, taskId: string | null): "pending" | "failed" | "verified" | undefined;
}

export interface TrackedPullRequest {
  owner: string;
  repo: string;
  number: number;
  status: CodingPullRequestStatus | null;
  /** Who tied it to this work. An older merge counts only when a person named the pull request. */
  source: "person" | "opened" | "agent";
  /** The owner checked that it is the finished work, so it counts although its merge is older than the request. */
  confirmed?: true;
  /** Host time of the creation evidence, or of the message or tool call that named it. */
  addedAt: number;
  /** Since when it waits for the same thing: its checks, or a review. Null while the owner has to act. */
  waitingSince: number | null;
}

/** What an offered answer does. An answer to a question of the agent has no action. */
export type CodingAnswer = "try-again" | "leave-open" | "cancel" | "it-is-live" | "mark-done";

/** One coding request that the host holds open until its criteria are true. It keeps no message text. */
export interface CodingWork {
  id: string;
  agentId: string;
  taskId: string | null;
  /** The delivery of the person's request; the evidence time of a request that a pull request started. */
  requestId: string;
  /** The deliveries that this record took in, newest last. A repeated delivery changes nothing. */
  messages: string[];
  /** The newest message that asked for a change of code. Work that was merged before it does not answer it. */
  requestedAt: number;
  /** The newest message of a person. */
  askedAt: number;
  origin: "request" | "pull-request";
  /** The request names a pull request, a merge or a repository, so the agent cannot release it. */
  explicit: boolean;
  /** The request only merges or deploys what exists, so an earlier merge can be its answer. */
  landsOnly?: true;
  /** The person paused it with words. Only a request to go on opens it again, not each message. */
  held?: true;
  /** `owner/repo`, or `repo` alone, that the person named. The agent can add pull requests of them. */
  repositories?: string[];
  criteria: CodingCriteria;
  createdAt: number;
  updatedAt: number;
  state: CodingWorkState;
  pullRequests: TrackedPullRequest[];
  /** Closed pull requests that another one replaced. */
  replaced: string[];
  blockers: CodingBlocker[];
  deploymentUrl: string | null;
  deploymentConfirmedBy: "github" | "verified-completion" | "person" | null;
  /** The facts at the last wake. A change of them starts the attempts again. */
  progress: string;
  attempts: number;
  /** The wake that is on its way or that ended last. Written before the send. */
  wake: {
    key: string;
    reason: CodingBlockerCode;
    at: number;
    settled: boolean;
    /** How many pull requests were merged at the send. Absent in a record of an older version. */
    merged?: number;
  } | null;
  wakes: number;
  /** `wakes` at the newest message of a person. It limits the turns that no person asked for. */
  wakesAtMessage: number;
  /** Since when GitHub could not be read. */
  unreadableSince: number | null;
  /** How many questions the work asked. Each question has its own key. */
  questions: number;
  question: {
    key: string;
    code: CodingBlockerCode | "agent";
    explanation: string;
    options: string[];
    /** The action of each option, in the same order. Empty for a question of the agent. */
    answers: CodingAnswer[];
  } | null;
  finishedAt: number | null;
}
