import { failedCheckNames } from "@pokebots/team-client/pull-request-model";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";

export {
  OTHER_MERGES,
  type PullMenuItem as PullRequestMenuItem,
  type PullRequestActions,
  pullRequestActions,
  pullRequestMenu,
} from "@pokebots/team-client/pull-request-model";

/** What the bot reads for each request, the same as on desktop. `words` is the translated request. */
export function requestText(pull: PullRequest, action: "fix" | "resolve" | "review", words: string): string {
  if (action === "fix") return `${words} · ${pull.url} · ${failedCheckNames(pull)}`;
  if (action === "resolve") return `${words} · ${pull.url} ← ${pull.base}`;
  return `${words} · ${pull.url}`;
}
