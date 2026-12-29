import {
  type DiffLine,
  diffLines,
  type FileKind,
  fileGroups,
  orderedChecks,
  type PullRequestEvent,
  type PullRequestMedia,
  pullRequestEvents,
  pullRequestMedia,
  pullRequestSummary,
  threadsAt,
} from "@pokebots/team-client/pull-request-model";
import type {
  PullRequest,
  PullRequestCheck,
  PullRequestFile,
  PullRequestThread,
} from "@pokebots/team-client/pull-request-types";

/** One row of the Overview page. */
export type OverviewRow =
  | { kind: "people"; key: string }
  | { kind: "text"; key: string; body: string }
  | { kind: "media"; key: string; media: readonly PullRequestMedia[] }
  | { kind: "disclosure"; key: "checks" | "description"; open: boolean }
  | { kind: "check"; key: string; check: PullRequestCheck };

/** GitHub hides the comments of a template, so the phone does too. */
function visibleBody(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, "").trim();
}

export function overviewRows(pull: PullRequest, open: ReadonlySet<"checks" | "description">): OverviewRow[] {
  const rows: OverviewRow[] = [];
  const body = visibleBody(pull.body);
  if (pull.reviewers?.length || pull.labels.length || pull.assignees !== undefined)
    rows.push({ kind: "people", key: "people" });
  const summary = pullRequestSummary(body);
  if (summary) rows.push({ kind: "text", key: "summary", body: summary });
  const media = pullRequestMedia(body);
  if (media.length > 0) rows.push({ kind: "media", key: "media", media });
  const checks = orderedChecks(pull);
  if (checks.length > 0) {
    rows.push({ kind: "disclosure", key: "checks", open: open.has("checks") });
    if (open.has("checks"))
      for (const [index, check] of checks.entries()) rows.push({ kind: "check", key: `check:${index}`, check });
  }
  if (body) {
    rows.push({ kind: "disclosure", key: "description", open: open.has("description") });
    if (open.has("description")) rows.push({ kind: "text", key: "body", body });
  }
  return rows;
}

/** Translations and docs are long and seldom the point, so only the code starts open. */
export const FIRST_OPEN_GROUPS: ReadonlySet<string> = new Set<FileKind>(["code"]);

/** One row of the Changes page. Each line is a row, so a long diff mounts only what is on the screen. */
export type ChangeRow =
  | { kind: "progress"; key: string }
  | { kind: "tools"; key: string }
  | { kind: "group"; key: string; id: FileKind; count: number; open: boolean }
  | { kind: "file"; key: string; file: PullRequestFile; open: boolean; seen: boolean }
  | { kind: "line"; key: string; file: PullRequestFile; line: DiffLine }
  | { kind: "thread"; key: string; thread: PullRequestThread }
  | { kind: "ask"; key: string; file: PullRequestFile; line: DiffLine }
  | { kind: "note"; key: string; file: PullRequestFile; line: DiffLine }
  | { kind: "review"; key: string }
  | { kind: "empty"; key: string };

export interface ChangeView {
  groups: ReadonlySet<string>;
  files: ReadonlySet<string>;
  seen: ReadonlySet<string>;
  /** The line that the person touched: the question about it shows under it. */
  line: string | null;
  /** Absent in the row tests, which then keep the rows they already expect. */
  query?: string;
  unresolved?: boolean;
  note?: string | null;
  review?: boolean;
}

const parsed = new WeakMap<PullRequestFile, DiffLine[]>();

function linesOf(file: PullRequestFile): DiffLine[] {
  const known = parsed.get(file);
  if (known) return known;
  const lines = diffLines(file.patch);
  parsed.set(file, lines);
  return lines;
}

export function changeRows(pull: PullRequest, view: ChangeView): ChangeRow[] {
  const rows: ChangeRow[] = [{ kind: "progress", key: "progress" }];
  if (view.query !== undefined) rows.push({ kind: "tools", key: "tools" });
  const needle = view.query?.trim().toLowerCase() ?? "";
  const files = pull.files.filter((file) => {
    if (needle && !file.path.toLowerCase().includes(needle)) return false;
    if (view.unresolved && !(pull.threads ?? []).some((thread) => thread.path === file.path && !thread.resolved))
      return false;
    return true;
  });
  for (const group of fileGroups(files)) {
    const groupOpen = view.groups.has(group.id);
    rows.push({
      kind: "group",
      key: `group:${group.id}`,
      id: group.id,
      count: group.items.length,
      open: groupOpen,
    });
    if (!groupOpen) continue;
    for (const file of group.items) {
      const open = view.files.has(file.path);
      rows.push({ kind: "file", key: `file:${file.path}`, file, open, seen: view.seen.has(file.path) });
      if (!open) continue;
      if (!file.patch) {
        rows.push({ kind: "empty", key: `empty:${file.path}` });
        continue;
      }
      linesOf(file).forEach((line, index) => {
        const key = `line:${file.path}:${index}`;
        rows.push({ kind: "line", key, file, line });
        for (const thread of threadsAt(pull, file.path, line))
          rows.push({ kind: "thread", key: `thread:${thread.id}`, thread });
        if (view.line === key) rows.push({ kind: "ask", key: `ask:${key}`, file, line });
        if (view.note === key && line.number && line.side) rows.push({ kind: "note", key: `note:${key}`, file, line });
      });
    }
  }
  if (view.review) rows.push({ kind: "review", key: "review" });
  return rows;
}

export type ActivityRow = { kind: "event"; key: string; event: PullRequestEvent };

export function activityRows(pull: PullRequest): ActivityRow[] {
  return pullRequestEvents(pull).map((event, index) => ({ kind: "event", key: `event:${index}`, event }));
}

/** The question about one line, as the desktop panel writes it. */
export function lineQuestion(pull: PullRequest, file: PullRequestFile, line: DiffLine, question: string): string {
  return `${pull.url} · ${file.path}#L${line.number}\n\n\`${line.text.trim()}\`\n\n${question}`;
}

export function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}
