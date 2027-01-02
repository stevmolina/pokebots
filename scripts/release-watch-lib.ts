// The decisions of `release-watch.ts`. Pure functions: no network, no files and no clock.
// See docs/RELEASING.md#release-watcher.

export interface Run {
  id: number;
  event: string;
  status: string;
  conclusion: string | null;
  head_sha: string;
  run_attempt: number;
  created_at: string;
  run_started_at?: string;
  html_url: string;
}

export interface Job {
  name: string;
  status: string;
  conclusion: string | null;
}

export type Outcome = "success" | "failure" | "cancelled" | "active";

export type State = "current" | "in progress" | "retrying" | "failed" | "behind" | "stuck";

export interface Row {
  target: string;
  state: State;
  detail: string;
  /** The failed run that a rerun can repair. */
  rerun?: Run;
}

export const ISSUE_LABEL = "release-incomplete";
export const ISSUE_TITLE = "Release incomplete";
/** A push starts its runs in seconds. After this time, a missing run does not start. */
export const START_GRACE_MINUTES = 20;

export function isActive(run: Run): boolean {
  return run.status !== "completed";
}

export function outcomeOf(run: Run): Outcome {
  if (isActive(run)) return "active";
  if (run.conclusion === "success") return "success";
  // `skipped` and `cancelled` delivered nothing, and nothing in them is broken.
  return run.conclusion === "failure" || run.conclusion === "timed_out" ? "failure" : "cancelled";
}

export function minutesSince(time: string, now: number): number {
  return (now - Date.parse(time)) / 60_000;
}

function globPattern(glob: string): RegExp {
  const source = glob
    .split(/(\*\*\/|\*\*|\*)/u)
    .map((part) => {
      if (part === "**/") return "(?:.*/)?";
      if (part === "**") return ".*";
      if (part === "*") return "[^/]*";
      return part.replace(/[.+?^${}()|[\]\\]/gu, "\\$&");
    })
    .join("");
  return new RegExp(`^${source}$`, "u");
}

/** The `paths` or `paths-ignore` list of the `push` trigger of a workflow file. */
export function pushPaths(workflow: string, key: "paths" | "paths-ignore"): string[] {
  const lines = workflow.split("\n");
  const push = lines.indexOf("  push:");
  const found: string[] = [];
  let inList = false;
  for (const line of push < 0 ? [] : lines.slice(push + 1)) {
    if (/^ {0,2}\S/u.test(line)) break;
    if (line.trim() === `${key}:`) inList = true;
    else if (inList) {
      const item = /^\s+- ["']?(.*?)["']?\s*$/u.exec(line)?.[1];
      if (item !== undefined) found.push(item);
      else if (!line.trim().startsWith("#")) inList = false;
    }
  }
  return found;
}

/** As GitHub reads `paths`: the last pattern that matches decides, and `!` excludes. */
export function matchesPaths(file: string, paths: readonly string[]): boolean {
  let included = false;
  for (const path of paths) {
    const exclude = path.startsWith("!");
    if (globPattern(exclude ? path.slice(1) : path).test(file)) included = !exclude;
  }
  return included;
}

export function matchesAllButIgnored(file: string, ignored: readonly string[]): boolean {
  return !ignored.some((path) => globPattern(path).test(file));
}

export interface TargetRun {
  run: Run;
  outcome: Outcome;
}

/**
 * The state of a target from the runs of its workflow.
 *
 * `newer` holds the runs after the commit that the target has, newest first. A cancelled run with a
 * newer run is superseded, so only the newest run that is not cancelled counts.
 */
export function evaluateRuns(input: {
  target: string;
  /** False when no file of this target changed after the published commit. */
  changed: boolean;
  published: string;
  newer: readonly TargetRun[];
  headAgeMinutes: number;
  limitMinutes: number;
  now: number;
}): Row {
  const { target, newer, published } = input;
  const row = (state: State, detail: string, rerun?: Run): Row => ({ target, state, detail, ...(rerun && { rerun }) });
  if (!input.changed) return row("current", `${published}. Nothing to publish after it.`);

  const active = newer.filter((entry) => entry.outcome === "active");
  if (active.length > 0) {
    const age = Math.max(
      ...active.map((entry) => minutesSince(entry.run.run_started_at ?? entry.run.created_at, input.now)),
    );
    const url = active[0]?.run.html_url;
    return age > input.limitMinutes
      ? row("stuck", `A run is not complete after ${Math.round(age)} minutes: ${url}`)
      : row("in progress", `${published}. A newer run works: ${url}`);
  }
  const latest = newer.find((entry) => entry.outcome !== "cancelled") ?? newer[0];
  if (latest?.outcome === "failure") return row("failed", `The run failed: ${latest.run.html_url}`, latest.run);
  if (latest?.outcome === "cancelled") {
    return row("failed", `The run was cancelled and no newer run started: ${latest.run.html_url}`);
  }
  return input.headAgeMinutes < START_GRACE_MINUTES
    ? row("in progress", `${published}. The run for the newest commit did not start yet.`)
    : row("behind", `${published}. No run started for the newer changes.`);
}

/** Jobs of `pokebots-apple-release.yml`. A reusable workflow gives `<caller> / <job>`. */
const APPLE_JOBS = {
  plan: (name: string) => name === "Over the air or native build",
  otaGroup: (name: string) => name.startsWith("Over-the-air update"),
  ota: (name: string, platform: "ios" | "android") =>
    name.startsWith("Over-the-air update") &&
    (!name.includes(" / ") || new RegExp(`\\((${platform}|all),`, "u").test(name)),
  iosBuild: (name: string) =>
    ["iPhone and iPad app", "Record the iPhone build", "Give the build to the beta testers"].includes(name),
  androidStart: (name: string) => name === "Start the Android APK build",
};

/** What a push run of the Apple release did for the iPhone app. The Android jobs do not count. */
export function iosOutcome(run: Run, jobs: readonly Job[]): Outcome {
  const whole = outcomeOf(run);
  if (whole === "success" || jobs.length === 0) return whole;
  const relevant = jobs.filter((job) => APPLE_JOBS.iosBuild(job.name) || APPLE_JOBS.ota(job.name, "ios"));
  if (relevant.some((job) => job.conclusion === "failure" || job.conclusion === "timed_out")) return "failure";
  if (whole === "active") return "active";
  if (relevant.some((job) => job.conclusion === "success")) return "success";
  return whole;
}

export type AndroidLane =
  /** The plan sent this commit over the air. `outcome` is the update job. */
  | { lane: "ota"; outcome: Outcome }
  /** The commit needs a new APK. `start` is the job that starts the build, if the run has it. */
  | { lane: "native"; start: Outcome | "none" };

/**
 * What a push run of the Apple release decided for Android, or null while it did not decide. The
 * update job has the platforms of the plan in its name, so a run with no Android update needs an APK.
 * A plan that failed also needs an APK.
 */
export function androidLane(run: Run, jobs: readonly Job[]): AndroidLane | null {
  const plan = jobs.find((job) => APPLE_JOBS.plan(job.name));
  if (plan?.status !== "completed" || plan.conclusion === "cancelled" || plan.conclusion === "skipped") return null;
  const update = jobs.find((job) => APPLE_JOBS.otaGroup(job.name) && APPLE_JOBS.ota(job.name, "android"));
  const otherUpdate = jobs.find((job) => APPLE_JOBS.otaGroup(job.name));
  if (plan.conclusion === "success") {
    // GitHub adds the job of the update a moment after the plan.
    if (!otherUpdate) return isActive(run) ? null : { lane: "native", start: startOutcome(run, jobs) };
    if (update && update.conclusion !== "skipped") return { lane: "ota", outcome: jobOutcome(update) };
  }
  return { lane: "native", start: startOutcome(run, jobs) };
}

function jobOutcome(job: Job): Outcome {
  if (job.status !== "completed") return "active";
  if (job.conclusion === "success") return "success";
  return job.conclusion === "failure" || job.conclusion === "timed_out" ? "failure" : "cancelled";
}

function startOutcome(run: Run, jobs: readonly Job[]): Outcome | "none" {
  const job = jobs.find((candidate) => APPLE_JOBS.androidStart(candidate.name));
  if (job) return jobOutcome(job);
  // The jobs that wait for the plan start together. With another one and no start job, the run is of a
  // workflow with no start job.
  const planned = jobs.some((candidate) => APPLE_JOBS.iosBuild(candidate.name) || APPLE_JOBS.otaGroup(candidate.name));
  return isActive(run) && !planned ? "active" : "none";
}

export interface AndroidFacts {
  /** The push run that decided last, or null when no run decided. */
  decision: { run: Run; lane: AndroidLane } | null;
  /** A newer push run that did not decide yet. */
  undecided: Run | null;
  /** The commit of the APK on the `android-latest` release. */
  apk: string | null;
  /** True when the APK has the commit of the decision. */
  apkCovers: boolean;
  /** The APK runs, newest first, and whether each has the commit of the decision. */
  builds: readonly { run: Run; covers: boolean }[];
  now: number;
  limitMinutes: number;
}

/** Android compares what `main` needs with the published APK. A green run is not enough. */
export function evaluateAndroid(facts: AndroidFacts): Row {
  const target = "Android";
  const row = (state: State, detail: string, rerun?: Run): Row => ({ target, state, detail, ...(rerun && { rerun }) });
  const published = facts.apk ? `The APK is from ${facts.apk.slice(0, 9)}` : "No APK is published";
  const { decision } = facts;
  if (!decision) {
    if (facts.undecided) return inProgress(facts.undecided, `${published}. The release plan did not run yet.`);
    return row("behind", `${published}. No release run has a plan, so Android is unknown.`);
  }
  const { run, lane } = decision;
  const commit = run.head_sha.slice(0, 9);
  if (lane.lane === "ota") {
    if (lane.outcome === "success") return row("current", `${published}. The update of ${commit} went over the air.`);
    if (lane.outcome === "active") return inProgress(run, `The update of ${commit} goes over the air.`);
    return row("failed", `The over-the-air update of ${commit} failed: ${run.html_url}`, run);
  }
  const covering = facts.builds.filter((build) => build.covers);
  const latest = facts.builds[0];
  if (facts.apkCovers) {
    // A build that published the APK and then failed did not record it, so it gets no updates.
    if (latest?.covers && outcomeOf(latest.run) === "failure") {
      return row("failed", `The APK is published, but the build run failed: ${latest.run.html_url}`, latest.run);
    }
    return row("current", `${published}, which has ${commit}.`);
  }
  const needs = `${published}, and ${commit} needs a new APK`;
  const working = covering.find((build) => isActive(build.run));
  if (working) return inProgress(working.run, `${needs}. A build works.`);
  const finished = covering.find((build) => outcomeOf(build.run) !== "cancelled") ?? covering[0];
  if (finished) {
    const { run: build } = finished;
    return outcomeOf(build) === "failure"
      ? row("failed", `${needs}. The build failed: ${build.html_url}`, build)
      : row("failed", `${needs}. The build run published no APK: ${build.html_url}`);
  }
  // GitHub can list a new run a moment after the request.
  if (lane.start === "active" || lane.start === "success") {
    return inProgress(run, `${needs}. The release run starts the build.`);
  }
  if (lane.start === "failure")
    return row("failed", `${needs}. The job that starts the build failed: ${run.html_url}`, run);
  if (facts.undecided && minutesSince(run.created_at, facts.now) < facts.limitMinutes) {
    return inProgress(facts.undecided, `${needs}. A newer release run decides.`);
  }
  return row("behind", `${needs}. No APK build started.`);

  function inProgress(working: Run, detail: string): Row {
    const age = minutesSince(working.run_started_at ?? working.created_at, facts.now);
    return age > facts.limitMinutes
      ? row("stuck", `${detail} It is not complete after ${Math.round(age)} minutes: ${working.html_url}`)
      : row("in progress", `${detail} ${working.html_url}`);
  }
}

/** The web app has no workflow: Dokploy deploys it. The live service says which commit it runs. */
export function evaluateWeb(input: {
  live: string | null;
  changed: boolean;
  /** The age of the oldest commit with a web change that is not live. */
  waitingMinutes: number;
  limitMinutes: number;
}): Row {
  const target = "Web";
  if (!input.live)
    return { target, state: "failed", detail: "The live service did not give a revision that this repository has." };
  const published = `The live service runs ${input.live.slice(0, 9)}`;
  if (!input.changed) return { target, state: "current", detail: `${published}. Nothing to deploy after it.` };
  return input.waitingMinutes > input.limitMinutes
    ? {
        target,
        state: "behind",
        detail: `${published}. A web change waits ${Math.round(input.waitingMinutes)} minutes. Read the Dokploy deployment.`,
      }
    : { target, state: "in progress", detail: `${published}. Dokploy has a newer change to deploy.` };
}

/**
 * A rerun is safe only for the first attempt of the newest run of a workflow that has no other work.
 * A rerun of an older run can publish old code, and can replace a run that waits in the same group.
 * `runs` are all runs of that workflow, newest first.
 */
export function mayRerun(run: Run, runs: readonly Run[]): boolean {
  return (
    run.run_attempt === 1 &&
    outcomeOf(run) === "failure" &&
    !runs.some(isActive) &&
    runs.find(isNotSkipped)?.id === run.id
  );
}

function isNotSkipped(run: Run): boolean {
  return run.conclusion !== "skipped";
}

/** True when the APK run for `main` is not necessary: a build with this commit works or worked. */
export function hasBuild(builds: readonly { run: Run; covers: boolean }[]): Run | null {
  const build = builds.find((entry) => entry.covers && (isActive(entry.run) || entry.run.conclusion === "success"));
  return build?.run ?? null;
}

const PROBLEMS: readonly State[] = ["failed", "behind", "stuck"];

export function table(rows: readonly Row[]): string {
  return [
    "| Target | State | Detail |",
    "| --- | --- | --- |",
    ...rows.map((row) => `| ${row.target} | ${row.state} | ${row.detail} |`),
  ].join("\n");
}

export interface Issue {
  number: number;
  body: string;
}

export type IssueAction =
  | { action: "none" }
  | { action: "create"; body: string }
  | { action: "update"; number: number; body: string }
  | { action: "close"; number: number; comment: string };

const MARKER = /<!-- release-watcher targets="([^"]*)" -->/u;

export function isWatcherIssue(issue: Issue): boolean {
  return MARKER.test(issue.body);
}

/**
 * One issue for all targets. A target stays in it until it is current again, so a rerun or a build
 * in progress does not close the issue.
 */
export function decideIssue(rows: readonly Row[], existing: Issue | null): IssueAction {
  const tracked = existing ? (MARKER.exec(existing.body)?.[1]?.split(",") ?? []) : [];
  const open = rows.filter(
    (row) => PROBLEMS.includes(row.state) || (tracked.includes(row.target) && row.state !== "current"),
  );
  if (open.length === 0) {
    return existing
      ? { action: "close", number: existing.number, comment: `Every target is current again.\n\n${table(rows)}` }
      : { action: "none" };
  }
  const body = [
    `<!-- release-watcher targets="${open.map((row) => row.target).join(",")}" -->`,
    "`main` is not fully released. The release watcher updates this issue and closes it when every target is current.",
    "",
    table(open),
    "",
    "See [Release watcher](../blob/main/docs/RELEASING.md#release-watcher).",
  ].join("\n");
  if (!existing) return { action: "create", body };
  // A change of only the minutes of a wait is not news.
  const stable = (text: string) => text.replace(/\d+ minutes/gu, "");
  return stable(existing.body) === stable(body)
    ? { action: "none" }
    : { action: "update", number: existing.number, body };
}
