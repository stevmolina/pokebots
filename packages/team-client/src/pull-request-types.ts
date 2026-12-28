/** The state of one check, in the four words that a person needs, not GitHub's twelve. */
export type PullRequestCheckState = "passed" | "failed" | "running" | "skipped" | "cancelled";

export interface PullRequestCheck {
  name: string;
  state: PullRequestCheckState;
  startedAt: string | null;
  completedAt: string | null;
  url: string;
}

export interface PullRequestFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  /** GitHub's unified diff. Empty for a binary file or a diff that is too large. */
  patch: string;
}

export interface PullRequestCommit {
  sha: string;
  title: string;
  at: string;
}

export interface PullRequestComment {
  author: string;
  body: string;
  at: string;
}

export interface PullRequestReviewer {
  name: string;
  state: "requested" | "approved" | "changes" | "commented" | "dismissed";
}

export interface PullRequest {
  repository: string;
  sha?: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "merged" | "closed";
  draft: boolean;
  author: string;
  head: string;
  base: string;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  mergedBy: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  /** `blocked` is GitHub's answer while a required check or a review is missing. */
  mergeable: "clean" | "blocked" | "conflicts";
  autoMerge: boolean;
  reviewers?: readonly PullRequestReviewer[];
  labels: readonly string[];
  body: string;
  checks: readonly PullRequestCheck[];
  files: readonly PullRequestFile[];
  commits: readonly PullRequestCommit[];
  comments: readonly PullRequestComment[];
}

export type PullRequestMergeMethod = "squash" | "merge" | "rebase";

/** Why the host cannot answer, or that it is still reading. Null when all is well. */
export type PullRequestStatus =
  | "loading"
  | "offline"
  | "limited"
  | "access"
  | "signin"
  | "changed"
  | "refused"
  | "uncertain"
  | null;

export type PullRequestEdit =
  | { action: "edit"; title: string; body: string; updatedAt: string }
  | { action: "label" | "unlabel" | "request" | "unrequest"; name: string };

/** What the menu of an open pull request can edit. */
export type PullRequestForm = "edit" | "request" | "label";
