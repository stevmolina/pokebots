import { isDynamicRecord } from "../runtime-values";
import { adminRoute } from "./admin-wire";

export const PULLS_CAPABILITY = "chat-pulls-v1";
/** Review threads, assignees and the extra actions. Older hosts omit it and the new fields. */
export const REVIEW_CAPABILITY = "chat-pulls-review";
export const PULLS_ROUTE = "/v1/chat-pulls";

function invalid(): never {
  throw new Error("Invalid pull request data.");
}
function record(v: unknown) {
  return isDynamicRecord(v) ? v : invalid();
}
function text(v: unknown, max = 65536) {
  return typeof v === "string" && v.length <= max ? v : invalid();
}
function flag(v: unknown) {
  return typeof v === "boolean" ? v : invalid();
}
function count(v: unknown) {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : invalid();
}
function choice<const T extends string>(v: unknown, ...values: T[]): T {
  return values.find((x) => x === v) ?? invalid();
}
function array<T>(v: unknown, read: (item: unknown) => T): T[] {
  return Array.isArray(v) && v.length <= 300 ? v.map(read) : invalid();
}
function optional(v: unknown) {
  return v === null ? null : text(v);
}
export function pullKey(v: unknown) {
  const key = text(v, 151);
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}#)[a-z0-9_.-]{1,100}#[1-9]\d{0,8}$/u.test(key)) invalid();
  return key;
}
function sha(v: unknown) {
  return typeof v === "string" && /^[a-f0-9]{40}$/u.test(v) ? v : invalid();
}
function positive(v: unknown) {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : invalid();
}
function nodeId(v: unknown) {
  return typeof v === "string" && /^[A-Za-z0-9_+=-]{4,200}$/u.test(v) ? v : invalid();
}
function login(v: unknown) {
  const name = text(v, 39).trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/iu.test(name)) invalid();
  return name;
}
/** A file inside the repository. `..`, an absolute path and a blank segment are refused. */
function pullPath(v: unknown) {
  const path = text(v, 512);
  if (
    !path ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("\0") ||
    path.includes("\r") ||
    path.includes("\n")
  )
    invalid();
  if (path.split("/").some((part) => part === "" || part === "." || part === "..")) invalid();
  return path;
}
type PullEdit =
  | { action: "edit"; title: string; body: string; updatedAt: string }
  | { action: "label" | "unlabel" | "request" | "unrequest"; name: string };
export type PullInput =
  | (PullEdit & { key: string })
  | { action: "list" }
  | { action: "summary" | "detail" | "files" | "disable" | "draft" | "ready" | "close" | "reopen"; key: string }
  | { action: "comment"; key: string; body: string }
  | { action: "reply"; key: string; id: number; body: string }
  | { action: "resolve" | "unresolve"; key: string; id: string }
  | { action: "line"; key: string; path: string; line: number; side: "LEFT" | "RIGHT"; body: string; sha: string }
  | { action: "submit"; key: string; event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT"; body: string; sha: string }
  | { action: "assign" | "unassign"; key: string; name: string }
  | { action: "update"; key: string; sha: string }
  | { action: "rerun"; key: string; sha: string; run: number }
  | { action: "merge" | "enable"; key: string; sha: string; method: "squash" | "rebase" | "merge" };
export function decodePullInput(value: unknown): PullInput {
  const v = record(value);
  const action = choice(
    v.action,
    "list",
    "summary",
    "detail",
    "files",
    "merge",
    "enable",
    "disable",
    "comment",
    "edit",
    "label",
    "unlabel",
    "request",
    "unrequest",
    "reply",
    "resolve",
    "unresolve",
    "line",
    "submit",
    "draft",
    "ready",
    "close",
    "reopen",
    "assign",
    "unassign",
    "update",
    "rerun",
  );
  if (action === "list") return { action };
  const key = pullKey(v.key);
  if (action === "edit") {
    const title = text(v.title, 256).trim();
    if (!title || /[\r\n\0]/u.test(title)) invalid();
    return { action, key, title, body: text(v.body, 65536), updatedAt: text(v.updatedAt, 64) || invalid() };
  }
  if (action === "label" || action === "unlabel" || action === "request" || action === "unrequest") {
    const name = text(v.name, 50).trim();
    if (!name || name === "." || name === ".." || /[\r\n\0]/u.test(name)) invalid();
    if ((action === "request" || action === "unrequest") && !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/iu.test(name))
      invalid();
    return { action, key, name };
  }
  if (action === "assign" || action === "unassign") return { action, key, name: login(v.name) };
  if (action === "comment") return { action, key, body: text(v.body, 60000).trim() || invalid() };
  if (action === "reply") return { action, key, id: positive(v.id), body: text(v.body, 60000).trim() || invalid() };
  if (action === "resolve" || action === "unresolve") return { action, key, id: nodeId(v.id) };
  if (action === "line")
    return {
      action,
      key,
      path: pullPath(v.path),
      line: positive(v.line),
      side: choice(v.side, "LEFT", "RIGHT"),
      body: text(v.body, 60000).trim() || invalid(),
      sha: sha(v.sha),
    };
  if (action === "submit") {
    const event = choice(v.event, "APPROVE", "REQUEST_CHANGES", "COMMENT");
    const body = text(v.body, 60000).trim();
    if (!body && event !== "APPROVE") invalid();
    return { action, key, event, body, sha: sha(v.sha) };
  }
  if (action === "merge" || action === "enable")
    return { action, key, sha: sha(v.sha), method: choice(v.method, "merge", "squash", "rebase") };
  if (action === "update") return { action, key, sha: sha(v.sha) };
  if (action === "rerun") return { action, key, sha: sha(v.sha), run: positive(v.run) };
  return { action, key };
}

function decodePull(value: unknown) {
  const p = record(value);
  const repository = text(p.repository, 140),
    number = count(p.number);
  pullKey(`${repository}#${number}`);
  return {
    repository,
    number,
    url: `https://github.com/${repository}/pull/${number}`,
    title: text(p.title),
    state: choice(p.state, "open", "closed", "merged"),
    draft: flag(p.draft),
    author: text(p.author),
    sha: sha(p.sha),
    head: text(p.head),
    base: text(p.base),
    createdAt: text(p.createdAt),
    updatedAt: text(p.updatedAt),
    mergedAt: optional(p.mergedAt),
    mergedBy: optional(p.mergedBy),
    additions: count(p.additions),
    deletions: count(p.deletions),
    changedFiles: count(p.changedFiles),
    mergeable: choice(p.mergeable, "blocked", "clean", "conflicts"),
    autoMerge: flag(p.autoMerge),
    ...(p.reviewers === undefined
      ? {}
      : {
          reviewers: array(p.reviewers, (x) => {
            const r = record(x);
            return {
              name: text(r.name, 256),
              state: choice(r.state, "requested", "approved", "changes", "commented", "dismissed"),
            };
          }),
        }),
    ...(p.assignees === undefined ? {} : { assignees: array(p.assignees, (x) => text(x, 256)) }),
    ...(p.behind === undefined ? {} : { behind: flag(p.behind) }),
    ...(p.threads === undefined
      ? {}
      : {
          threads: array(p.threads, (x) => {
            const thread = record(x);
            return {
              id: nodeId(thread.id),
              path: text(thread.path, 512),
              line: thread.line === null ? null : positive(thread.line),
              side: choice(thread.side, "LEFT", "RIGHT"),
              resolved: flag(thread.resolved),
              outdated: flag(thread.outdated),
              comments: array(thread.comments, (item) => {
                const comment = record(item);
                return {
                  id: positive(comment.id),
                  author: text(comment.author, 256),
                  body: text(comment.body),
                  at: text(comment.at),
                };
              }),
            };
          }),
        }),
    labels: array(p.labels, (x) => text(x)),
    body: text(p.body),
    checks: array(p.checks, (x) => {
      const c = record(x);
      return {
        name: text(c.name),
        state: choice(c.state, "passed", "failed", "running", "skipped", "cancelled"),
        startedAt: optional(c.startedAt),
        completedAt: optional(c.completedAt),
        url: /^https:\/\/github\.com\//u.test(text(c.url)) ? text(c.url) : "",
        ...(c.run === undefined ? {} : { run: positive(c.run) }),
      };
    }),
    files: array(p.files, (x) => {
      const f = record(x);
      return {
        path: text(f.path),
        status: text(f.status),
        additions: count(f.additions),
        deletions: count(f.deletions),
        patch: text(f.patch),
      };
    }),
    commits: array(p.commits, (x) => {
      const c = record(x);
      return { sha: sha(c.sha), title: text(c.title), at: text(c.at) };
    }),
    comments: array(p.comments, (x) => {
      const c = record(x);
      return { author: text(c.author), body: text(c.body), at: text(c.at) };
    }),
  };
}
export function decodePullResult(value: unknown) {
  const v = record(value);
  return {
    write: flag(v.write),
    error:
      v.error === null
        ? null
        : choice(v.error, "offline", "limited", "access", "signin", "changed", "refused", "uncertain"),
    pulls: array(v.pulls, decodePull),
  };
}
export type PullResult = ReturnType<typeof decodePullResult>;
export const PULLS_CODEC = adminRoute(decodePullInput, decodePullResult);
