import type { PullRequest, PullRequestCheckState, PullRequestFile } from "./pull-request-types";

export type PullRequestTone = "ready" | "working" | "trouble" | "merged" | "quiet";
/** What the user can do next. One verdict has one main action. */
export type PullRequestNext = "merge" | "wait" | "fix" | "conflicts" | "none";

export interface PullRequestVerdict {
  tone: PullRequestTone;
  /** The one line that every surface shows. */
  title: string;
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
  if (pull.state === "merged") return { tone: "merged", title: `It is in ${pull.base} now`, next: "none" };
  if (pull.state === "closed") return { tone: "quiet", title: "Closed without a merge", next: "none" };
  if (pull.mergeable === "conflicts")
    return { tone: "trouble", title: `It clashes with ${pull.base}`, next: "conflicts" };
  const failed = checkCount(pull, "failed");
  const running = checkCount(pull, "running");
  if (failed > 0)
    return {
      tone: "trouble",
      title: failed === 1 ? "One check needs a fix" : `${failed} checks need a fix`,
      next: "fix",
    };
  if (running > 0)
    return {
      tone: "working",
      title: pull.autoMerge ? "It merges when the checks pass" : `Checking, ${running} to go`,
      next: "wait",
    };
  if (pull.draft) return { tone: "quiet", title: "Still a draft", next: "none" };
  if (pull.mergeable === "blocked") return { tone: "quiet", title: "Waiting for a review", next: "none" };
  return { tone: "ready", title: "Ready when you are", next: "merge" };
}

/** How far the checks are, from 0 to 1. Skipped checks do not count. */
export function checkProgress(pull: PullRequest): number {
  const counted = pull.checks.filter((check) => check.state !== "skipped");
  if (counted.length === 0) return 1;
  return counted.filter((check) => check.state !== "running").length / counted.length;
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
  return (["you", "working", "done"] as const)
    .map((id) => ({ id, items: pulls.filter((pull) => groupOf(pull) === id) }))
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
