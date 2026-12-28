import { failedCheckNames, pullRequestEditable, pullRequestVerdict } from "@pokebots/team-client/pull-request-model";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";

/** One main action and at most one quiet one: what the person can do next. */
export interface PullRequestActions {
  main: "merge" | "enable" | "fix" | "resolve" | null;
  second: "review" | "seeFailure" | "cancel" | null;
}

/**
 * Merge and auto-merge need the host's permission. To ask the bot for a fix needs none: it only writes a
 * draft in the chat.
 */
export function pullRequestActions(pull: PullRequest, write: boolean): PullRequestActions {
  const { next } = pullRequestVerdict(pull);
  if (next === "fix") return { main: "fix", second: "seeFailure" };
  if (next === "conflicts") return { main: "resolve", second: null };
  if (!write) return { main: null, second: null };
  if (next === "merge") return { main: "merge", second: "review" };
  if (next === "wait" && !pull.draft)
    return pull.autoMerge ? { main: null, second: "cancel" } : { main: "enable", second: null };
  return { main: null, second: null };
}

export type PullRequestMenuItem = "edit" | "request" | "label" | "methods" | "checkout" | "github";

/** The other ways to merge, in the "…" menu while the main button can merge. */
export const OTHER_MERGES = ["merge", "rebase"] as const;

/** The items of the "…" menu. The host decides who can edit, and an older host cannot edit at all. */
export function pullRequestMenu(pull: PullRequest, write: boolean): PullRequestMenuItem[] {
  return [
    ...(pullRequestEditable(pull, write) ? (["edit", "request", "label"] as const) : []),
    ...(pullRequestActions(pull, write).main === "merge" ? (["methods"] as const) : []),
    "checkout",
    "github",
  ];
}

/** What the bot reads for each request, the same as on desktop. `words` is the translated request. */
export function requestText(pull: PullRequest, action: "fix" | "resolve" | "review", words: string): string {
  if (action === "fix") return `${words} · ${pull.url} · ${failedCheckNames(pull)}`;
  if (action === "resolve") return `${words} · ${pull.url} ← ${pull.base}`;
  return `${words} · ${pull.url}`;
}
