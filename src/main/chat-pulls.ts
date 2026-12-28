import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  decodePullInput,
  decodePullResult,
  type PullInput,
  type PullResult,
  pullKey,
} from "@pokebots/contracts/team-protocol/pulls-v1";
import { Effect } from "effect";
import { GitHubApi, type GitHubApiAnswer, type GitHubApiOptions, type GitHubMutationBody } from "./github-api";

type Pull = PullResult["pulls"][number];
type Failure = NonNullable<PullResult["error"]>;
class Problem extends Error {
  constructor(readonly reason: Failure) {
    super(reason);
  }
}
function reason(e: unknown): Failure {
  return e instanceof Problem ? e.reason : "offline";
}
function object(v: unknown) {
  if (!isDynamicRecord(v)) throw new Problem("offline");
  return v;
}
function rows(v: unknown) {
  if (!Array.isArray(v)) throw new Problem("offline");
  return v.map(object);
}
function string(v: unknown) {
  return typeof v === "string" ? v.slice(0, 65536) : "";
}
function body(answer: GitHubApiAnswer, write = false) {
  if (answer.ok) return answer.body;
  if (answer.limited) throw new Problem("limited");
  if (answer.status === 401) throw new Problem("signin");
  if (answer.status === 403 || answer.status === 404) throw new Problem("access");
  if (answer.status === 409) throw new Problem("changed");
  if (!answer.status || answer.status >= 500) throw new Problem(write ? "uncertain" : "offline");
  throw new Problem("refused");
}
function checkState(result: unknown) {
  switch (result) {
    case "success":
      return "passed";
    case "neutral":
    case "skipped":
      return "skipped";
    case "cancelled":
      return "cancelled";
    case null:
    case "pending":
      return "running";
    default:
      return "failed";
  }
}
function reviewers(p: ReturnType<typeof object>, reviews: unknown) {
  const states = new Map<string, string>();
  for (const review of rows(reviews)) {
    if (!review.user) continue;
    const name = string(object(review.user).login);
    switch (review.state) {
      case "APPROVED":
        states.set(name, "approved");
        break;
      case "CHANGES_REQUESTED":
        states.set(name, "changes");
        break;
      case "DISMISSED":
        states.set(name, "dismissed");
        break;
      case "COMMENTED":
        if (!states.has(name)) states.set(name, "commented");
        break;
    }
  }
  for (const user of rows(p.requested_reviewers ?? [])) states.set(string(user.login), "requested");
  for (const team of rows(p.requested_teams ?? [])) states.set(`@${string(team.slug)}`, "requested");
  return [...states].map(([name, state]) => ({ name, state }));
}
export interface PullAccess {
  owner: boolean;
  write: boolean;
  visible: (agentId: string) => boolean;
}
export class ChatPulls {
  readonly #api: GitHubApi;
  readonly #public: GitHubApi;
  readonly #reads = new Map<string, { until: number; value: Promise<unknown> }>();
  #until = 0;
  #budget = 0;
  constructor(
    options: GitHubApiOptions,
    readonly known: (owner: boolean, visible: PullAccess["visible"], requested?: string) => Map<string, boolean>,
  ) {
    this.#public = new GitHubApi({
      ...options,
      connectionToken: () => Effect.succeed(null),
      ghPath: null,
      keepAccessOnRefusal: true,
    });
    this.#api = new GitHubApi({ ...options, keepAccessOnRefusal: true });
  }
  // Events only expire existing entries. They never authorize a read or start a request.
  invalidate(event: unknown) {
    if (!isDynamicRecord(event) || !isDynamicRecord(event.repository)) return;
    const name = string(event.repository.full_name).toLowerCase();
    if (!name) return;
    const prefix = `repos/${name}/`;
    for (const key of this.#reads.keys())
      if (key.startsWith(prefix) || key.startsWith(`public:${prefix}`)) this.#reads.delete(key);
  }
  async run(raw: PullInput, access: PullAccess): Promise<PullResult> {
    const input = decodePullInput(raw);
    const { write } = access;
    const result: PullResult = { write, pulls: [], error: null };
    try {
      const keys = this.known(access.owner, access.visible, input.action === "list" ? undefined : input.key);
      if (input.action === "list") {
        const list = [...keys.keys()].slice(0, 20);
        for (let i = 0; i < list.length; i += 4) {
          const pulls = await Promise.all(
            list.slice(i, i + 4).map((key) =>
              this.#read(key, "list", keys.get(key) === true).catch((e) => {
                result.error = reason(e);
                return null;
              }),
            ),
          );
          for (const pull of pulls) if (pull) result.pulls.push(pull);
        }
      } else {
        if (!keys.has(input.key)) throw new Problem("access");
        if (input.action === "summary")
          result.pulls.push(await this.#read(input.key, "list", keys.get(input.key) === true));
        else if (input.action === "detail" || input.action === "files")
          result.pulls.push(await this.#read(input.key, input.action, keys.get(input.key) === true));
        else {
          if (!write) throw new Problem("access");
          if (!keys.get(input.key)) await this.#read(input.key, "list", false);
          this.#reads.clear();
          try {
            await this.#change(input);
          } finally {
            this.#reads.clear();
          }
        }
      }
    } catch (e) {
      result.error = reason(e);
    }
    return result;
  }
  #get(path: string, trusted = true) {
    const cacheKey = trusted ? path : `public:${path}`;
    const api = trusted ? this.#api : this.#public;
    const now = Date.now();
    const cached = this.#reads.get(cacheKey);
    if (cached && cached.until > now) return cached.value;
    if (now >= this.#until) {
      this.#api.beginSweep(60, 8);
      this.#public.beginSweep(8, 8);
      this.#until = now + 60000;
      this.#budget = 60;
    }
    if (this.#budget-- <= 0 || api.signedInBudget <= 0) throw new Problem("limited");
    const value = Effect.runPromise(api.get(path, { maxBuffer: 8 * 1024 * 1024 })).then((answer) => body(answer));
    if (this.#reads.size >= 100) this.#reads.delete(this.#reads.keys().next().value ?? "");
    this.#reads.set(cacheKey, { until: now + 20000, value });
    return value;
  }
  async #read(key: string, mode: "list" | "detail" | "files", trusted: boolean): Promise<Pull> {
    const get = (path: string) => this.#get(path, trusted);
    const [repository, id] = pullKey(key).split("#");
    const root = `repos/${repository}`,
      path = `${root}/pulls/${id}`;
    const p = object(await get(path));
    const head = object(p.head),
      sha = string(head.sha);
    if (!/^[a-f0-9]{40}$/u.test(sha)) throw new Problem("offline");
    const detail = mode !== "list";
    const [checks, commits, comments, files, reviews] = await Promise.all([
      // A card and the list need the checks too: without them a failed or running pull request reads as blocked.
      // A public read has a small shared budget, so it gets them when the panel opens.
      detail || (trusted && p.state === "open")
        ? get(`${root}/commits/${sha}/check-runs?per_page=100`)
        : { check_runs: [] },
      detail ? get(`${path}/commits?per_page=100`) : [],
      detail ? get(`${root}/issues/${id}/comments?per_page=100`) : [],
      mode === "files" ? get(`${path}/files?per_page=100`) : [],
      detail ? get(`${path}/reviews?per_page=100`) : [],
    ]);
    let left = 400000;
    const clipped = (v: unknown) => {
      const s = string(v).slice(0, left);
      left -= s.length;
      return s;
    };
    const pull = decodePullResult({
      write: false,
      error: null,
      pulls: [
        {
          repository,
          number: Number(id),
          title: p.title,
          state: p.merged ? "merged" : p.state,
          draft: p.draft ?? false,
          author: object(p.user).login,
          sha,
          head: head.ref,
          base: object(p.base).ref,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
          mergedAt: p.merged_at ?? null,
          mergedBy: p.merged_by ? object(p.merged_by).login : null,
          additions: p.additions,
          deletions: p.deletions,
          changedFiles: p.changed_files,
          mergeable: p.mergeable === false ? "conflicts" : p.mergeable_state === "clean" ? "clean" : "blocked",
          autoMerge: !!p.auto_merge,
          ...(detail ? { reviewers: reviewers(p, reviews) } : {}),
          labels: rows(p.labels).map((l) => l.name),
          body: detail ? string(p.body) : "",
          checks: rows(object(checks).check_runs).map((c) => ({
            name: c.name,
            state: checkState(c.conclusion),
            startedAt: c.started_at,
            completedAt: c.completed_at,
            url: c.html_url,
          })),
          files: rows(files).map((f) => ({
            path: f.filename,
            status: f.status,
            additions: f.additions,
            deletions: f.deletions,
            patch: clipped(f.patch),
          })),
          commits: rows(commits).map((c) => {
            const commit = object(c.commit);
            return { sha: c.sha, title: string(commit.message).split("\n")[0], at: object(commit.author).date };
          }),
          comments: rows(comments).map((c) => ({
            author: object(c.user).login,
            body: clipped(c.body),
            at: c.created_at,
          })),
        },
      ],
    }).pulls[0];
    if (!pull) throw new Problem("offline");
    return pull;
  }
  async #change(input: Exclude<PullInput, { action: "list" }>) {
    const [repo, id] = pullKey(input.key).split("#");
    const path = `repos/${repo}/pulls/${id}`;
    const send = async (url: string, method: "POST" | "PUT" | "PATCH" | "DELETE", payload: GitHubMutationBody) =>
      body(await Effect.runPromise(this.#api.mutate(url, method, payload)), true);
    if (input.action === "comment") {
      await send(`repos/${repo}/issues/${id}/comments`, "POST", { body: input.body });
      return;
    }
    const p = object(await this.#get(path));
    if (p.state !== "open" || p.merged || ("sha" in input && object(p.head).sha !== input.sha))
      throw new Problem("changed");
    if (input.action === "edit") {
      if (input.updatedAt !== p.updated_at) throw new Problem("changed");
      await send(path, "PATCH", { title: input.title, body: input.body });
      return;
    }
    if (input.action === "label" || input.action === "unlabel") {
      const labels = `repos/${repo}/issues/${id}/labels`;
      if (input.action === "label") await send(labels, "POST", { labels: [input.name] });
      else await send(`${labels}/${encodeURIComponent(input.name)}`, "DELETE", {});
      return;
    }
    if (input.action === "request" || input.action === "unrequest") {
      await send(`${path}/requested_reviewers`, input.action === "request" ? "POST" : "DELETE", {
        reviewers: [input.name],
      });
      return;
    }
    if (input.action === "merge") {
      const result = await send(`${path}/merge`, "PUT", { sha: input.sha, merge_method: input.method });
      if (!object(result).merged) throw new Problem("refused");
      return;
    }
    if (input.action !== "enable" && input.action !== "disable") throw new Problem("refused");
    if (typeof p.node_id !== "string") throw new Problem("refused");
    const enable = input.action === "enable";
    const name = enable ? "enable" : "disable";
    const result = await send("graphql", "POST", {
      query: `mutation($input:${enable ? "Enable" : "Disable"}PullRequestAutoMergeInput!){${name}PullRequestAutoMerge(input:$input){pullRequest{id}}}`,
      variables: {
        input: {
          pullRequestId: p.node_id,
          ...(input.action === "enable" ? { expectedHeadOid: input.sha, mergeMethod: input.method.toUpperCase() } : {}),
        },
      },
    });
    if (object(result).errors || !object(result).data) throw new Problem("refused");
  }
}
