// Runs `release-watch.ts` as the workflows run it, against a local GitHub API and web service.
// Writes .openbot-build/release-watch-e2e/report.json.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "..");
const REPOSITORY = "stevmolina/pokebots";
const MOBILE = "apps/mobile/src/app.tsx";
const SERVER = "src/backend/server.ts";
const DOCS = "docs/notes.md";

interface FakeRun {
  id: number;
  workflow: string;
  event: string;
  status: string;
  conclusion: string | null;
  head_sha: string;
  run_attempt: number;
  created_at: string;
  html_url: string;
  head_repository: { full_name: string };
}

interface World {
  /** The files of each commit of `main`, oldest first. The age is in minutes. */
  commits: { sha: string; files: string[]; age: number }[];
  runs: FakeRun[];
  jobs: Record<number, { name: string; status: string; conclusion: string | null }[]>;
  apk: string;
  live: string;
  issues: { number: number; body: string; state: string }[];
  writes: string[];
}

const sha = (index: number) => String(index).padStart(40, "a");
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

let nextRun = 1;
function addRun(world: World, workflow: string, commit: number, state = "success", changes: Partial<FakeRun> = {}) {
  const id = nextRun++;
  const active = state === "in_progress" || state === "queued";
  const entry: FakeRun = {
    id,
    workflow,
    event: workflow === "pokebots-android-apk.yml" ? "workflow_dispatch" : "push",
    status: active ? state : "completed",
    conclusion: active ? null : state,
    head_sha: sha(commit),
    run_attempt: 1,
    created_at: ago(world.commits[commit]?.age ?? 0),
    html_url: `https://example.invalid/runs/${id}`,
    head_repository: { full_name: REPOSITORY },
    ...changes,
  };
  world.runs.unshift(entry);
  return entry;
}

const job = (name: string, conclusion: string | null = "success") => ({
  name,
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
});

/** A push run of the Apple release. `over` is the platforms of the over-the-air update. */
function addRelease(world: World, commit: number, over: "all" | "ios" | "none", start: string | null = "success") {
  const entry = addRun(world, "pokebots-apple-release.yml", commit);
  world.jobs[entry.id] = [
    job("Over the air or native build"),
    over === "none"
      ? job("Over-the-air update", "skipped")
      : job(`Over-the-air update / publish (${over}, production)`),
    job("iPhone and iPad app", over === "none" ? "success" : "skipped"),
    ...(over === "all" || start === null ? [] : [job("Start the Android APK build", start)]),
  ];
  return entry;
}

/** One merge with mobile and server changes, and each target published. */
function healthy(): World {
  const world: World = {
    commits: [{ sha: sha(0), files: [MOBILE, SERVER], age: 300 }],
    runs: [],
    jobs: {},
    apk: sha(0),
    live: sha(0),
    issues: [],
    writes: [],
  };
  for (const workflow of ["server-image.yml", "pokebots-mac-build.yml", "update-manifest.yml"]) {
    addRun(world, workflow, 0);
  }
  addRelease(world, 0, "all");
  return world;
}

function merge(world: World, files: string[], age = 60): number {
  const index = world.commits.length;
  world.commits.push({ sha: sha(index), files, age });
  return index;
}

/** The workflows that a merge of `files` starts, all successful. */
function publishAll(world: World, commit: number) {
  for (const workflow of ["server-image.yml", "pokebots-mac-build.yml", "update-manifest.yml"]) {
    addRun(world, workflow, commit);
  }
  world.live = sha(commit);
}

function reply(world: World, method: string, url: URL, body: string): string {
  return JSON.stringify(respond(world, method, url, body));
}

function respond(world: World, method: string, url: URL, body: string) {
  const path = url.pathname.replace(`/repos/${REPOSITORY}`, "");
  const index = (ref: string) => world.commits.findIndex((commit) => commit.sha === ref);
  const date = (commit: { age: number }) => ({ commit: { committer: { date: ago(commit.age) } } });
  if (url.pathname === "/health") return { revision: world.live };
  if (method !== "GET") {
    world.writes.push(`${method} ${path} ${body}`);
    const input = body ? JSON.parse(body) : {};
    if (path === "/issues") world.issues.push({ number: world.issues.length + 1, body: input.body, state: "open" });
    const edited = /^\/issues\/(\d+)$/u.exec(path);
    const issue = edited && world.issues.find((entry) => entry.number === Number(edited[1]));
    if (issue) Object.assign(issue, input);
    return {};
  }
  if (path === "/commits/main") {
    const head = world.commits.at(-1);
    return head && { sha: head.sha, ...date(head) };
  }
  if (path.startsWith("/commits/")) {
    return { files: world.commits[index(path.slice(9))]?.files.map((filename) => ({ filename })) };
  }
  const compared = /^\/compare\/(\w+)\.\.\.(\w+)$/u.exec(path);
  if (compared) {
    const [base, head] = [index(compared[1] ?? ""), index(compared[2] ?? "")];
    const between = world.commits.slice(base + 1, head + 1);
    return {
      status: base === head ? "identical" : base < head ? "ahead" : "behind",
      files: between.flatMap((commit) => commit.files.map((filename) => ({ filename }))),
      commits: between.map((commit) => ({ sha: commit.sha, ...date(commit) })),
    };
  }
  const workflow = /^\/actions\/workflows\/([\w.-]+)\/runs$/u.exec(path)?.[1];
  if (workflow) return { workflow_runs: world.runs.filter((entry) => entry.workflow === workflow) };
  const jobs = /^\/actions\/runs\/(\d+)\/jobs$/u.exec(path)?.[1];
  if (jobs) return { jobs: world.jobs[Number(jobs)] ?? [] };
  if (path === "/releases/tags/android-latest") return { body: `Version 1, build 601, from commit ${world.apk}.` };
  if (path === "/git/matching-refs/tags/mobile-build/ios/") return [];
  if (path === "/issues") return world.issues.filter((issue) => issue.state === "open");
  throw new Error(`The fake GitHub has no ${method} ${path}.`);
}

let current = healthy();
const server = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => {
    body += chunk;
  });
  request.on("end", () => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      response.end(reply(current, request.method ?? "GET", url, body));
    } catch (error) {
      response.statusCode = 404;
      response.end(String(error));
    }
  });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
if (!address || typeof address === "string") throw new Error("The fake GitHub has no port.");
const origin = `http://127.0.0.1:${address.port}`;

async function script(world: World, args: string[], env: Record<string, string> = {}): Promise<string> {
  current = world;
  world.writes = [];
  const { stdout } = await run("node", [join(ROOT, "scripts", "release-watch.ts"), ...args], {
    env: {
      PATH: process.env.PATH,
      GITHUB_API_URL: origin,
      GITHUB_REPOSITORY: REPOSITORY,
      RELEASE_WATCH_WEB_URL: `${origin}/health`,
      ...env,
    },
  });
  return stdout;
}

const stateOf = (output: string, target: string) =>
  new RegExp(`^\\| ${target} \\| ([^|]+) \\|`, "mu").exec(output)?.[1]?.trim();

const checks: { name: string; passed: boolean; detail: string }[] = [];
function check(name: string, passed: boolean, detail: unknown) {
  checks.push({ name, passed, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
}

async function expectState(name: string, world: World, expected: Record<string, string>, writes: RegExp[] = []) {
  const output = await script(world, ["watch"]);
  const wrong = Object.entries(expected).filter(([target, state]) => stateOf(output, target) !== state);
  const written = world.writes.filter((write) => !write.startsWith("POST /labels"));
  const passed =
    wrong.length === 0 &&
    written.length === writes.length &&
    writes.every((pattern, index) => pattern.test(written[index] ?? ""));
  check(name, passed, passed ? "" : { wrong, written, output });
}

const allCurrent = {
  Web: "current",
  "Server image": "current",
  "Mac build": "current",
  "Mac UI update": "current",
  iOS: "current",
  Android: "current",
};

await expectState("every target published", healthy(), allCurrent);

{
  // Run 52794100329: iOS went over the air, Android needed a new APK, nothing started, all green.
  const world = healthy();
  const commit = merge(world, [MOBILE]);
  publishAll(world, commit);
  addRelease(world, commit, "ios", null);
  await expectState("Dec 30: a green run with no APK is behind", world, { iOS: "current", Android: "behind" }, [
    /^POST \/issues .*Android \| behind/u,
  ]);
  await expectState("the same problem makes no second issue", world, { Android: "behind" });
  world.apk = sha(commit);
  await expectState("recovery closes the issue with a comment", world, allCurrent, [
    /^POST \/issues\/1\/comments .*current again/u,
    /^PATCH \/issues\/1 .*"closed"/u,
  ]);
}

{
  const world = healthy();
  const commit = merge(world, [MOBILE]);
  publishAll(world, commit);
  addRelease(world, commit, "all");
  await expectState("over the air only needs no APK", world, allCurrent);
}

{
  const world = healthy();
  const first = merge(world, [MOBILE], 50);
  publishAll(world, first);
  addRelease(world, first, "ios");
  addRun(world, "pokebots-android-apk.yml", first, "in_progress");
  const second = merge(world, [MOBILE], 20);
  publishAll(world, second);
  const started = await script(world, ["android"], { GITHUB_SHA: sha(second) });
  check(
    "a build of an older commit does not stop a newer build",
    world.writes.length === 1 && /dispatches \{"ref":"main"\}/u.test(world.writes[0] ?? ""),
    { writes: world.writes, started },
  );
  addRelease(world, second, "ios");
  addRun(world, "pokebots-android-apk.yml", second, "queued");
  await script(world, ["android"], { GITHUB_SHA: sha(second) });
  check("a build of the same commit waits: no second build", world.writes.length === 0, world.writes);
  await script(world, ["android"], { GITHUB_SHA: sha(first) });
  check("a build of a newer commit waits: no second build", world.writes.length === 0, world.writes);
  await expectState("a build in progress is not a problem", world, { Android: "in progress" });
}

{
  const world = healthy();
  const commit = merge(world, [MOBILE]);
  publishAll(world, commit);
  addRelease(world, commit, "ios", "failure");
  const output = await script(world, ["android"], { GITHUB_SHA: sha(commit), PLAN_RESULT: "failure" });
  check("a failed plan builds and warns", output.includes("::warning") && world.writes.length === 1, output);
}

{
  const world = healthy();
  const first = merge(world, [SERVER], 40);
  addRun(world, "server-image.yml", first, "cancelled");
  const second = merge(world, [SERVER], 30);
  publishAll(world, second);
  await expectState("a superseded run is not a failure", world, allCurrent);
  // The UI update has no path filter, so only it runs.
  addRun(world, "update-manifest.yml", merge(world, [DOCS], 25));
  world.live = sha(second);
  await expectState("a commit that the paths exclude needs nothing", world, allCurrent);
}

{
  const world = healthy();
  const commit = merge(world, [SERVER]);
  publishAll(world, commit);
  world.runs = world.runs.filter((entry) => !(entry.workflow === "server-image.yml" && entry.head_sha === sha(commit)));
  await expectState("a run that never started is behind", world, { "Server image": "behind" }, [/^POST \/issues /u]);
}

{
  const world = healthy();
  const commit = merge(world, [SERVER]);
  publishAll(world, commit);
  const failed = world.runs.find((entry) => entry.workflow === "server-image.yml" && entry.head_sha === sha(commit));
  if (!failed) throw new Error("No server image run.");
  failed.conclusion = "failure";
  await expectState("a first failure reruns once, with no issue", world, { "Server image": "retrying" }, [
    new RegExp(`^POST /actions/runs/${failed.id}/rerun-failed-jobs`, "u"),
  ]);
  failed.run_attempt = 2;
  await expectState("a second failure makes one issue and no rerun", world, { "Server image": "failed" }, [
    /^POST \/issues /u,
  ]);
  const next = merge(world, [SERVER], 5);
  addRun(world, "server-image.yml", next, "in_progress");
  await expectState("a run in progress keeps the issue open", world, { "Server image": "in progress" }, [
    /^PATCH \/issues\/1 .*in progress/u,
  ]);
  publishAll(world, next);
  await expectState("a new green run closes the issue", world, { "Server image": "current" }, [
    /^POST \/issues\/1\/comments/u,
    /^PATCH \/issues\/1 .*"closed"/u,
  ]);
}

{
  const world = healthy();
  const first = merge(world, [SERVER], 40);
  addRun(world, "server-image.yml", first, "failure");
  const second = merge(world, [SERVER], 30);
  publishAll(world, second);
  world.runs = world.runs.filter((entry) => !(entry.workflow === "server-image.yml" && entry.head_sha === sha(second)));
  addRun(world, "server-image.yml", second, "queued");
  await expectState("no rerun of an old run while a newer run waits", world, { "Server image": "in progress" });
}

{
  const world = healthy();
  const commit = merge(world, [MOBILE], 400);
  publishAll(world, commit);
  addRelease(world, commit, "ios");
  addRun(world, "pokebots-android-apk.yml", commit, "in_progress");
  await expectState("a run that hangs is stuck", world, { Android: "stuck" }, [/^POST \/issues /u]);
}

{
  const world = healthy();
  const commit = merge(world, [MOBILE]);
  publishAll(world, commit);
  addRelease(world, commit, "ios");
  const build = addRun(world, "pokebots-android-apk.yml", commit, "failure");
  await expectState("a failed APK build reruns once", world, { Android: "retrying" }, [
    new RegExp(`^POST /actions/runs/${build.id}/rerun-failed-jobs`, "u"),
  ]);
  const output = await script(world, ["watch", "--dry-run"]);
  check("a dry run writes nothing", world.writes.length === 0 && output.includes("Would rerun"), world.writes);
}

server.close();
const report = join(ROOT, ".openbot-build", "release-watch-e2e");
mkdirSync(report, { recursive: true });
writeFileSync(join(report, "report.json"), `${JSON.stringify({ checks }, null, 2)}\n`);
for (const entry of checks) process.stdout.write(`${entry.passed ? "ok  " : "FAIL"} ${entry.name}\n`);
const failed = checks.filter((entry) => !entry.passed);
for (const entry of failed) process.stderr.write(`\n${entry.name}: ${entry.detail}\n`);
process.stdout.write(`${checks.length - failed.length}/${checks.length} checks passed.\n`);
process.exitCode = failed.length === 0 ? 0 : 1;
