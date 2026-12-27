// Runs `CodingGitHubReader` against a local HTTP server that answers as the GitHub API does, with a
// fake clock and a fake `gh` command. Checks each pull request state, the combined checks and reviews,
// the cache and the budgets, rate limits, bad answers and timeouts, the deployment proof, that only
// GET is sent and that the token is never written out. With a signed-in `gh` it also reads two real
// pull requests (optional checks, read only).
// Run: bun scripts/coding-github-e2e.ts. Report: .openbot-build/coding-github-e2e/report.json.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { CodingGitHubReader, type CodingGitHubReaderOptions } from "../src/main/coding-github";
import { GitHubPullRequestStates } from "../src/main/thread-auto-archive";

const OUT = resolve(import.meta.dirname, "../.openbot-build/coding-github-e2e");
const TOKEN = "ghu_secretfixturetoken0123456789";
const HEAD = "a".repeat(40);
const MERGE = "b".repeat(40);
const started = Date.now();

// The checks run in a child process, so this process sees all that the reader writes.
if (!process.env.CODING_GITHUB_E2E_CHILD) {
  const child = Bun.spawn([process.execPath, import.meta.path], {
    env: { ...process.env, CODING_GITHUB_E2E_CHILD: "1", OPENBOT_LOG_LEVEL: "debug" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  process.stdout.write(out);
  process.stderr.write(err);
  const report = JSON.parse(await readFile(join(OUT, "report.json"), "utf8"));
  const output = `${out}${err}`;
  // The debug line of a failed read shows that the log output is in the captured text.
  const clean = output.includes("Could not read from GitHub.") && !output.includes(TOKEN);
  report.checks.push({ name: "the token is never written out", ok: clean });
  report.ok &&= clean && code === 0;
  report.durationMs = Date.now() - started;
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${clean ? "ok  " : "FAIL"} the token is never written out\n`);
  process.stdout.write(`${report.ok ? "passed" : "FAILED"} in ${report.durationMs} ms\n`);
  process.exit(report.ok ? 0 : 1);
}

type Handler = (url: URL) => Response | Promise<Response>;
let routes = new Map<string, Handler>();
const requests: { method: string; path: string; authorization: string | null }[] = [];
const server = Bun.serve({
  port: 0,
  idleTimeout: 5,
  fetch: (request) => {
    const url = new URL(request.url);
    requests.push({
      method: request.method,
      path: url.pathname + url.search,
      authorization: request.headers.get("authorization"),
    });
    return routes.get(url.pathname)?.(url) ?? Response.json({ message: "Not Found" }, { status: 404 });
  },
});
const base = `http://localhost:${server.port}`;
const toServer: NonNullable<CodingGitHubReaderOptions["fetch"]> = (input, init) =>
  fetch(String(input).replace("https://api.github.com", base), init);

const checks: { name: string; ok: boolean; error?: string }[] = [];
async function check(name: string, run: () => Promise<void>): Promise<void> {
  routes = new Map();
  requests.length = 0;
  try {
    await run();
    checks.push({ name, ok: true });
  } catch (error) {
    checks.push({ name, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

let clock = 1_000_000;
function reader(options: Partial<CodingGitHubReaderOptions> = {}): CodingGitHubReader {
  const created = new CodingGitHubReader({
    connectionToken: () => Effect.succeed(TOKEN),
    fetch: toServer,
    ghPath: null,
    now: () => clock,
    ...options,
  });
  created.beginSweep();
  return created;
}
const ref = (number: number) => ({ owner: "acme", repo: "widgets", number });
const read = (github: CodingGitHubReader, number: number) => Effect.runPromise(github.pullRequest(ref(number)));
const deployed = (github: CodingGitHubReader, url: string | null, sha = MERGE) =>
  Effect.runPromise(github.deployed(ref(1), sha, url));

const REPO = "/repos/acme/widgets";
const json = (path: string, body: unknown, status = 200, headers: Record<string, string> = {}) =>
  routes.set(`${REPO}${path}`, () => Response.json(body, { status, headers }));
function pull(number: number, extra: object = {}): void {
  json(`/pulls/${number}`, {
    state: "open",
    draft: false,
    merged: false,
    merged_at: null,
    merge_commit_sha: MERGE,
    auto_merge: null,
    mergeable_state: "clean",
    base: { ref: "main", repo: { default_branch: "main" } },
    head: { ref: "feature", sha: HEAD },
    ...extra,
  });
}
const run = (conclusion: string | null, status = "completed") => ({ status, conclusion });
function commit(runs: unknown[], statuses: { state: string }[] = [], state = "pending"): void {
  json(`/commits/${HEAD}/check-runs`, { total_count: runs.length, check_runs: runs });
  json(`/commits/${HEAD}/status`, { state, statuses, total_count: statuses.length });
}
const review = (login: string, state: string) => ({ user: { login }, state });
const reviews = (number: number, list: unknown[]) => json(`/pulls/${number}/reviews`, list);

await check("an open pull request maps every field", async () => {
  pull(1, { auto_merge: { merge_method: "squash" }, draft: true });
  commit([run("success")]);
  reviews(1, [review("sam", "APPROVED")]);
  assert.deepEqual(await read(reader(), 1), {
    state: "open",
    draft: true,
    baseRef: "main",
    defaultBranch: "main",
    headRef: "feature",
    headSha: HEAD,
    mergeSha: null,
    mergedAt: null,
    autoMerge: true,
    merge: "clean",
    checks: "passed",
    review: "approved",
  });
});

await check("merged and closed read one path and no checks", async () => {
  pull(1, { state: "closed", merged: true, merged_at: "2026-12-01T10:00:00Z" });
  pull(2, { state: "closed" });
  const github = reader();
  const merged = await read(github, 1);
  assert.equal(merged.state, "merged");
  assert.equal(merged.mergeSha, MERGE);
  assert.equal(merged.mergedAt, Date.parse("2026-12-01T10:00:00Z"));
  const closed = await read(github, 2);
  assert.equal(closed.state, "closed");
  assert.equal(closed.mergeSha, null);
  assert.equal(closed.mergedAt, null);
  assert.equal(requests.length, 2);
});

await check("mergeable_state in fewer words", async () => {
  const expected = {
    dirty: "conflict",
    blocked: "blocked",
    clean: "clean",
    unstable: "clean",
    has_hooks: "clean",
    behind: "clean",
    draft: "unknown",
    unknown: "unknown",
  };
  commit([]);
  const github = reader();
  let number = 0;
  for (const [state, merge] of Object.entries(expected)) {
    pull(++number, { mergeable_state: state });
    reviews(number, []);
    assert.equal((await read(github, number)).merge, merge, state);
  }
});

await check("check runs and commit statuses combine", async () => {
  pull(1);
  reviews(1, []);
  const result = async () => (await read(reader(), 1)).checks;
  for (const conclusion of ["failure", "timed_out", "cancelled", "action_required", "startup_failure"]) {
    commit([run("success"), run(conclusion), run(null, "queued")]);
    assert.equal(await result(), "failed", conclusion);
  }
  commit([run("success"), run(null, "in_progress")]);
  assert.equal(await result(), "pending");
  commit([run("skipped"), run("neutral")]);
  assert.equal(await result(), "passed");
  commit([]);
  assert.equal(await result(), "none");
  commit([], [{ state: "success" }], "success");
  assert.equal(await result(), "passed");
  commit([run("success")], [{ state: "pending" }], "pending");
  assert.equal(await result(), "pending");
  commit([run("success")], [{ state: "error" }], "failure");
  assert.equal(await result(), "failed");
  json(`/commits/${HEAD}/status`, { message: "boom" }, 500);
  assert.equal(await result(), "unknown");
  json(`/commits/${HEAD}/check-runs`, { total_count: 1, check_runs: [run("failure")] });
  assert.equal(await result(), "failed", "a known failure beats an unreadable status");
});

await check("check runs follow at most 3 pages", async () => {
  pull(1);
  reviews(1, []);
  commit([]);
  let total = 3;
  let last = "success";
  routes.set(`${REPO}/commits/${HEAD}/check-runs`, (url) =>
    Response.json({
      total_count: total,
      check_runs: [run(url.searchParams.get("page") === "3" ? last : "success")],
    }),
  );
  assert.equal((await read(reader(), 1)).checks, "passed");
  last = "failure";
  assert.equal((await read(reader(), 1)).checks, "failed");
  last = "success";
  total = 9;
  requests.length = 0;
  assert.equal((await read(reader(), 1)).checks, "unknown", "more pages than the limit");
  assert.equal(requests.filter((request) => request.path.includes("check-runs")).length, 3);
});

await check("a failed check of an unstable pull request does not block", async () => {
  pull(1, { mergeable_state: "unstable" });
  commit([run("failure")]);
  reviews(1, []);
  assert.equal((await read(reader(), 1)).checks, "passed");
});

await check("reviews give one decision", async () => {
  commit([run("success")]);
  const result = async (list: unknown[], mergeable = "clean") => {
    pull(1, { mergeable_state: mergeable });
    reviews(1, list);
    return (await read(reader(), 1)).review;
  };
  assert.equal(await result([review("a", "APPROVED"), review("b", "CHANGES_REQUESTED")]), "changes-requested");
  assert.equal(await result([review("a", "CHANGES_REQUESTED"), review("a", "APPROVED")]), "approved");
  assert.equal(await result([review("a", "CHANGES_REQUESTED"), review("a", "COMMENTED")]), "changes-requested");
  assert.equal(await result([review("a", "APPROVED"), review("a", "DISMISSED")]), "none");
  assert.equal(await result([], "blocked"), "required");
  assert.equal(await result([], "clean"), "none");
  commit([run(null, "queued")]);
  assert.equal(await result([], "blocked"), "none");
  routes.set(`${REPO}/pulls/1/reviews`, (url) =>
    Response.json(
      url.searchParams.get("page") === "1"
        ? Array.from({ length: 100 }, () => review("a", "APPROVED"))
        : [review("b", "CHANGES_REQUESTED")],
    ),
  );
  assert.equal((await read(reader(), 1)).review, "changes-requested", "second page");
  json("/pulls/1/reviews", {}, 500);
  assert.equal((await read(reader(), 1)).review, "unknown");
});

await check("cache: merged stays, open 45 s, closed and unknown 60 s, key without case", async () => {
  pull(1, { state: "closed", merged: true, merged_at: "2026-12-01T10:00:00Z" });
  pull(2);
  pull(3, { state: "closed" });
  commit([]);
  reviews(2, []);
  const github = reader();
  const count = async (number: number, after: number) => {
    clock += after;
    requests.length = 0;
    github.beginSweep();
    await read(github, number);
    return requests.length;
  };
  for (const number of [1, 2, 3, 4]) await count(number, 0);
  assert.equal(await count(2, 44_000), 0);
  assert.ok((await count(2, 1_000)) > 0);
  await count(3, 60_000);
  await count(4, 0);
  assert.equal(await count(3, 59_000), 0);
  assert.equal(await count(4, 0), 0);
  assert.equal(await count(3, 1_000), 1);
  assert.equal(await count(4, 0), 1);
  assert.equal(await count(1, 24 * 3_600_000), 0);
  requests.length = 0;
  const other = await Effect.runPromise(github.pullRequest({ owner: "ACME", repo: "Widgets", number: 1 }));
  assert.equal(other.state, "merged");
  assert.equal(requests.length, 0);
});

await check("a sweep has 60 calls, then the last known value or unknown", async () => {
  for (let number = 1; number <= 62; number += 1) pull(number, { state: "closed" });
  const github = reader();
  for (let number = 1; number <= 60; number += 1) await read(github, number);
  assert.equal(requests.length, 60);
  assert.equal((await read(github, 61)).state, "unknown");
  clock += 61_000;
  assert.equal((await read(github, 1)).state, "closed");
  assert.equal(requests.length, 60);
  github.beginSweep();
  assert.equal((await read(github, 61)).state, "closed");
});

await check("a budget that ends inside one pull request keeps the earlier answer", async () => {
  pull(1);
  commit([run("success")]);
  reviews(1, [review("a", "APPROVED")]);
  for (let number = 2; number <= 59; number += 1) pull(number, { state: "closed" });
  const github = reader();
  const first = await read(github, 1);
  clock += 45_000;
  github.beginSweep();
  for (let number = 2; number <= 59; number += 1) await read(github, number);
  assert.deepEqual(await read(github, 1), { ...first, limited: true });
});

await check("without a sign-in the budget is small", async () => {
  for (let number = 1; number <= 9; number += 1) pull(number, { state: "closed" });
  const github = reader({ connectionToken: () => Effect.succeed(null) });
  for (let number = 1; number <= 8; number += 1) assert.equal((await read(github, number)).state, "closed");
  const ninth = await read(github, 9);
  assert.equal(ninth.state, "unknown");
  assert.equal(ninth.limited, true, "the budget says nothing about GitHub");
  assert.equal(await deployed(github, null), "limited");
  assert.equal(requests.length, 8);
  assert.ok(requests.every((request) => request.authorization === null));
});

await check("a rate limit stops the sweep and keeps the last known value", async () => {
  for (const [status, headers] of [
    [429, {}],
    [403, { "x-ratelimit-remaining": "0" }],
    [403, { "retry-after": "60" }],
  ] as const) {
    pull(1, { state: "closed" });
    pull(3, { state: "closed" });
    const github = reader();
    await read(github, 1);
    json("/pulls/2", { message: "API rate limit exceeded" }, status, headers);
    assert.equal((await read(github, 2)).state, "unknown");
    requests.length = 0;
    clock += 60_000;
    assert.equal((await read(github, 1)).state, "closed");
    assert.equal((await read(github, 3)).state, "unknown");
    assert.equal(requests.length, 0, String(status));
  }
});

await check("a 403 for one path does not stop the sweep", async () => {
  pull(1);
  reviews(1, []);
  commit([]);
  json(`/commits/${HEAD}/check-runs`, { message: "Resource not accessible by integration" }, 403);
  pull(2, { state: "closed" });
  const github = reader();
  assert.equal((await read(github, 1)).checks, "unknown");
  assert.equal((await read(github, 2)).state, "closed");
});

await check("bad answers never throw", async () => {
  routes.set(`${REPO}/pulls/1`, () => new Response("<html>", { headers: { "content-type": "application/json" } }));
  json("/pulls/2", { message: "boom" }, 500);
  json("/pulls/3", [1, 2]);
  json("/pulls/4", { state: "odd" });
  const github = reader();
  for (const number of [1, 2, 3, 4, 5]) assert.equal((await read(github, number)).state, "unknown", String(number));
  const refused = reader({ fetch: () => Promise.reject(new TypeError(`no network for ${TOKEN}`)) });
  assert.equal((await read(refused, 1)).state, "unknown");
  const dots = await Effect.runPromise(github.pullRequest({ owner: "acme", repo: "..", number: 1 }));
  assert.equal(dots.state, "unknown");
});

await check("a slow answer times out", async () => {
  routes.set(`${REPO}/pulls/1`, async () => {
    await Bun.sleep(1_000);
    return Response.json({ state: "open" });
  });
  const before = Date.now();
  assert.equal((await read(reader({ timeoutMs: 100 }), 1)).state, "unknown");
  assert.ok(Date.now() - before < 900);
});

await check("a deployment needs a success of a lasting environment", async () => {
  const list = (items: unknown[]) => json("/deployments", items);
  const statuses = (id: number, state: string) => json(`/deployments/${id}/statuses`, [{ state }]);
  const result = () => deployed(reader(), null);
  list([]);
  assert.equal(await result(), "no");
  list([{ id: 1, environment: "production" }]);
  statuses(1, "success");
  assert.equal(await result(), "yes");
  assert.ok(requests.some((request) => request.path === `${REPO}/deployments?sha=${MERGE}&per_page=20`));
  list([
    { id: 2, environment: "production" },
    { id: 1, environment: "production" },
  ]);
  statuses(2, "failure");
  assert.equal(await result(), "no", "only the newest of an environment");
  json("/deployments/2/statuses", [{ state: "inactive" }, { state: "success" }, { state: "in_progress" }]);
  assert.equal(await result(), "yes", "a newer deployment replaced it");
  json("/deployments/2/statuses", [{ state: "inactive" }, { state: "failure" }]);
  assert.equal(await result(), "no", "it was never live");
  list([
    { id: 1, environment: "Preview – web" },
    { id: 1, environment: "pr-7", transient_environment: true },
  ]);
  assert.equal(await result(), "no", "preview and transient");
  list([{ id: 3, environment: "production" }]);
  assert.equal(await result(), "unknown", "unreadable statuses");
  json("/deployments", {}, 500);
  assert.equal(await result(), "unknown");
  requests.length = 0;
  assert.equal(await deployed(reader(), null, "abc123"), "unknown");
  assert.equal(requests.length, 0, "a short sha reads nothing");
});

await check("a deployment proof by an Actions run of the same repository", async () => {
  const url = "https://github.com/Acme/widgets/actions/runs/77/job/5";
  const answer = (extra: object) =>
    json("/actions/runs/77", { status: "completed", conclusion: "success", head_sha: MERGE, name: "Deploy", ...extra });
  json("/deployments", []);
  answer({});
  const github = reader();
  assert.equal(await deployed(github, url), "yes");
  assert.equal(requests.length, 1);
  clock += 3_600_000;
  assert.equal(await deployed(github, null), "yes", "a proof stays");
  assert.equal(requests.length, 1);
  for (const extra of [
    { status: "in_progress" },
    { conclusion: "failure" },
    { head_sha: HEAD },
    { name: "Lint" },
    { name: "Release notes check" },
    { name: "Deploy (dry run)" },
    { name: "Deploy preview" },
    { name: "Test deploy script" },
    { name: "Release", path: ".github/workflows/release-lint.yml" },
  ]) {
    answer(extra);
    assert.equal(await deployed(reader(), url), "no", JSON.stringify(extra));
  }
  for (const name of ["Test and deploy", "Build, lint and deploy", "Check & Deploy"]) {
    answer({ name, path: ".github/workflows/ci-test.yml" });
    assert.equal(await deployed(reader(), url), "yes", name);
  }
  answer({});
  for (const other of [
    "https://github.com/acme/other/actions/runs/77",
    "https://example.com/acme/widgets/actions/runs/77",
    "http://github.com/acme/widgets/actions/runs/77",
    "https://github.com/acme/widgets/actions/runs/77x",
    "not a url",
  ]) {
    requests.length = 0;
    assert.equal(await deployed(reader(), other), "no", other);
    assert.ok(!requests.some((request) => request.path.includes("/actions/")), other);
  }
  json("/actions/runs/77", {}, 500);
  assert.equal(await deployed(reader(), url), "unknown");
  json("/actions/runs/77", {}, 404);
  assert.equal(await deployed(reader(), url), "no");
});

const temp = await mkdtemp(join(tmpdir(), "coding-github-"));
const ghLog = join(temp, "gh.log");
const fakeGh = join(temp, "gh");
await writeFile(
  fakeGh,
  `#!${process.execPath}
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify(args) + "\\n");
const response = await fetch(${JSON.stringify(base)} + "/" + args[1]);
if (response.ok) console.log(await response.text());
else {
  console.error("gh: failed (HTTP " + response.status + ")");
  process.exit(1);
}
`,
);
await chmod(fakeGh, 0o755);

await check("gh reads with no connection token, and a 404 keeps it on", async () => {
  pull(2, { state: "closed" });
  const github = reader({ connectionToken: () => Effect.succeed(null), ghPath: fakeGh });
  assert.equal((await read(github, 1)).state, "unknown");
  assert.equal((await read(github, 2)).state, "closed");
  const calls = (await readFile(ghLog, "utf8")).trim().split("\n");
  assert.deepEqual(JSON.parse(calls.at(-1) ?? "[]"), ["api", "repos/acme/widgets/pulls/2"]);
  assert.equal(requests.length, 2, "no anonymous call");
});

await check("a gh that is signed out falls back to the public API for 1 hour", async () => {
  pull(1, { state: "closed" });
  pull(2, { state: "closed" });
  pull(3, { state: "closed" });
  let signedOut = true;
  routes.set(`${REPO}/pulls/1`, () => {
    const status = signedOut ? 401 : 200;
    signedOut = false;
    return Response.json({ state: "closed" }, { status });
  });
  await writeFile(ghLog, "");
  const github = reader({ connectionToken: () => Effect.succeed(null), ghPath: fakeGh });
  const ghCalls = async () => (await readFile(ghLog, "utf8")).split("\n").filter(Boolean).length;
  assert.equal((await read(github, 1)).state, "closed");
  assert.equal((await read(github, 2)).state, "closed");
  assert.equal(await ghCalls(), 1);
  clock += 3_600_000;
  await read(github, 3);
  assert.equal(await ghCalls(), 2);
});

await check("another gh failure stops gh for one sweep only", async () => {
  pull(1, { state: "closed" });
  pull(2, { state: "closed" });
  pull(3, { state: "closed" });
  let broken = true;
  routes.set(`${REPO}/pulls/1`, () => {
    const status = broken ? 502 : 200;
    broken = false;
    return Response.json({ state: "closed" }, { status });
  });
  await writeFile(ghLog, "");
  const github = reader({ connectionToken: () => Effect.succeed(null), ghPath: fakeGh });
  const ghCalls = async () => (await readFile(ghLog, "utf8")).split("\n").filter(Boolean).length;
  assert.equal((await read(github, 1)).state, "closed", "the public API answers");
  await read(github, 2);
  assert.equal(await ghCalls(), 1);
  github.beginSweep();
  await read(github, 3);
  assert.equal(await ghCalls(), 2);

  const missing = reader({ connectionToken: () => Effect.succeed(null), ghPath: join(temp, "no-gh") });
  assert.equal((await read(missing, 2)).state, "closed");
});

await check("the automatic archive still stops at any 403", async () => {
  json("/pulls/1", { message: "Forbidden" }, 403);
  pull(2, { state: "closed" });
  const states = new GitHubPullRequestStates({
    connectionToken: () => Effect.succeed(TOKEN),
    fetch: toServer,
    ghPath: null,
  });
  states.beginSweep();
  assert.equal((await Effect.runPromise(states.details(ref(1)))).state, "unknown");
  assert.equal((await Effect.runPromise(states.details(ref(2)))).state, "unknown");
  assert.equal(requests.length, 1);
});

const methods = new Set<string>();
await check("only GET leaves, the token goes in the header only", async () => {
  const github = reader({
    fetch: (input, init) => {
      methods.add(init?.method ?? "GET");
      return toServer(input, init);
    },
  });
  pull(1);
  commit([run("success")]);
  reviews(1, []);
  json("/deployments", [{ id: 1, environment: "production" }]);
  json("/deployments/1/statuses", [{ state: "success" }]);
  await read(github, 1);
  await deployed(github, "https://github.com/acme/widgets/actions/runs/1");
  assert.equal(requests.length, 7);
  assert.deepEqual([...methods], ["GET"]);
  assert.ok(requests.every((request) => request.method === "GET" && request.authorization === `Bearer ${TOKEN}`));
  assert.ok(requests.every((request) => !request.path.includes(TOKEN)));
  const calls = (await readFile(ghLog, "utf8")).split("\n").filter(Boolean);
  assert.ok(calls.every((line) => /^\["api","repos\/[^"]+"\]$/.test(line)));
});

const optional: { name: string; ok: boolean; outcome: unknown }[] = [];
// Reads the real GitHub, so it runs only on request and never decides the result.
let signedIn = false;
if (process.argv.includes("--live"))
  try {
    execFileSync("gh", ["auth", "status"], { stdio: "ignore" });
    signedIn = true;
  } catch {
    // No signed-in `gh` on this machine.
  }
if (signedIn) {
  const live = new CodingGitHubReader({ connectionToken: () => Effect.succeed(null) });
  live.beginSweep();
  for (const [number, state] of [
    [782, "merged"],
    [784, "open"],
  ] as const) {
    const status = await Effect.runPromise(live.pullRequest({ owner: "stevmolina", repo: "pokebots", number }));
    optional.push({
      name: `live PR ${number} is ${state}`,
      ok: status.state === state && (number !== 782 || status.baseRef === "main"),
      outcome: status,
    });
  }
}

server.stop(true);
await rm(temp, { recursive: true, force: true });
const failed = checks.filter((result) => !result.ok);
await mkdir(OUT, { recursive: true });
await writeFile(
  join(OUT, "report.json"),
  `${JSON.stringify({ ok: failed.length === 0, durationMs: Date.now() - started, checks, optional }, null, 2)}\n`,
);
for (const result of checks)
  process.stdout.write(`${result.ok ? "ok  " : "FAIL"} ${result.name}${result.error ? `: ${result.error}` : ""}\n`);
for (const result of optional)
  process.stdout.write(`${result.ok ? "ok  " : "FAIL"} (optional) ${result.name} ${JSON.stringify(result.outcome)}\n`);
process.exit(failed.length === 0 ? 0 : 1);
