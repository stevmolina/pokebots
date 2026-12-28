import type {
  PullRequest,
  PullRequestCheck,
  PullRequestCheckState,
  PullRequestFile,
  PullRequestForm,
} from "./pull-request-types";

export type PullRequestTone = "ready" | "working" | "trouble" | "merged" | "quiet";
/** What the user can do next. One verdict has one main action. */
export type PullRequestNext = "merge" | "wait" | "fix" | "conflicts" | "none";

export interface PullRequestVerdict {
  tone: PullRequestTone;
  /** The one line that every surface shows. */
  title: "merged" | "closed" | "conflicts" | "failed" | "auto" | "running" | "draft" | "blocked" | "ready";
  next: PullRequestNext;
}

const PULL_REQUEST_URL = /https?:\/\/(?:www\.)?github\.com\/([\w-]+\/[\w.-]+)\/pull\/(\d{1,9})(?!\d)/g;

export function pullRequestKey(pull: Pick<PullRequest, "repository" | "number">): string {
  return `${pull.repository.toLowerCase()}#${pull.number}`;
}

/** The distinct pull requests that a text links, in order. */
export function pullRequestKeysIn(text: string): string[] {
  const keys = [...text.matchAll(PULL_REQUEST_URL)].map((match) => `${match[1]?.toLowerCase()}#${match[2]}`);
  return [...new Set(keys)];
}

export function checkCount(pull: PullRequest, state: PullRequestCheckState): number {
  return pull.checks.filter((check) => check.state === state).length;
}

/** The one sentence about a pull request. The first rule that fits wins, worst news first. */
export function pullRequestVerdict(pull: PullRequest): PullRequestVerdict {
  if (pull.state === "merged") return { tone: "merged", title: "merged", next: "none" };
  if (pull.state === "closed") return { tone: "quiet", title: "closed", next: "none" };
  if (pull.mergeable === "conflicts") return { tone: "trouble", title: "conflicts", next: "conflicts" };
  const failed = checkCount(pull, "failed");
  const running = checkCount(pull, "running");
  if (failed > 0)
    return {
      tone: "trouble",
      title: "failed",
      next: "fix",
    };
  if (running > 0)
    return {
      tone: "working",
      title: pull.autoMerge ? "auto" : "running",
      next: "wait",
    };
  if (pull.draft) return { tone: "quiet", title: "draft", next: "none" };
  if (pull.mergeable === "blocked") return { tone: "quiet", title: "blocked", next: "none" };
  return { tone: "ready", title: "ready", next: "merge" };
}

/** How far the checks are, from 0 to 1. Skipped checks do not count. */
export function checkProgress(pull: PullRequest): number {
  const counted = pull.checks.filter((check) => check.state !== "skipped");
  if (counted.length === 0) return 1;
  return counted.filter((check) => check.state !== "running").length / counted.length;
}

/** The checks in one phrase: the worst state that has any, and how many. */
export function checkSummary(pull: PullRequest): { state: "failed" | "running" | "passed"; count: string } {
  const failed = checkCount(pull, "failed");
  const running = checkCount(pull, "running");
  const passed = checkCount(pull, "passed");
  if (failed) return { state: "failed", count: `${failed}/${failed + running + passed}` };
  if (running) return { state: "running", count: String(running) };
  return { state: "passed", count: String(passed) };
}

/** The checks to show, the worst first. A skipped check has no news. */
export function orderedChecks(pull: PullRequest): PullRequestCheck[] {
  return (["failed", "running", "cancelled", "passed"] as const).flatMap((state) =>
    pull.checks.filter((check) => check.state === state),
  );
}

export function checkSeconds(check: PullRequestCheck): number | null {
  if (!check.startedAt || !check.completedAt || check.state === "skipped") return null;
  const seconds = Math.round((Date.parse(check.completedAt) - Date.parse(check.startedAt)) / 1000);
  return seconds >= 0 ? seconds : null;
}

export function failedCheckNames(pull: PullRequest): string {
  return pull.checks
    .filter((check) => check.state === "failed")
    .map((check) => `"${check.name}"`)
    .join(", ");
}

export function checkoutCommand(pull: PullRequest): string {
  return `gh pr checkout ${pull.number} -R ${pull.repository}`;
}

/** An older host sends no reviewers and cannot edit. */
export function pullRequestEditable(pull: PullRequest, write: boolean): boolean {
  return write && pull.state === "open" && pull.reviewers !== undefined;
}

/** The names that a form can take back. A team or a finished review is not one of them. */
export function removableNames(pull: PullRequest, form: Exclude<PullRequestForm, "edit">): readonly string[] {
  if (form === "label") return pull.labels;
  return (pull.reviewers ?? [])
    .filter((reviewer) => reviewer.state === "requested" && !reviewer.name.startsWith("@"))
    .map((reviewer) => reviewer.name);
}

export function validPullRequestName(value: string, form: Exclude<PullRequestForm, "edit">): boolean {
  const name = value.trim();
  if (form === "request") return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/iu.test(name);
  return name.length > 0 && name.length <= 50 && !/^\.{1,2}$/u.test(name);
}

export interface PullRequestEvent {
  at: string;
  kind: "opened" | "commit" | "comment" | "merged";
  /** Who did it, or the title of a commit. */
  who: string;
  /** The text of a comment. */
  body?: string;
}

/** What happened, oldest first. */
export function pullRequestEvents(pull: PullRequest): PullRequestEvent[] {
  const events: PullRequestEvent[] = [
    { at: pull.createdAt, kind: "opened", who: pull.author },
    ...pull.commits.map((commit): PullRequestEvent => ({ at: commit.at, kind: "commit", who: commit.title })),
    ...pull.comments.map(
      (comment): PullRequestEvent => ({ at: comment.at, kind: "comment", who: comment.author, body: comment.body }),
    ),
  ];
  if (pull.mergedAt) events.push({ at: pull.mergedAt, kind: "merged", who: pull.mergedBy ?? "GitHub" });
  return events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const LINE_END_LINK = /[ \t]*(?:\[[^\]\n]*\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/\S+))[ \t]*$/gm;

/** A message without the links that end a line and have a card below it: the card is the link. */
export function withoutCardLinks(text: string, hasCard: (key: string) => boolean): string {
  return text.replace(LINE_END_LINK, (link, named?: string, bare?: string) => {
    const [key] = pullRequestKeysIn(named ?? bare ?? "");
    return key && hasCard(key) ? "" : link;
  });
}

export type PullRequestGroupId = "you" | "working" | "done";

/** The list, by who must act. */
export function pullRequestGroups(pulls: readonly PullRequest[]): { id: PullRequestGroupId; items: PullRequest[] }[] {
  const groupOf = (pull: PullRequest): PullRequestGroupId => {
    const { tone } = pullRequestVerdict(pull);
    if (pull.state !== "open") return "done";
    return tone === "ready" || tone === "trouble" ? "you" : "working";
  };
  // The list grows as cards load, so the order comes from the pull requests: the latest news first.
  const at = (pull: PullRequest) => Date.parse(pull.mergedAt ?? pull.updatedAt);
  // Hermes, the engine of the phone app, has no `toSorted`.
  const latest = [...pulls].sort((a, b) => at(b) - at(a) || b.number - a.number);
  return (["you", "working", "done"] as const)
    .map((id) => ({ id, items: latest.filter((pull) => groupOf(pull) === id) }))
    .filter((group) => group.items.length > 0);
}

export type FileKind = "code" | "tests" | "translations" | "docs";

export function fileKind(path: string): FileKind {
  if (/\/i18n\/src\/messages\//.test(path)) return "translations";
  if (/\.(test|spec|e2e|stories)\.|-e2e\.|\/fixtures?\//.test(path)) return "tests";
  if (/\.mdx?$|^changelog\.d\/|^docs\//.test(path)) return "docs";
  return "code";
}

export function fileGroups(files: readonly PullRequestFile[]): { id: FileKind; items: PullRequestFile[] }[] {
  return (["code", "tests", "docs", "translations"] as const)
    .map((id) => ({ id, items: files.filter((file) => fileKind(file.path) === id) }))
    .filter((group) => group.items.length > 0);
}

export interface DiffLine {
  kind: "hunk" | "add" | "remove" | "same";
  number: number | null;
  text: string;
}

export function diffLines(patch: string): DiffLine[] {
  let before = 0;
  let after = 0;
  return patch.split("\n").flatMap((line): DiffLine[] => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      return [{ kind: "hunk", number: null, text: hunk[3] ?? "" }];
    }
    if (line.startsWith("+")) return [{ kind: "add", number: after++, text: line.slice(1) }];
    if (line.startsWith("-")) return [{ kind: "remove", number: before++, text: line.slice(1) }];
    if (line.startsWith("\\")) return [];
    before++;
    return [{ kind: "same", number: after++, text: line.slice(1) }];
  });
}

/** The text under the first heading that matches, up to the next heading. */
function section(body: string, heading: RegExp): string | null {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{1,4} /.test(line) && heading.test(line));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,4} /.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim() || null;
}

/** What the change does for a person: the author's own words, without the template around them. */
export function pullRequestSummary(body: string): string | null {
  const found = section(body, /what it does/i) ?? section(body, /what changed|summary/i);
  if (found) return found.split(/\n{2,}/)[0] ?? found;
  return (
    body
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .find((block) => block && !/^(#|[-*] |!\[|<|```|\|)/.test(block)) ?? null
  );
}

export interface PullRequestMedia {
  kind: "image" | "video";
  url: string;
  label: string;
}

/** The screenshots and recordings in the description, so that proof is one look away. */
export function pullRequestMedia(body: string): PullRequestMedia[] {
  const media: PullRequestMedia[] = [];
  for (const match of body.matchAll(/(!?)\[([^\]]*)\]\((https:\/\/[^\s)]+)\)/g)) {
    const [, image, label = "", url = ""] = match;
    if (
      !/^https:\/\/(?:github\.com|(?:raw|user-images|private-user-images|objects)\.githubusercontent\.com)\//iu.test(
        url,
      )
    )
      continue;
    if (/\.(mp4|webm|mov)$/i.test(url)) media.push({ kind: "video", url, label });
    else if (image) media.push({ kind: "image", url, label });
  }
  return media.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "video" ? -1 : 1));
}
