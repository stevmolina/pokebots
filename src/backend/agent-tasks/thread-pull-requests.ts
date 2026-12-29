import type { ConversationTurnTrace } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { Effect } from "effect";

export type PullRequestClosure = NonNullable<ConversationTurnTrace["closedPullRequests"]>[number];
/** What a scan of a thread also fills, and the first message time that it reads. */
export interface PullRequestTextOptions {
  closed?: Map<string, PullRequestClosure>;
  from?: string;
}
/** One GitHub pull request that a thread names. */
export interface PullRequestRef {
  owner: string;
  repo: string;
  number: number;
  /** Host time of the bot's creation evidence. A plain link has no such time. */
  openedAt?: number;
  closure?: PullRequestClosure;
}

/** What GitHub says about a pull request. `unknown` when it could not be read now. */
export type PullRequestState = "open" | "merged" | "closed" | "unknown";

/**
 * Reads the state of a pull request for the automatic archive. The adapter owns the GitHub access, a
 * cache and a budget for each sweep; past the budget it answers `unknown`.
 */
export type PullRequestStates = (ref: PullRequestRef) => Effect.Effect<PullRequestState>;

/** A thread that names more pull requests than this is a review or a list: the pull request rule skips it. */
const THREAD_PULL_REQUEST_LIMIT = 10;

const PULL_REQUEST_URL =
  /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,9})(?![\d])/g;

export function pullRequestKey(ref: PullRequestRef): string {
  return `${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()}#${ref.number}`;
}

/**
 * The distinct GitHub pull requests that these message texts link, in order of first mention. Null
 * when they link more than `THREAD_PULL_REQUEST_LIMIT`.
 */
export function threadPullRequests(texts: readonly string[]): PullRequestRef[] | null {
  const found = new Map<string, PullRequestRef>();
  for (const text of texts) {
    for (const match of text.matchAll(PULL_REQUEST_URL)) {
      const [, owner, repo, number] = match;
      if (!owner || !repo || !number || repo === "." || repo === "..") continue;
      const ref = { owner, repo: repo.replace(/\.git$/u, ""), number: Number(number) };
      found.set(pullRequestKey(ref), ref);
      if (found.size > THREAD_PULL_REQUEST_LIMIT) return null;
    }
  }
  return [...found.values()];
}

/**
 * `gh pr create` as a command of its own, also inside a longer script or a remote shell such as
 * `ssh host 'cd app && gh pr create --fill'`. A quote that ends right after it is only a search text.
 */
const CREATES_PULL_REQUEST = /(?:^|[\n;&|('"])\s*gh\s+pr\s+create\s/u;

/** The pull request that a line of its own names. A script prints more around it; two of them are a listing. */
function onlyPullRequestLine(output: string): string | null {
  const urls = new Set(
    output
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length <= 200 && line.match(PULL_REQUEST_URL)?.[0] === line),
  );
  const [url] = urls;
  return urls.size === 1 && url ? url : null;
}

/** Keep only a creation result, never the command arguments, a listing or a failed attempt. */
export function createdPullRequest(item: DynamicRecord): string | null {
  let url: unknown;
  if (
    item.type === "commandExecution" &&
    item.exitCode === 0 &&
    typeof item.command === "string" &&
    CREATES_PULL_REQUEST.test(`${item.command}\n`)
  ) {
    url = typeof item.aggregatedOutput === "string" ? onlyPullRequestLine(item.aggregatedOutput) : null;
  } else if (
    item.type === "mcpToolCall" &&
    item.status === "completed" &&
    (item.tool === "create_pull_request" || item.tool === "github_create_pull_request") &&
    isDynamicRecord(item.result) &&
    item.result.isError !== true
  ) {
    const result = item.result.structuredContent;
    if (isDynamicRecord(result)) url = result.html_url ?? result.display_url ?? result.url;
  }
  if (typeof url !== "string" || url.length > 200) return null;
  const match = url.match(PULL_REQUEST_URL);
  return match?.[0] === url ? url : null;
}

/** A bot can report opening a PR even when its provider omits the tool result. */
export function reportedPullRequests(text: string): string[] {
  let fence = "";
  return text.split("\n").flatMap((line) => {
    const trimmed = line.trim();
    if (fence) {
      if (trimmed.startsWith(fence) && [...trimmed].every((c) => c === fence[0])) fence = "";
      return [];
    }
    const marker = /^(\x60{3,}|~{3,})/u.exec(trimmed)?.[0];
    if (marker) {
      fence = marker;
      return [];
    }
    const links = line.match(PULL_REQUEST_URL);
    if (links?.length !== 1) return [];
    const prefix = line.slice(0, line.indexOf(links[0] ?? ""));
    return /^\s*(?:[-*]\s+)?(?:I\s+|We\s+)?(?:opened|created)\s+(?:a |the )?[*[]*(?:PR|pull request)\b[\s:#\d*[\]().-]*$/iu.test(
      prefix,
    )
      ? links
      : [];
  });
}

/** Require a specific target and an immediate success. An auto-merge request can finish under another actor. */
export function closedPullRequest(item: DynamicRecord): PullRequestClosure | null {
  if (item.status !== "completed") return null;
  if (
    item.type === "commandExecution" &&
    item.exitCode === 0 &&
    typeof item.command === "string" &&
    typeof item.aggregatedOutput === "string"
  ) {
    const command = item.command.trim().replace(/^\/(?:usr\/)?bin\/(?:ba|z)?sh\s+-[lc]+\s+(['"])([^'"]+)\1$/u, "$2");
    const match =
      /^gh\s+pr\s+(merge|close)\s+(\S+)(?:\s+(?:-R|--repo)\s+([\w.-]+\/[\w.-]+))?(?:\s+--(?:squash|merge|rebase|delete-branch))*$/u.exec(
        command,
      );
    if (!match) return null;
    const [, op, target, repo] = match;
    if (!target || (repo && !/^\d+$/u.test(target))) return null;
    const url = repo ? `https://github.com/${repo}/pull/${target}` : target;
    if (url.match(PULL_REQUEST_URL)?.[0] !== url) return null;
    const output = item.aggregatedOutput.trim();
    if (
      output &&
      !new RegExp(
        op === "merge"
          ? "^✓?\\s*(?:Squashed and merged|Rebased and merged|Merged) pull request "
          : "^✓?\\s*Closed pull request ",
        "iu",
      ).test(output)
    )
      return null;
    return { url, state: op === "merge" ? "merged" : "closed", at: Date.now() };
  }
  if (
    item.type !== "mcpToolCall" ||
    !isDynamicRecord(item.result) ||
    item.result.isError === true ||
    !isDynamicRecord(item.arguments)
  )
    return null;
  const result = item.result.structuredContent;
  const args = item.arguments;
  if (!isDynamicRecord(result)) return null;
  const repository =
    args.repository_full_name ??
    (typeof args.owner === "string" && typeof args.repo === "string" ? `${args.owner}/${args.repo}` : null);
  if (typeof repository !== "string") return null;
  const number = args.pr_number ?? args.pullNumber ?? args.pull_number;
  if (typeof number !== "number" || !Number.isSafeInteger(number)) return null;
  const url = `https://github.com/${repository}/pull/${number}`;
  if (url.match(PULL_REQUEST_URL)?.[0] !== url) return null;
  if ((item.tool === "merge_pull_request" || item.tool === "github_merge_pull_request") && result.merged === true)
    return { url, state: "merged", at: Date.now() };
  if (
    (item.tool === "update_pull_request" || item.tool === "github_update_pull_request") &&
    args.state === "closed" &&
    result.state === "closed" &&
    (result.html_url ?? result.display_url ?? result.url) === url &&
    result.merged !== true
  )
    return { url, state: "closed", at: Date.now() };
  return null;
}
