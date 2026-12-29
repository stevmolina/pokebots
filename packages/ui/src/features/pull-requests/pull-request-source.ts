import type {
  PullRequest,
  PullRequestEdit,
  PullRequestMergeMethod,
  PullRequestStatus,
  PullReview,
} from "@pokebots/team-client/pull-request-types";

/** What the host gives the panel. The local host, a joined server and the preview each have one. */
export interface PullRequestSource {
  write?: () => boolean;
  status?: () => PullRequestStatus;
  watch?: (key: string, card?: boolean) => () => void;
  files?: (key: string) => Promise<void>;
  list: () => readonly PullRequest[];
  find: (key: string) => PullRequest | undefined;
  update?: (key: string, edit: PullRequestEdit) => Promise<boolean>;
  merge: (key: string, method: PullRequestMergeMethod) => Promise<unknown>;
  setAutoMerge: (key: string, on: boolean) => Promise<unknown>;
  comment: (key: string, body: string) => Promise<unknown>;
  review?: (key: string, action: PullReview) => Promise<boolean>;
}
