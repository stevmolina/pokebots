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
  reviewers?: readonly { name: string; state: "requested" | "approved" | "changes" | "commented" | "dismissed" }[];
  labels: readonly string[];
  body: string;
  checks: readonly PullRequestCheck[];
  files: readonly PullRequestFile[];
  commits: readonly PullRequestCommit[];
  comments: readonly PullRequestComment[];
}

export type PullRequestMergeMethod = "squash" | "merge" | "rebase";

/** What the host gives the panel. The local host, a joined server and the preview each have one. */
export interface PullRequestSource {
  write?: () => boolean;
  status?: () => "loading" | "offline" | "limited" | "access" | "signin" | "changed" | "refused" | "uncertain" | null;
  watch?: (key: string, card?: boolean) => () => void;
  files?: (key: string) => Promise<void>;
  list: () => readonly PullRequest[];
  find: (key: string) => PullRequest | undefined;
  update?: (
    key: string,
    edit:
      | { action: "edit"; title: string; body: string; updatedAt: string }
      | { action: "label" | "unlabel" | "request" | "unrequest"; name: string },
  ) => Promise<boolean>;
  merge: (key: string, method: PullRequestMergeMethod) => Promise<void>;
  setAutoMerge: (key: string, on: boolean) => Promise<void>;
  comment: (key: string, body: string) => Promise<void>;
}
