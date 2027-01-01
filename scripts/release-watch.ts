// Says if each target of `main` is published, and starts the Android APK build.
// See docs/RELEASING.md#release-watcher. The workflows run it with Node and no dependencies.
//
//   node scripts/release-watch.ts watch [--dry-run]
//       writes the state of each target, reruns a failed run once and keeps one issue;
//       `--dry-run` is read-only and says what it would do (the `Release watcher` workflow)
//   node scripts/release-watch.ts android [--dry-run]
//       starts `Pokebots Android APK` on `main`, unless a build with this commit works or worked
//       (the `Pokebots Apple release` workflow)
//
// Environment: GH_TOKEN, GITHUB_REPOSITORY, and GITHUB_SHA for `android`. GITHUB_API_URL and
// RELEASE_WATCH_WEB_URL replace the services, for the E2E script.
import { appendFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  androidLane,
  decideIssue,
  evaluateAndroid,
  evaluateRuns,
  evaluateWeb,
  hasBuild,
  ISSUE_LABEL,
  ISSUE_TITLE,
  type Issue,
  iosOutcome,
  isActive,
  isWatcherIssue,
  type Job,
  matchesAllButIgnored,
  matchesPaths,
  mayRerun,
  minutesSince,
  outcomeOf,
  pushPaths,
  type Row,
  type Run,
  START_GRACE_MINUTES,
  table,
} from "./release-watch-lib.ts";

const ROOT = resolve(import.meta.dirname, "..");
const APK_WORKFLOW = "pokebots-android-apk.yml";
const APPLE_WORKFLOW = "pokebots-apple-release.yml";
const WEB_URL = "https://api.pokebots.xyz/health/ready";
/** The Dokploy watch paths of the account service. Keep in step with docs/pokebots-dokploy.md. */
const WEB_PATHS = [
  "apps/auth-api/**",
  "apps/site-router/src/**",
  ...["i18n", "ui", "contracts", "team-client", "brand", "telemetry", "user-errors", "logging"].map(
    (name) => `packages/${name}/**`,
  ),
  "src/renderer/src/**",
  "src/renderer/stories/**",
  "scripts/web-stylesheet.ts",
  "scripts/tailwind-property-fallback.ts",
  "resources/agent-import/**",
  "CHANGELOG.md",
  "apps/mobile/CHANGELOG.md",
  "docker/auth-api.Dockerfile*",
  "patches/**",
  "bun.lock",
  "bunfig.toml",
  "package.json",
  "tsconfig*.json",
];
/**
 * The longest normal wait, in minutes. Real runs: server image 5, Mac build 10, web 10, iPhone 40 and
 * Android 25. A mobile run also waits for the run before it.
 */
const LIMITS = { server: 90, mac: 90, ui: 90, web: 45, ios: 150, android: 120 };

const repository = process.env.GITHUB_REPOSITORY ?? "stevmolina/pokebots";
const apiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";

type Body = Record<string, string | string[]>;

async function api<T>(path: string, method = "GET", body?: Body): Promise<T> {
  const response = await fetch(`${apiUrl}/repos/${repository}${path}`, {
    method,
    headers: {
      ...(process.env.GH_TOKEN && { Authorization: `Bearer ${process.env.GH_TOKEN}` }),
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${method} ${path}.`);
  const text = await response.text();
  const data: T = text ? JSON.parse(text) : null;
  return data;
}

/** The runs of a workflow on `main` of this repository, newest first. */
async function runsOf(workflow: string, events: readonly string[]): Promise<Run[]> {
  const { workflow_runs: runs } = await api<{
    workflow_runs: (Run & { head_repository?: { full_name: string } | null })[];
  }>(`/actions/workflows/${workflow}/runs?branch=main&per_page=50`);
  // A pull request of a fork can also have a branch named `main`.
  return runs.filter((run) => events.includes(run.event) && run.head_repository?.full_name === repository);
}

async function jobsOf(run: Run): Promise<Job[]> {
  return (await api<{ jobs: Job[] }>(`/actions/runs/${run.id}/jobs?filter=latest&per_page=100`)).jobs;
}

interface Comparison {
  status: "ahead" | "behind" | "identical" | "diverged";
  files?: { filename: string; previous_filename?: string }[];
  commits: { sha: string; commit: { committer: { date: string } } }[];
}

const comparisons = new Map<string, Promise<Comparison>>();
function compare(base: string, head: string): Promise<Comparison> {
  const key = `${base}...${head}`;
  const found = comparisons.get(key) ?? api<Comparison>(`/compare/${key}`);
  comparisons.set(key, found);
  return found;
}

/** True when `commit` has `needed`: it is the same commit or a later one. */
async function covers(needed: string, commit: string): Promise<boolean> {
  if (needed === commit) return true;
  const { status } = await compare(needed, commit);
  return status === "ahead" || status === "identical";
}

/** True when a commit after `base` changes a file of the target. */
async function changedSince(base: string, head: string, matches: (file: string) => boolean): Promise<boolean> {
  const { status, files = [] } = await compare(base, head);
  if (status === "identical" || status === "behind") return false;
  // GitHub lists at most 300 files.
  return files.length >= 300 || files.some((file) => matches(file.filename) || matches(file.previous_filename ?? ""));
}

async function buildsWith(needed: string, runs: readonly Run[]) {
  const builds: { run: Run; covers: boolean }[] = [];
  // Older runs cannot change the answer, and each needs a comparison.
  for (const run of runs.slice(0, 6)) builds.push({ run, covers: await covers(needed, run.head_sha) });
  return builds;
}

interface Head {
  sha: string;
  ageMinutes: number;
  now: number;
}

function workflowText(file: string): string {
  return readFileSync(join(ROOT, ".github", "workflows", file), "utf8");
}

/** A workflow that publishes each push of `main`, except for the paths that it ignores or lists. */
async function watchWorkflow(input: {
  target: string;
  runs: Run[];
  matches: (file: string) => boolean;
  limitMinutes: number;
  head: Head;
}): Promise<Row> {
  const { target, runs, head } = input;
  const success = runs.findIndex((run) => outcomeOf(run) === "success");
  const published = runs[success];
  return evaluateRuns({
    target,
    changed: published ? await changedSince(published.head_sha, head.sha, input.matches) : true,
    published: published ? `Published ${published.head_sha.slice(0, 9)}` : "No successful run is in the newest runs",
    newer: (success < 0 ? runs : runs.slice(0, success)).map((run) => ({ run, outcome: outcomeOf(run) })),
    headAgeMinutes: head.ageMinutes,
    limitMinutes: input.limitMinutes,
    now: head.now,
  });
}

async function iosRow(runs: Run[], head: Head, matches: (file: string) => boolean): Promise<Row> {
  const newer: { run: Run; outcome: ReturnType<typeof outcomeOf> }[] = [];
  let published: string | null = null;
  for (const run of runs.slice(0, 10)) {
    const outcome = outcomeOf(run) === "success" ? "success" : iosOutcome(run, await jobsOf(run));
    if (outcome === "success") {
      published = run.head_sha;
      break;
    }
    newer.push({ run, outcome });
  }
  // A build that a person started also publishes. Its tag has the commit.
  const tags = await api<{ ref: string; object: { sha: string } }[]>("/git/matching-refs/tags/mobile-build/ios/");
  const buildNumber = (ref: string) => Number(ref.split("/").at(-2));
  const tag = tags.toSorted((a, b) => buildNumber(b.ref) - buildNumber(a.ref))[0]?.object.sha;
  if (tag && (!published || (tag !== published && (await covers(published, tag))))) published = tag;
  const after: typeof newer = [];
  for (const entry of newer) {
    if (!published || !(await covers(entry.run.head_sha, published))) after.push(entry);
  }
  return evaluateRuns({
    target: "iOS",
    changed: published ? await changedSince(published, head.sha, matches) : true,
    published: published ? `Published ${published.slice(0, 9)}` : "No successful release is in the newest runs",
    newer: after,
    headAgeMinutes: head.ageMinutes,
    limitMinutes: LIMITS.ios,
    now: head.now,
  });
}

async function androidRow(runs: Run[], apkRuns: Run[], head: Head, matches: (file: string) => boolean): Promise<Row> {
  let decision: { run: Run; lane: NonNullable<ReturnType<typeof androidLane>> } | null = null;
  let undecided: Run | null = null;
  for (const run of runs.slice(0, 10)) {
    const lane = androidLane(run, await jobsOf(run));
    if (lane) {
      decision = { run, lane };
      break;
    }
    if (isActive(run)) undecided ??= run;
  }
  // Only "no such release" means no APK. Another error stops the watch, with no false report.
  const release = await api<{ body: string }>("/releases/tags/android-latest").catch((error: Error) => {
    if (error.message.includes("answered 404")) return null;
    throw error;
  });
  const apk = /from commit ([0-9a-f]{40})/u.exec(release?.body ?? "")?.[1] ?? null;
  const row = evaluateAndroid({
    decision,
    undecided,
    apk,
    apkCovers: decision && apk ? await covers(decision.run.head_sha, apk) : false,
    builds: decision?.lane.lane === "native" ? await buildsWith(decision.run.head_sha, apkRuns) : [],
    now: head.now,
    limitMinutes: LIMITS.android,
  });
  // Changes after the decision with no newer release run never get a plan.
  if (
    row.state === "current" &&
    decision &&
    !undecided &&
    head.ageMinutes >= START_GRACE_MINUTES &&
    runs[0]?.id === decision.run.id &&
    (await changedSince(decision.run.head_sha, head.sha, matches))
  ) {
    return { target: "Android", state: "behind", detail: "No release run started for the newer mobile changes." };
  }
  return row;
}

async function webRow(head: Head): Promise<Row> {
  const live = await fetch(process.env.RELEASE_WATCH_WEB_URL ?? WEB_URL, { signal: AbortSignal.timeout(20_000) })
    .then(async (response) => {
      const body: { revision?: string } = await response.json();
      return body.revision ?? "";
    })
    .then((revision) => (/^[0-9a-f]{40}$/u.test(revision) ? revision : null))
    .catch(() => null);
  const matches = (file: string) => matchesPaths(file, WEB_PATHS);
  // GitHub cannot compare a revision that is not a commit of this repository.
  const changed = live ? await changedSince(live, head.sha, matches).catch(() => null) : false;
  if (changed === null) return evaluateWeb({ live: null, changed: false, waitingMinutes: 0, limitMinutes: LIMITS.web });
  let waitingMinutes = 0;
  if (live && changed) {
    const { commits } = await compare(live, head.sha);
    // The oldest commit that changes the web. After 20 commits, its age is near enough.
    for (const [index, commit] of commits.entries()) {
      if (index < 20) {
        const { files = [] } = await api<Pick<Comparison, "files">>(`/commits/${commit.sha}`);
        if (!files.some((file) => matches(file.filename))) continue;
      }
      waitingMinutes = minutesSince(commit.commit.committer.date, head.now);
      break;
    }
  }
  return evaluateWeb({ live, changed, waitingMinutes, limitMinutes: LIMITS.web });
}

function summarize(text: string): void {
  process.stdout.write(`${text}\n`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${text}\n`);
}

async function watch(dryRun: boolean): Promise<void> {
  const commit = await api<{ sha: string; commit: { committer: { date: string } } }>("/commits/main");
  const now = Date.now();
  const head: Head = { sha: commit.sha, ageMinutes: minutesSince(commit.commit.committer.date, now), now };
  const [server, mac, ui, apple, apk] = await Promise.all([
    runsOf("server-image.yml", ["push"]),
    runsOf("pokebots-mac-build.yml", ["push", "workflow_dispatch"]),
    runsOf("update-manifest.yml", ["push", "workflow_dispatch"]),
    runsOf(APPLE_WORKFLOW, ["push"]),
    runsOf(APK_WORKFLOW, ["workflow_dispatch"]),
  ]);
  const ignoredBy = (file: string) => {
    const ignored = pushPaths(workflowText(file), "paths-ignore");
    return (path: string) => path !== "" && matchesAllButIgnored(path, ignored);
  };
  const mobilePaths = pushPaths(workflowText(APPLE_WORKFLOW), "paths");
  const mobile = (file: string) => matchesPaths(file, mobilePaths);

  const rows = [
    await webRow(head),
    await watchWorkflow({
      target: "Server image",
      runs: server,
      matches: ignoredBy("server-image.yml"),
      limitMinutes: LIMITS.server,
      head,
    }),
    await watchWorkflow({
      target: "Mac build",
      runs: mac,
      matches: ignoredBy("pokebots-mac-build.yml"),
      limitMinutes: LIMITS.mac,
      head,
    }),
    await watchWorkflow({
      target: "Mac UI update",
      runs: ui,
      matches: (file) => file !== "",
      limitMinutes: LIMITS.ui,
      head,
    }),
    await iosRow(apple, head, mobile),
    await androidRow(apple, apk, head, mobile),
  ];

  const workflows = [server, mac, ui, apple, apk];
  const notes: string[] = [];
  for (const row of rows) {
    const run = row.rerun;
    const runs = run && workflows.find((list) => list.some((entry) => entry.id === run.id));
    if (!run || !runs || !mayRerun(run, runs)) continue;
    if (dryRun) {
      notes.push(`Would rerun the failed jobs of ${run.html_url}`);
    } else {
      try {
        await api(`/actions/runs/${run.id}/rerun-failed-jobs`, "POST");
      } catch (error) {
        notes.push(
          `The rerun of ${run.html_url} did not start: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
    }
    // Two targets can name one run.
    for (const other of rows.filter((entry) => entry.rerun?.id === run.id)) {
      other.state = "retrying";
      other.detail = `The failed jobs run one more time: ${run.html_url}`;
      delete other.rerun;
    }
  }

  summarize(
    [
      `## Release state of \`main\` at ${head.sha.slice(0, 9)}`,
      "",
      table(rows),
      "",
      "Current means published, not installed: Web is the revision that the live service gives, the server image is on GHCR, the Mac build is a workflow artifact, the Mac UI update is on the update service, iOS is an over-the-air update or an upload to TestFlight, and Android is an over-the-air update or the APK on `android-latest`.",
    ].join("\n"),
  );

  const issues = await api<(Issue & { pull_request?: object })[]>(
    `/issues?state=open&labels=${ISSUE_LABEL}&per_page=100&sort=created&direction=asc`,
  );
  const existing = issues.find((issue) => !issue.pull_request && isWatcherIssue({ ...issue, body: issue.body ?? "" }));
  const action = decideIssue(rows, existing ?? null);
  if (dryRun) {
    notes.push(`Issue: would ${action.action === "none" ? "change nothing" : action.action}.`);
    if (action.action === "create") notes.push("", action.body);
  } else if (action.action === "create") {
    // The label exists after the first time: 422.
    await api("/labels", "POST", { name: ISSUE_LABEL, color: "b60205" }).catch(() => null);
    await api("/issues", "POST", { title: ISSUE_TITLE, body: action.body, labels: [ISSUE_LABEL] });
    notes.push("Issue: created.");
  } else if (action.action === "update") {
    await api(`/issues/${action.number}`, "PATCH", { body: action.body });
    notes.push(`Issue: updated #${action.number}.`);
  } else if (action.action === "close") {
    await api(`/issues/${action.number}/comments`, "POST", { body: action.comment });
    await api(`/issues/${action.number}`, "PATCH", { state: "closed", state_reason: "completed" });
    notes.push(`Issue: closed #${action.number}.`);
  }
  if (notes.length > 0) summarize(["", ...notes].join("\n"));
}

async function startAndroid(dryRun: boolean): Promise<void> {
  const sha = process.env.GITHUB_SHA;
  if (!sha) throw new Error("Set GITHUB_SHA to the commit that needs the APK.");
  // The plan failed, so it is not known that Android can get this commit over the air.
  if (process.env.PLAN_RESULT === "failure") {
    process.stdout.write("::warning title=Android::The release plan failed. Android gets a new APK to be safe.\n");
  }
  // When the list cannot be read, a build too many is better than none.
  const build = await runsOf(APK_WORKFLOW, ["workflow_dispatch"])
    .then(async (runs) => hasBuild(await buildsWith(sha, runs)))
    .catch(() => null);
  if (build) {
    summarize(`Android: no new build. ${build.html_url} has ${sha.slice(0, 9)}.`);
    return;
  }
  // Not a `workflow_call`: the build number of an APK is the run number of its own workflow.
  if (!dryRun) await api(`/actions/workflows/${APK_WORKFLOW}/dispatches`, "POST", { ref: "main" });
  summarize(`Android: ${dryRun ? "would start" : "started"} the APK build for ${sha.slice(0, 9)}.`);
}

const [command, ...options] = process.argv.slice(2);
const dryRun = options.includes("--dry-run");
if (command === "watch") await watch(dryRun);
else if (command === "android") await startAndroid(dryRun);
else {
  process.stderr.write("Give a command: watch or android.\n");
  process.exitCode = 2;
}
