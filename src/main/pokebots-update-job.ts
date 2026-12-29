import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { decodeRecord } from "@pokebots/contracts/ipc-decoding";
import { sourceText } from "@pokebots/i18n/source";
import { buildIdentity } from "./build-identity";
import { manualRestartBlockers, type RestartReadiness } from "./update-readiness";

const run = promisify(execFile);

/** Allow four missed checks at the old five-minute interval before reporting an outage. */
const STALE_AFTER_MS = 20 * 60_000;
/** After sleep, launchd starts the missed run a moment after wake. Wait before calling the job off. */
const STALE_GRACE_MS = 2 * 60_000;
/** Keep the old approval grace period. A loaded job can still use 300 seconds until the next login. */
const APPROVAL_GRACE_MS = 5 * 60_000;
/**
 * launchd ignores a kickstart while an earlier run exits, so an approval that no run took is kicked
 * again. Each kick waits this long first.
 */
const KICK_AFTER_MS = 15_000;
const MAX_KICKS = 3;
const LOADED_CHECK_EVERY_MS = 60_000;
/** A setup run reloads the job, which is unloaded for a moment. Two misses in a row mean it is off. */
const NOT_LOADED_MISSES = 2;
/** Results of the job that Retry builds again. */
const FAILED_STATUSES = new Set(["build_failed", "install_failed", "launch_failed"]);

export interface PokebotsUpdateJobOptions {
  label: string;
  stateDirectory: string;
  plist: string;
  now?: () => number;
  /** A test runs the real job script with a stand-in. */
  launchctl?: string;
}

/**
 * The launchd job that installs new builds of Pokebots on Steven's Mac
 * (`scripts/custom-auto-update.sh`). It is local only: it updates the app that this Mac runs, from
 * this Mac's checkout, so a joined server or a web client has no such job and never sees this state.
 */
export function createPokebotsUpdateJob(options: PokebotsUpdateJobOptions) {
  const { label, stateDirectory, plist } = options;
  const now = options.now ?? Date.now;
  const launchctl = options.launchctl ?? "/bin/launchctl";
  const service = `gui/${userInfo().uid}/${label}`;
  let lastLoadedCheck = Number.NEGATIVE_INFINITY;
  let loadedCheckRunning = false;
  let notLoadedMisses = 0;
  let staleSince: number | null = null;
  let retriedWait: number | null = null;
  let kicked = { approvedAt: 0, count: 0, at: 0 };

  function readCommit(name: "staged-commit" | "approved-commit" | "built-commit" | "failed-commit"): string | null {
    try {
      const commit = readFileSync(join(stateDirectory, name), "utf8").trim();
      return /^[0-9a-f]{40}$/.test(commit) ? commit : null;
    } catch {
      return null;
    }
  }

  const enabled = () => existsSync(join(stateDirectory, "manual-updates"));

  /**
   * Marks that the approval is the automatic one. A separate file, which an older job and an older app
   * ignore. The job keeps it when it moves the approval to a newer build.
   */
  const automaticMark = join(stateDirectory, "approved-automatically");

  /** True while this install must not restart the app. */
  function holdsInstall(work: RestartReadiness, inUse: () => boolean): boolean {
    if (!existsSync(automaticMark)) return manualRestartBlockers(work).length > 0;
    return !work.safeToRestart || inUse();
  }

  /** The last result of the job (`status.json`). The job writes it; a missing or torn file reads as none. */
  function readJobStatus(): { status: string; commit: string } | null {
    try {
      const { status, commit, busy } = decodeRecord(
        JSON.parse(readFileSync(join(stateDirectory, "status.json"), "utf8")),
        "update job",
      );
      if (typeof status !== "string" || typeof commit !== "string") return null;
      // Older jobs also wrote "waiting" after silence. Never start a fast retry for those.
      if (status === "waiting" && busy !== true) return { status: "restart_required", commit };
      return { status, commit };
    } catch {
      return null;
    }
  }

  /** True when a network failure of `commit` waits for its automatic retry (`retry`). */
  function retryScheduled(commit: string): boolean {
    try {
      return readFileSync(join(stateDirectory, "retry"), "utf8").trim().split(" ")[0] === commit;
    } catch {
      return false;
    }
  }

  /**
   * The offered build, only when the job finished and checked its bundle (`built-commit`) and the commit
   * did not fail. A stale offer, such as the one a failed build left on 2026-12-19, is no offer: Restart
   * must never stand for a build that is not there.
   */
  function installableCommit(): string | null {
    const staged = readCommit("staged-commit");
    if (!staged || readCommit("built-commit") !== staged || readCommit("failed-commit") === staged) return null;
    // A cleanup can remove the app after the job signed and staged it. The job keeps it out of the build
    // folder, so it stays installable while a newer commit builds.
    const contents = join(stateDirectory, "offer", "Pokebots.app", "Contents");
    try {
      accessSync(join(contents, "Info.plist"));
      accessSync(join(contents, "MacOS", "Pokebots"), constants.X_OK);
      return staged;
    } catch {
      return null;
    }
  }

  async function isLoaded(): Promise<boolean> {
    try {
      await run(launchctl, ["print", service], { timeout: 5_000 });
      return true;
    } catch {
      return false;
    }
  }

  /** Asks launchd at most once a minute, in the background, so the 3-second status poll stays cheap. */
  function refreshLoaded(): void {
    if (loadedCheckRunning || now() - lastLoadedCheck < LOADED_CHECK_EVERY_MS) return;
    loadedCheckRunning = true;
    lastLoadedCheck = now();
    void isLoaded().then((loaded) => {
      notLoadedMisses = loaded ? 0 : notLoadedMisses + 1;
      loadedCheckRunning = false;
    });
  }

  /** The newest sign that a run started: its heartbeat, its log or its status. */
  function lastActivity(): number | null {
    let newest: number | null = null;
    for (const name of ["last-check", "update.log", "status.json"]) {
      try {
        const time = statSync(join(stateDirectory, name)).mtimeMs;
        if (newest === null || time > newest) newest = time;
      } catch {
        // A missing file is no sign of a run.
      }
    }
    return newest;
  }

  /** True when the job is not loaded, or no run started for 20 minutes. */
  function updatesOff(): boolean {
    if (!enabled()) return false;
    refreshLoaded();
    if (notLoadedMisses >= NOT_LOADED_MISSES) return true;
    const activity = lastActivity();
    if (activity === null || now() - activity < STALE_AFTER_MS) {
      staleSince = null;
      return false;
    }
    if (staleSince === null) {
      staleSince = now();
      // A loaded job that missed its runs gets one now. It does not stop a run that is under way.
      void run(launchctl, ["kickstart", service], { timeout: 5_000 }).catch(() => undefined);
    }
    return now() - staleSince >= STALE_GRACE_MS;
  }

  function status(currentVersion: string): UpdateStatus {
    const staged = installableCommit();
    const job = readJobStatus();
    const base = {
      availableVersion: (staged ?? job?.commit ?? "").slice(0, 7) || null,
      currentVersion,
      progress: null,
      checkedAt: null,
    };
    if (updatesOff()) {
      // The Updates row shows an error with a Retry button. Retry calls `check`, which loads the job again.
      return { ...base, phase: "error", message: sourceText("error.update.jobOff"), errorCode: null };
    }
    if (staged) {
      const approved = readCommit("approved-commit") === staged;
      if (!approved) return { ...base, phase: "ready", message: null, errorCode: null };
      const result = job?.commit === staged ? job.status : null;
      // The automatic approval can wait for hours. The user still gets Restart, which does not wait for agents.
      if (result === "waiting" && existsSync(automaticMark)) {
        return { ...base, phase: "ready", message: sourceText("status.update.waitingForWork"), errorCode: null };
      }
      if (result === "restart_required" || (result !== "waiting" && approvalStalled())) {
        return { ...base, phase: "error", message: sourceText("error.update.restartRequired"), errorCode: null };
      }
      return {
        ...base,
        phase: "installing",
        message: result === "waiting" ? sourceText("status.update.waitingForWork") : null,
        errorCode: null,
      };
    }
    // Retry was asked for: the next run builds again, so show the preparation at once.
    if (job && FAILED_STATUSES.has(job.status) && existsSync(join(stateDirectory, "retry-requested"))) {
      return { ...base, phase: "downloading", message: null, errorCode: null };
    }
    switch (job?.status) {
      case "building":
        return { ...base, phase: "downloading", message: null, errorCode: null };
      case "installing":
        return { ...base, phase: "installing", message: null, errorCode: null };
      case "build_failed": {
        const retrying = retryScheduled(job.commit);
        return {
          ...base,
          phase: "error",
          message: sourceText(retrying ? "error.update.buildRetrying" : "error.update.buildFailed"),
          errorCode: "download_failed",
          ...(retrying ? { retryScheduled: true } : {}),
        };
      }
      case "install_failed":
      case "launch_failed":
        return {
          ...base,
          phase: "error",
          message: sourceText(
            job.status === "launch_failed" ? "error.update.launchFailed" : "error.update.buildFailed",
          ),
          errorCode: "install_failed",
        };
      default:
        return {
          ...base,
          availableVersion: null,
          phase: enabled() ? "idle" : "unsupported",
          message: null,
          errorCode: null,
        };
    }
  }

  // A kickstart can race a finishing job. Do not leave a saved approval on "Restarting" forever if no
  // installer took it: ask launchd again, and report it only when that and a scheduled run failed. A
  // live copy can legitimately take longer, and it holds the lock.
  function approvalStalled(): boolean {
    let approvedAt: number;
    try {
      approvedAt = statSync(join(stateDirectory, "approved-commit")).mtimeMs;
    } catch {
      return false;
    }
    if (existsSync(join(stateDirectory, "lock"))) return false;
    if (kicked.approvedAt !== approvedAt) kicked = { approvedAt, count: 0, at: approvedAt };
    if (now() - kicked.at < KICK_AFTER_MS) return false;
    if (kicked.count < MAX_KICKS) {
      kicked = { approvedAt, count: kicked.count + 1, at: now() };
      // No -k: `kickstart -k` stops a running build.
      void run(launchctl, ["kickstart", service], { timeout: 5_000 }).catch(() => undefined);
      return false;
    }
    return now() - approvedAt >= APPROVAL_GRACE_MS;
  }

  /** True while an approval waits, so the app must look at the job's requests more often. */
  const installPending = () => existsSync(join(stateDirectory, "approved-commit"));

  /**
   * Tells the job that this app started: its window loaded and its services are up. The job then keeps
   * the build at once and does not wait for its time limit.
   */
  function reportStarted(commit = buildIdentity().commit): void {
    const marker = join(stateDirectory, "started");
    writeFileSync(`${marker}.new`, `${process.pid} ${commit || "-"}\n`, { mode: 0o600 });
    renameSync(`${marker}.new`, marker);
  }

  /**
   * Tells the job that this app takes a change of the UI without an install, and which commits did not
   * start as a UI update. Null commit: live UI updates are off, so the job offers each change.
   */
  function reportLiveUiUpdates(commit: string | null, failed: readonly string[] = []): void {
    const marker = join(stateDirectory, "live-ui-updates");
    if (!commit) {
      rmSync(marker, { force: true });
      return;
    }
    if (!enabled()) return;
    writeFileSync(`${marker}.new`, [`${process.pid} ${commit}`, ...failed, ""].join("\n"), { mode: 0o600 });
    renameSync(`${marker}.new`, marker);
  }

  // Only a confirmed busy reply gets an early retry. A silent app must never start a retry loop.
  function retryWhenIdle(readiness: () => RestartReadiness, inUse: () => boolean = () => false): boolean {
    const job = readJobStatus();
    if (
      job?.status !== "waiting" ||
      !enabled() ||
      existsSync(join(stateDirectory, "lock")) ||
      job.commit !== readCommit("approved-commit") ||
      job.commit !== installableCommit()
    )
      return false;
    try {
      const wait = statSync(join(stateDirectory, "status.json")).mtimeMs;
      if (wait === retriedWait || holdsInstall(readiness(), inUse)) return false;
      retriedWait = wait;
    } catch {
      return false;
    }
    // The scheduled run remains the fallback if launchd refuses this request.
    void check().catch(() => undefined);
    return true;
  }

  /** Starts a run. Loads the job first when it is not loaded. Never stops a run that is under way. */
  async function check(): Promise<void> {
    if (!enabled()) return;
    if (!(await isLoaded())) {
      if (!existsSync(plist)) throw new Error(sourceText("error.update.jobStartFailed"));
      for (let attempt = 0; attempt < 10 && !(await isLoaded()); attempt += 1) {
        await run(launchctl, ["bootstrap", `gui/${userInfo().uid}`, plist], { timeout: 5_000 }).catch(
          () => new Promise((resolve) => setTimeout(resolve, 500)),
        );
      }
      if (!(await isLoaded())) throw new Error(sourceText("error.update.jobStartFailed"));
    }
    notLoadedMisses = 0;
    lastLoadedCheck = now();
    staleSince = null;
    // A failed build or install: the run builds it again now, without the wait of its automatic retry.
    const job = readJobStatus();
    if (job && FAILED_STATUSES.has(job.status)) {
      writeFileSync(join(stateDirectory, "retry-requested"), "", { mode: 0o600 });
    }
    // No -k: `kickstart -k` stops a running build.
    await run(launchctl, ["kickstart", service], { timeout: 5_000 }).catch(() => undefined);
  }

  function approve({ automatic = false } = {}): Promise<void> {
    const staged = installableCommit();
    if (!staged) throw new Error(sourceText("error.update.notReady"));
    // Before the approval, so no reader sees an automatic one without its mark.
    if (automatic) writeFileSync(automaticMark, "", { mode: 0o600 });
    else rmSync(automaticMark, { force: true });
    const pending = join(stateDirectory, "approved-commit.new");
    writeFileSync(pending, `${staged}\n`, { mode: 0o600 });
    renameSync(pending, join(stateDirectory, "approved-commit"));
    return check();
  }

  // The job asks before copying the bundle, then asks again just before the swap. Only the
  // app can check for new work and initiate its own quit in the same event loop turn.
  // An install that the user approved does not wait for agent work, which continues after the restart.
  // An automatic one also waits for all work, and for `inUse`: a person at this computer. What holds
  // gets a busy reply, and the job asks again later.
  function shouldQuitForInstall(readiness: () => RestartReadiness, inUse: () => boolean = () => false): boolean {
    const lock = join(stateDirectory, "lock");
    const request = join(lock, "install-request");
    if (!existsSync(request)) return false;
    try {
      const staged = installableCommit();
      if (!staged || staged !== readCommit("approved-commit")) return false;
      const owner = readFileSync(join(lock, "pid"), "utf8").trim();
      if (!/^[1-9]\d*$/u.test(owner)) return false;
      const token = `${owner} ${process.pid} ${staged}`;
      const command = readFileSync(request, "utf8").trim();
      if (command !== `probe ${token}` && command !== `quit ${token}`) return false;
      process.kill(Number(owner), 0);
      const busy = join(lock, "busy");
      if (existsSync(busy)) return false;
      if (holdsInstall(readiness(), inUse)) {
        writeFileSync(busy, token, { mode: 0o600 });
        return false;
      }
      if (command === `quit ${token}`) return true;
      writeFileSync(join(lock, "idle"), token, { mode: 0o600 });
    } catch {
      // The lock or the job can disappear at any time. Never quit on incomplete information.
    }
    return false;
  }

  return {
    status,
    check,
    approve,
    shouldQuitForInstall,
    installPending,
    reportStarted,
    reportLiveUiUpdates,
    retryWhenIdle,
  };
}

const pokebotsUpdateJob = createPokebotsUpdateJob({
  label: "app.pokebots.autoupdate",
  stateDirectory: join(homedir(), ".local", "state", "pokebots-autoupdate"),
  plist: join(homedir(), "Library", "LaunchAgents", "app.pokebots.autoupdate.plist"),
});

/** Local only: the job updates `/Applications/Pokebots.app` on this Mac (see `createPokebotsUpdateJob`). */
export function usesPokebotsUpdateJob(executable: string): boolean {
  return process.platform === "darwin" && executable.startsWith("/Applications/Pokebots.app/Contents/MacOS/");
}

export const pokebotsUpdateStatus = pokebotsUpdateJob.status;
export const checkPokebotsUpdate = pokebotsUpdateJob.check;
export const approvePokebotsUpdate = pokebotsUpdateJob.approve;
export const shouldQuitForPokebotsUpdate = pokebotsUpdateJob.shouldQuitForInstall;
export const pokebotsInstallPending = pokebotsUpdateJob.installPending;
export const reportPokebotsStarted = pokebotsUpdateJob.reportStarted;
export const reportPokebotsLiveUiUpdates = pokebotsUpdateJob.reportLiveUiUpdates;
export const retryPokebotsUpdateWhenIdle = pokebotsUpdateJob.retryWhenIdle;
