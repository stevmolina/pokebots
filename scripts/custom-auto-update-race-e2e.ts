// Replays the 2026-11-24 auto-update incident on a temporary launchd job, never the real one.
//
// On that day a scheduled run was building when an agent ran `custom-auto-update-setup.sh --run-now`.
// Setup unloaded the job (which stopped the build) and loaded it again; the load failed while
// launchd still tore the old service down, so the job stayed unloaded for about 20 hours and the
// status stayed "building". This test checks each part of the fix:
//
//   1. `--run-now` during a run does not reload the job and does not stop the build.
//   2. A plist change during a run is not applied; with no run, it is applied.
//   3. A refused bootstrap is tried again, and a load that never works exits 1 with an error.
//   4. `--status` exits 3 when the job is not loaded.
//   5. A run that finds "building" from a dead run says so and starts again.
//   6. The app's job reader shows "Updates are off" for an unloaded or silent job, and its Retry
//      loads the job again.
//   7. The real job script and the real job reader of the app, with a stand-in launchctl, ps, ditto,
//      codesign and app: an install that the user asks for does not wait for busy agents, an automatic
//      one waits for all work and for nobody at the Mac, a file transfer holds both, and a silent app
//      needs a normal exit. A busy app starts one retry when it can restart.
//   8. The same job ends its wait when the new app writes its start marker, keeps an app that writes
//      none but runs at the limit, and restores the previous app when the new one closes.
//   9. An approval that no run took is kicked again, and reads as "restart required" only after those
//      kicks failed and a launchd interval passed.
//
// Parts 7 to 9 run on Linux and macOS. The rest needs launchd (macOS): a temporary job runs a fake build that
// uses the real job script's lock, status and recovery functions.
// `bun run test:mac-update-job`. Writes .openbot-build/custom-auto-update-race-e2e/report.json.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsUpdateJob } from "../src/main/pokebots-update-job";
import type { RestartReadiness } from "../src/main/update-readiness";

const repo = resolve(import.meta.dirname, "..");
const out = join(repo, ".openbot-build", "custom-auto-update-race-e2e");
const setupScript = join(repo, "scripts", "custom-auto-update-setup.sh");
const jobScript = join(repo, "scripts", "custom-auto-update.sh");

const mac = process.platform === "darwin";
const label = `app.pokebots.autoupdate-e2e-${process.pid}`;
const domain = `gui/${userInfo().uid}`;
const service = `${domain}/${label}`;
const root = mkdtempSync(join(tmpdir(), "pokebots-autoupdate-e2e-"));
const state = join(root, "state");
const agentsDir = join(root, "agents");
const plist = join(agentsDir, `${label}.plist`);
const fakeBin = join(root, "fake-bin");
mkdirSync(fakeBin, { recursive: true });

// The fake build: the real job's lock, heartbeat, recovery and status, then a sleep in place of a build.
const realJobCopy = join(root, "real-job.sh");
writeFileSync(realJobCopy, readFileSync(jobScript));
const fakeJob = join(root, "fake-job.sh");
writeFileSync(
  fakeJob,
  `#!/bin/bash
state="$(cd "$(dirname "$0")/.." && pwd)"
source "${realJobCopy}"
mkdir -p "$state"
touch "$state/last-check"
exec >>"$state/update.log" 2>&1
take_lock || exit 0
say "Run started (pid $$)."
echo "$$" >>"$state/runs"
recover_stale_status
write_status building "1111111111111111111111111111111111111111" "Building the fake commit."
sleep "$(cat "$state/build-seconds" 2>/dev/null || echo 20)"
write_status ready "1111111111111111111111111111111111111111" "Ready to install the fake commit."
`,
);
chmodSync(fakeJob, 0o755);

// A launchctl that refuses the first FAIL_TIMES bootstraps, as launchd does while it tears a service down.
const fakeLaunchctl = join(fakeBin, "launchctl");
writeFileSync(
  fakeLaunchctl,
  `#!/bin/bash
if [[ "$1" == bootstrap ]]; then
  n=$(cat "$BOOTSTRAP_COUNTER" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" >"$BOOTSTRAP_COUNTER"
  if ((n <= FAIL_TIMES)); then echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi
fi
exec /bin/launchctl "$@"
`,
);
chmodSync(fakeLaunchctl, 0o755);

interface Step {
  name: string;
  passed: boolean;
  detail: object;
}
const steps: Step[] = [];
let failure: string | null = null;

function setup(args: string[], extra: Record<string, string> = {}) {
  const result = spawnSync("bash", [setupScript, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      POKEBOTS_AUTOUPDATE_LABEL: label,
      POKEBOTS_AUTOUPDATE_STATE: state,
      POKEBOTS_AUTOUPDATE_AGENTS_DIR: agentsDir,
      POKEBOTS_AUTOUPDATE_JOB_SCRIPT: fakeJob,
      POKEBOTS_AUTOUPDATE_INTERVAL: "3600",
      ...extra,
    },
  });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

function launchctl(...args: string[]) {
  const result = spawnSync("/bin/launchctl", args, { encoding: "utf8" });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

const loaded = () => launchctl("print", service).code === 0;
const readStatus = (): { status?: string; message?: string } => {
  try {
    return JSON.parse(readFileSync(join(state, "status.json"), "utf8"));
  } catch {
    return {};
  }
};
const lockOwner = (): number | null => {
  try {
    const pid = Number(readFileSync(join(state, "lock", "pid"), "utf8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
};
const alive = (pid: number | null) => {
  if (pid === null) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const runCount = () =>
  existsSync(join(state, "runs")) ? readFileSync(join(state, "runs"), "utf8").trim().split("\n").length : 0;

async function waitFor(what: string, condition: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Starts a run the way the 5-minute timer does, and waits until it holds the lock and builds. */
async function startBuild(seconds: number): Promise<number> {
  writeFileSync(join(state, "build-seconds"), `${seconds}\n`);
  const before = runCount();
  launchctl("kickstart", service);
  await waitFor(
    "a run that builds",
    () => runCount() > before && readStatus().status === "building" && alive(lockOwner()),
  );
  const owner = lockOwner();
  assert.ok(owner);
  return owner;
}

async function step(name: string, body: () => Promise<object>, anyPlatform = false): Promise<void> {
  if (!anyPlatform && !mac) return;
  try {
    const detail = await body();
    steps.push({ name, passed: true, detail });
    process.stdout.write(`ok   ${name}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    steps.push({ name, passed: false, detail: { error: message } });
    failure ??= `${name}: ${message}`;
    process.stdout.write(`FAIL ${name}: ${message}\n`);
  }
}

function stageApprovedBuild(directory: string, commit: string): void {
  const contents = join(directory, "offer", "Pokebots.app", "Contents");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(join(contents, "Info.plist"), "<plist/>");
  writeFileSync(join(contents, "MacOS", "Pokebots"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(directory, "built-commit"), commit);
  writeFileSync(join(directory, "staged-commit"), commit);
  writeFileSync(join(directory, "approved-commit"), commit);
}

const idle: RestartReadiness = { safeToRestart: true, reasons: [] };
const busy = (...reasons: string[]): RestartReadiness => ({ safeToRestart: false, reasons });
const working = busy("agent-turn", "queued-delivery", "routine-run", "background-work");
const transferring = busy("agent-turn", "file-transfer");

/** The real job script. Only what needs a Mac is a stand-in. `open` starts the stand-in app. */
const macDriver = `#!/bin/bash
source "${realJobCopy}"
state="$POKEBOTS_AUTOUPDATE_STATE"
export HOME="$state"
setup_path() { :; }
describe() { echo "test build"; }
short() { echo test; }
codesign() { echo "\${@: -1}" >>"$state/verified"; }
# No clone, as on a volume without APFS, so the job takes its \`ditto\` path.
cp() { [[ "$1" != -cRp ]] || return 1; command cp "$@"; }
ditto() { touch "$state/copied"; command cp -R "$1" "$2"; }
# What the app does after its start, from "start-mode": it writes the marker, writes none (an older
# build), or closes. The previous app, which a rollback opens, only runs.
open() {
  touch "$state/running"
  [[ -f "$target/Contents/previous" ]] && return 0
  case "$(cat "$state/start-mode" 2>/dev/null)" in
    marker) printf '%s abc1234\\n' "$TEST_PID" >"$state/started" ;;
    closes) (command sleep 1; rm -f "$state/running") >/dev/null 2>&1 & ;;
  esac
}
ps() {
  echo "  123 $target/Contents/Frameworks/Helper.app/Contents/MacOS/Helper"
  [[ ! -e "$state/running" ]] || echo "  $TEST_PID $target/Contents/MacOS/Pokebots"
}
eval "$(declare -f main | sed "s#/Applications/#$state/Applications/#g")"
main
`;

async function checkInstalls() {
  const directory = join(root, "install");
  const driver = join(root, "mac-driver.sh");
  writeFileSync(driver, macDriver);
  const launchctl = join(root, "stand-in-launchctl");
  writeFileSync(launchctl, `#!/bin/bash\n[[ "$1" != kickstart ]] || nohup bash "${driver}" >/dev/null 2>&1 &\n`);
  chmodSync(launchctl, 0o755);
  Object.assign(process.env, {
    TEST_PID: String(process.pid),
    POKEBOTS_REPO: root,
    POKEBOTS_AUTOUPDATE_STATE: directory,
    POKEBOTS_START_LIMIT: "5",
  });
  const job = createPokebotsUpdateJob({ label, stateDirectory: directory, plist, launchctl });
  const has = (name: string) => existsSync(join(directory, name));
  let readiness = () => idle;
  let inUse = false;
  let responds = true;
  let quitAt = 0;
  // The app, with the same poll as `src/main/index.ts`.
  let app: NodeJS.Timeout | undefined;
  const poll = () => {
    const pending = job.installPending();
    if (pending && responds && has("running") && job.shouldQuitForInstall(readiness, () => inUse)) {
      quitAt = Date.now();
      rmSync(join(directory, "running"));
    }
    app = setTimeout(poll, pending ? 250 : 1_000);
  };
  poll();
  const jobStatus = (): string => {
    try {
      return JSON.parse(readFileSync(join(directory, "status.json"), "utf8")).status;
    } catch {
      return "";
    }
  };
  const runEnds = async (status: string) => {
    await waitFor(`the job to report ${status}`, () => jobStatus() === status && !has("lock"), 30_000);
  };
  const reset = (commit: string) => {
    rmSync(directory, { recursive: true, force: true });
    mkdirSync(join(directory, "Applications"), { recursive: true });
    stageApprovedBuild(directory, commit);
    rmSync(join(directory, "approved-commit"));
    writeFileSync(join(directory, "manual-updates"), "");
    writeFileSync(join(directory, "running"), "");
    writeFileSync(join(directory, "start-mode"), "marker");
    quitAt = 0;
    inUse = false;
    responds = true;
  };
  const installed = async (commit: string) => {
    await runEnds("installed");
    assert.equal(readFileSync(join(directory, "installed-commit"), "utf8").trim(), commit);
    assert.ok(has("running"), "The new app runs.");
    assert.ok(!has("approved-commit") && !has("staged-commit"));
  };
  const waiting = async (commit: string) => {
    await runEnds("waiting");
    assert.equal(quitAt, 0);
    assert.equal(readFileSync(join(directory, "approved-commit"), "utf8").trim(), commit);
  };

  try {
    const commit = "a".repeat(40);
    reset(commit);
    readiness = () => working;
    const askedAt = Date.now();
    await job.approve();
    await installed(commit);
    const manualMs = quitAt - askedAt;
    assert.ok(manualMs < 8_000, `The busy agents held the quit for ${manualMs} ms.`);
    // The signature of the copy that goes in place is verified once, and nothing else is read again.
    const verified = readFileSync(join(directory, "verified"), "utf8").trim().split("\n");
    assert.equal(verified.length, 1, `Verified: ${verified.join(", ")}`);
    assert.match(verified[0] ?? "", /\.Pokebots\.staging\./);

    reset(commit);
    await job.approve({ automatic: true });
    await waiting(commit);
    const held = job.status("0.0.0");
    assert.equal(held.phase, "ready", "The user can still ask for the install.");
    assert.equal(held.message, sourceText("status.update.waitingForWork"));
    assert.equal(job.retryWhenIdle(readiness), false);
    readiness = () => busy("background-work");
    assert.equal(job.retryWhenIdle(readiness), false, "Background work alone holds it.");
    readiness = () => idle;
    inUse = true;
    assert.equal(
      job.retryWhenIdle(readiness, () => inUse),
      false,
      "A person at the Mac holds it.",
    );
    inUse = false;
    assert.equal(job.retryWhenIdle(readiness), true);
    await installed(commit);

    // A click on Restart replaces the automatic approval.
    reset(commit);
    readiness = () => busy("background-work");
    await job.approve({ automatic: true });
    await waiting(commit);
    rmSync(join(directory, "status.json"));
    await job.approve();
    await installed(commit);

    reset(commit);
    readiness = () => transferring;
    await job.approve();
    await waiting(commit);
    assert.equal(job.status("0.0.0").phase, "installing");
    assert.equal(job.retryWhenIdle(readiness), false, "The transfer holds it.");
    assert.ok(!has("copied"));
    readiness = () => working;
    assert.equal(job.retryWhenIdle(readiness), true);
    assert.equal(job.retryWhenIdle(readiness), false, "One retry for one reply.");
    await installed(commit);

    // A transfer that starts during the copy holds the quit.
    reset(commit);
    readiness = () => (has("copied") ? transferring : idle);
    await job.approve();
    await waiting(commit);
    assert.ok(has("copied"));

    reset(commit);
    responds = false;
    await job.approve();
    await runEnds("restart_required");
    assert.equal(job.status("0.0.0").message, sourceText("error.update.restartRequired"));
    // The user quits the app: the next run installs.
    rmSync(join(directory, "running"));
    await job.check();
    await installed(commit);

    /** From the quit of the old app to the end of the run that installs the new one. */
    const installAfterQuit = async (mode: string, end: string) => {
      reset(commit);
      readiness = () => idle;
      writeFileSync(join(directory, "start-mode"), mode);
      const old = join(directory, "Applications", "Pokebots.app", "Contents");
      mkdirSync(old, { recursive: true });
      writeFileSync(join(old, "Info.plist"), "<plist/>");
      writeFileSync(join(old, "previous"), "");
      await job.approve();
      await runEnds(end);
      return Date.now() - quitAt;
    };
    const log = () => readFileSync(join(directory, "update.log"), "utf8");
    const markerMs = await installAfterQuit("marker", "installed");
    assert.match(log(), /reported its start \(pid \d+, commit abc1234\)/);
    assert.ok(markerMs < 4_000, `The marker did not end the wait: ${markerMs} ms.`);
    const noMarkerMs = await installAfterQuit("older", "installed");
    assert.match(log(), /wrote no start marker in 5 seconds/);
    assert.ok(noMarkerMs >= 5_000, `An app with no marker counted before the limit: ${noMarkerMs} ms.`);
    const closesMs = await installAfterQuit("closes", "launch_failed");
    assert.ok(has("Applications/Pokebots.app/Contents/previous"), "The previous app is back.");
    assert.ok(has("running"), "The previous app runs.");
    assert.equal(readFileSync(join(directory, "failed-commit"), "utf8").trim(), commit);

    // The app writes the marker that the job reads.
    job.reportStarted("abc1234");
    assert.equal(readFileSync(join(directory, "started"), "utf8"), `${process.pid} abc1234\n`);
    job.reportStarted("");
    assert.equal(readFileSync(join(directory, "started"), "utf8"), `${process.pid} -\n`);
    assert.equal(statSync(join(directory, "started")).mode & 0o777, 0o600);
    return { manualApprovalToQuitMs: manualMs, quitToDoneMs: { markerMs, noMarkerMs, closesMs } };
  } catch (error) {
    if (has("update.log")) process.stdout.write(readFileSync(join(directory, "update.log"), "utf8"));
    process.stdout.write(`${jobStatus()} quit=${quitAt > 0}\n`);
    throw error;
  } finally {
    clearTimeout(app);
  }
}

async function checkKicks() {
  const directory = join(root, "kicks");
  const calls = join(root, "kick-calls");
  const launchctl = join(root, "recording-launchctl");
  writeFileSync(launchctl, `#!/bin/bash\necho "$1" >>"${calls}"\n`);
  chmodSync(launchctl, 0o755);
  writeFileSync(calls, "");
  let clock = Date.now();
  const job = createPokebotsUpdateJob({ label, stateDirectory: directory, plist, launchctl, now: () => clock });
  const commit = "f".repeat(40);
  stageApprovedBuild(directory, commit);
  writeFileSync(join(directory, "manual-updates"), "");
  writeFileSync(join(directory, "status.json"), JSON.stringify({ status: "ready", commit }));
  const kicks = () =>
    readFileSync(calls, "utf8")
      .split("\n")
      .filter((call) => call === "kickstart").length;
  const at = async (seconds: number, total: number) => {
    clock = start + seconds * 1_000;
    const status = job.status("0.0.0");
    await waitFor(`${total} kicks`, () => kicks() === total, 5_000);
    return status.phase;
  };
  const start = clock;
  assert.equal(await at(1, 0), "installing");
  assert.equal(await at(16, 1), "installing");
  assert.equal(await at(17, 1), "installing");
  assert.equal(await at(32, 2), "installing");
  assert.equal(await at(48, 3), "installing");
  assert.equal(await at(3 * 60, 3), "installing", "A scheduled run can still take it.");
  assert.equal(await at(6 * 60, 3), "error");
  assert.equal(job.status("0.0.0").message, sourceText("error.update.restartRequired"));
  // A run that holds the lock took it: no error and no kick.
  mkdirSync(join(directory, "lock"));
  assert.equal(await at(7 * 60, 3), "installing");
  return { kicks: kicks() };
}

try {
  await step("the job installs with the app, its agents and its transfers", checkInstalls, true);
  await step("an approval that no run took is kicked again", checkKicks, true);

  await step("install the temporary job", async () => {
    const result = setup([]);
    assert.equal(result.code, 0, result.output);
    assert.ok(loaded(), "the job is loaded");
    return { output: result.output };
  });

  await step("the old setup path (bootout, then bootstrap at once) stops a running build", async () => {
    const owner = await startBuild(30);
    launchctl("bootout", service);
    const bootstrap = launchctl("bootstrap", domain, plist);
    await waitFor("the build to stop", () => !alive(owner));
    // Leave the job loaded for the next steps, whatever the immediate bootstrap did.
    await waitFor("the job to load again", () => {
      if (!loaded()) launchctl("bootstrap", domain, plist);
      return loaded();
    });
    return {
      buildStopped: !alive(owner),
      immediateBootstrapExit: bootstrap.code,
      immediateBootstrapOutput: bootstrap.output.trim(),
      statusLeftBehind: readStatus().status,
    };
  });

  await step("a run that finds a dead run's 'building' says so and starts again", async () => {
    // The previous step left "building" and the dead run's lock behind, as on 2026-11-24.
    writeFileSync(join(state, "status.json"), `${JSON.stringify({ status: "building", commit: "2".repeat(40) })}\n`);
    mkdirSync(join(state, "lock"), { recursive: true });
    writeFileSync(join(state, "lock", "pid"), "999999\n");
    const status = setup(["--status"]);
    assert.equal(status.code, 0, status.output);
    assert.match(status.output, /The run that wrote "building" is gone/);
    await startBuild(1);
    await waitFor("the run to finish", () => readStatus().status === "ready" && !alive(lockOwner()));
    const log = readFileSync(join(state, "update.log"), "utf8");
    assert.match(log, /The last run stopped while building\. Starting again\./);
    return { statusOutput: status.output.trim().split("\n"), finalStatus: readStatus() };
  });

  await step("--run-now during a build keeps the build and the job", async () => {
    const owner = await startBuild(20);
    const result = setup(["--run-now"]);
    const buildAlive = alive(owner);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /loaded and up to date/);
    assert.match(result.output, /already in progress/);
    assert.ok(buildAlive, "the build still runs");
    assert.ok(loaded(), "the job is still loaded");
    await waitFor("the build to finish", () => readStatus().status === "ready", 30_000);
    return { output: result.output.trim().split("\n"), buildAlive, finalStatus: readStatus().status };
  });

  await step("a plist change during a build is not applied", async () => {
    const owner = await startBuild(20);
    const result = setup([], { POKEBOTS_AUTOUPDATE_INTERVAL: "1800" });
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /was not reloaded/);
    assert.ok(alive(owner), "the build still runs");
    assert.ok(loaded(), "the job is still loaded");
    assert.match(readFileSync(plist, "utf8"), /<integer>3600<\/integer>/);
    await waitFor("the build to finish", () => readStatus().status === "ready" && !alive(lockOwner()), 30_000);
    return { output: result.output.trim().split("\n") };
  });

  await step("a plist change with no run is applied", async () => {
    const result = setup([], { POKEBOTS_AUTOUPDATE_INTERVAL: "1800" });
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /Installed the job/);
    assert.ok(loaded());
    assert.match(launchctl("print", service).output, /run interval = 1800 seconds/);
    return { output: result.output.trim().split("\n") };
  });

  await step("--run-now on an idle loaded job starts one run without a reload", async () => {
    writeFileSync(join(state, "build-seconds"), "1\n");
    const before = runCount();
    const result = setup(["--run-now"], { POKEBOTS_AUTOUPDATE_INTERVAL: "1800" });
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /loaded and up to date/);
    assert.match(result.output, /Started one run now/);
    await waitFor("the run", () => runCount() > before && readStatus().status === "ready" && !alive(lockOwner()));
    return { output: result.output.trim().split("\n") };
  });

  await step("a missed install offers Retry and keeps approval", async () => {
    const directory = join(root, "stalled");
    let clock = Date.now();
    // Its kicks do nothing, so only Retry starts a run.
    const silent = createPokebotsUpdateJob({
      label,
      stateDirectory: directory,
      plist,
      launchctl: "/usr/bin/true",
      now: () => clock,
    });
    const job = createPokebotsUpdateJob({ label, stateDirectory: directory, plist, now: () => clock });
    const commit = "e".repeat(40);
    stageApprovedBuild(directory, commit);
    writeFileSync(join(directory, "manual-updates"), "");
    writeFileSync(join(directory, "status.json"), JSON.stringify({ status: "ready", commit }));
    assert.equal(silent.status("0.0.0").phase, "installing");
    for (let kick = 0; kick < 3; kick += 1) {
      clock += 16_000;
      silent.status("0.0.0");
    }
    clock += 6 * 60_000;
    const stalled = silent.status("0.0.0");
    assert.equal(stalled.phase, "error");
    assert.equal(stalled.message, sourceText("error.update.restartRequired"));
    const before = runCount();
    await job.check();
    await waitFor("the manual retry", () => runCount() > before && !alive(lockOwner()));
    assert.equal(readFileSync(join(directory, "approved-commit"), "utf8"), commit);
    return { stalled: stalled.phase, runsStarted: runCount() - before };
  });

  await step("an approved update starts one run when work finishes", async () => {
    // The temporary job writes to state. Keep the app's waiting result unchanged across polls.
    const directory = join(root, "retry");
    const job = createPokebotsUpdateJob({ label, stateDirectory: directory, plist });
    const commit = "c".repeat(40);
    stageApprovedBuild(directory, commit);
    writeFileSync(join(directory, "manual-updates"), "");
    const before = runCount();
    writeFileSync(join(directory, "status.json"), JSON.stringify({ status: "restart_required", commit }));
    assert.equal(
      job.retryWhenIdle(() => idle),
      false,
      "no automatic retry after silence",
    );
    writeFileSync(join(directory, "status.json"), JSON.stringify({ status: "waiting", commit }));
    assert.equal(
      job.retryWhenIdle(() => idle),
      false,
      "older jobs also reported waiting after silence",
    );
    assert.equal(job.status("0.0.0").phase, "error");
    writeFileSync(join(directory, "status.json"), JSON.stringify({ status: "waiting", commit, busy: true }));
    writeFileSync(join(directory, "approved-commit"), "d".repeat(40));
    assert.equal(
      job.retryWhenIdle(() => idle),
      false,
      "another build has approval",
    );
    writeFileSync(join(directory, "approved-commit"), commit);
    assert.equal(
      job.retryWhenIdle(() => transferring),
      false,
      "work is still active",
    );
    assert.equal(
      job.retryWhenIdle(() => {
        throw new Error("Readiness unavailable");
      }),
      false,
    );
    const lock = join(directory, "lock");
    mkdirSync(lock);
    writeFileSync(join(lock, "pid"), String(process.pid));
    assert.equal(
      job.retryWhenIdle(() => idle),
      false,
      "the previous run still holds the lock",
    );
    rmSync(lock, { recursive: true });
    assert.equal(
      job.retryWhenIdle(() => idle),
      true,
      "the first idle poll starts a run",
    );
    assert.equal(
      job.retryWhenIdle(() => idle),
      false,
      "the same wait cannot start another run",
    );
    await waitFor(
      "the idle retry",
      () => runCount() > before && readStatus().status === "ready" && !alive(lockOwner()),
    );
    assert.equal(runCount(), before + 1);
    return { runsStarted: runCount() - before };
  });

  await step("a refused bootstrap is tried again", async () => {
    launchctl("bootout", service);
    await waitFor("the job to unload", () => !loaded());
    const counter = join(root, "bootstrap-count-retry");
    const result = setup([], {
      PATH: `${fakeBin}:${process.env.PATH}`,
      BOOTSTRAP_COUNTER: counter,
      FAIL_TIMES: "3",
      POKEBOTS_AUTOUPDATE_INTERVAL: "1800",
    });
    const attempts = Number(readFileSync(counter, "utf8").trim());
    assert.equal(result.code, 0, result.output);
    assert.ok(loaded());
    assert.equal(attempts, 4);
    return { attempts, output: result.output.trim().split("\n") };
  });

  await step("a bootstrap that never works exits 1 with an error", async () => {
    launchctl("bootout", service);
    await waitFor("the job to unload", () => !loaded());
    const counter = join(root, "bootstrap-count-fail");
    const result = setup([], {
      PATH: `${fakeBin}:${process.env.PATH}`,
      BOOTSTRAP_COUNTER: counter,
      FAIL_TIMES: "1000",
    });
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /ERROR: launchd did not load the job/);
    assert.ok(!loaded());
    assert.ok(!existsSync(join(state, "lock")), "setup released its lock");
    return { attempts: Number(readFileSync(counter, "utf8").trim()), output: result.output.trim().split("\n") };
  });

  await step("--status exits 3 and warns when the job is not loaded", async () => {
    const result = setup(["--status"]);
    assert.equal(result.code, 3, result.output);
    assert.match(result.output, /is NOT loaded\. Updates are OFF/);
    return { output: result.output.trim().split("\n") };
  });

  await step("the app shows 'Updates are off' for an unloaded job, and Retry loads it", async () => {
    writeFileSync(join(state, "manual-updates"), "");
    let clock = Date.now();
    const job = createPokebotsUpdateJob({ label, stateDirectory: state, plist, now: () => clock });
    const offMessage = sourceText("error.update.jobOff");
    let status = job.status("0.0.0");
    for (let i = 0; i < 50 && status.phase !== "error"; i += 1) {
      clock += 61_000;
      await new Promise((resolve) => setTimeout(resolve, 200));
      status = job.status("0.0.0");
    }
    assert.equal(status.phase, "error");
    assert.equal(status.message, offMessage);
    assert.equal(status.errorCode, null);
    const before = runCount();
    await job.check();
    assert.ok(loaded(), "Retry loaded the job");
    await waitFor(
      "the run that Retry started",
      () => runCount() > before && !alive(lockOwner()) && readStatus().status === "ready",
    );
    status = job.status("0.0.0");
    assert.equal(status.phase, "idle");
    return { offStatus: { phase: "error", message: offMessage }, afterRetry: status.phase };
  });

  await step("the app shows 'Updates are off' after 20 minutes with no run, after a grace", async () => {
    let clock = Date.now() + 25 * 60_000;
    const job = createPokebotsUpdateJob({ label, stateDirectory: state, plist, now: () => clock });
    const before = runCount();
    const first = job.status("0.0.0");
    assert.equal(first.phase, "idle", "the first stale sight waits for the grace");
    await waitFor("the kickstart of the stale job", () => runCount() > before && !alive(lockOwner()));
    clock += 2 * 60_000 + 1_000;
    const later = job.status("0.0.0");
    assert.equal(later.phase, "error");
    clock = Date.now();
    const fresh = job.status("0.0.0");
    assert.equal(fresh.phase, "idle");
    return { firstSight: first.phase, afterGrace: later.phase, whenFresh: fresh.phase };
  });
} finally {
  launchctl("bootout", service);
  const report = { passed: failure === null, failure, label, steps };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  rmSync(root, { recursive: true, force: true });
  process.stdout.write(`Report: ${join(out, "report.json")}\n`);
}

if (failure) {
  process.stderr.write(`${failure}\n`);
  process.exit(1);
}
