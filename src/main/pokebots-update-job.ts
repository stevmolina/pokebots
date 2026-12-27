import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { decodeRecord } from "@pokebots/contracts/ipc-decoding";
import { sourceText } from "@pokebots/i18n/source";
import { holdsTimedRestart, type RestartReadiness, TIMED_RESTART_AGENT_TIME_MS } from "./update-readiness";

const run = promisify(execFile);

/** The job checks every 5 minutes, so 20 minutes without a sign of it means it does not run. */
const STALE_AFTER_MS = 20 * 60_000;
/** After sleep, launchd starts the missed run a moment after wake. Wait before calling the job off. */
const STALE_GRACE_MS = 2 * 60_000;
const LOADED_CHECK_EVERY_MS = 60_000;
/** A setup run reloads the job, which is unloaded for a moment. Two misses in a row mean it is off. */
const NOT_LOADED_MISSES = 2;
/**
 * How long an answer that an agent writes holds the quit. The job waits 60 seconds for the quit, then reads
 * the silence as an app that does not respond, so this must stay well below that.
 */
const ANSWER_HOLD_MS = 40_000;
/** Results of the job that Retry builds again. */
const FAILED_STATUSES = new Set(["build_failed", "install_failed", "launch_failed"]);

export interface PokebotsUpdateJobOptions {
  label: string;
  stateDirectory: string;
  plist: string;
  now?: () => number;
  /** How long running agents hold an approved install. */
  agentTimeMs?: number;
}

/**
 * The launchd job that installs new builds of Pokebots on Steven's Mac
 * (`scripts/custom-auto-update.sh`). It is local only: it updates the app that this Mac runs, from
 * this Mac's checkout, so a joined server or a web client has no such job and never sees this state.
 */
export function createPokebotsUpdateJob(options: PokebotsUpdateJobOptions) {
  const { label, stateDirectory, plist } = options;
  const now = options.now ?? Date.now;
  const service = `gui/${userInfo().uid}/${label}`;
  let lastLoadedCheck = Number.NEGATIVE_INFINITY;
  let loadedCheckRunning = false;
  let notLoadedMisses = 0;
  let staleSince: number | null = null;
  let retriedWait: number | null = null;
  /** When running agents stop holding the install of this approved build. */
  let agentDeadline: { commit: string; at: number } | null = null;
  /** The quit request that the job waits on, and when the app read it first. */
  let quitRequest: { token: string; at: number } | null = null;

  /** The time starts at the approval, or at the first request after a start of the app. */
  function agentTimeEnded(commit: string): boolean {
    if (agentDeadline?.commit !== commit)
      agentDeadline = { commit, at: now() + (options.agentTimeMs ?? TIMED_RESTART_AGENT_TIME_MS) };
    return now() >= agentDeadline.at;
  }

  function readCommit(name: "staged-commit" | "approved-commit" | "built-commit" | "failed-commit"): string | null {
    try {
      const commit = readFileSync(join(stateDirectory, name), "utf8").trim();
      return /^[0-9a-f]{40}$/.test(commit) ? commit : null;
    } catch {
      return null;
    }
  }

  const enabled = () => existsSync(join(stateDirectory, "manual-updates"));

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
      await run("/bin/launchctl", ["print", service], { timeout: 5_000 });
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
      void run("/bin/launchctl", ["kickstart", service], { timeout: 5_000 }).catch(() => undefined);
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

  // A kickstart can race a finishing job. Do not leave a saved approval on "Restarting"
  // forever if no installer took it. A live copy can legitimately take longer.
  function approvalStalled(): boolean {
    try {
      return (
        now() - statSync(join(stateDirectory, "approved-commit")).mtimeMs >= STALE_GRACE_MS &&
        !existsSync(join(stateDirectory, "lock"))
      );
    } catch {
      return false;
    }
  }

  // Only a confirmed busy reply gets an early retry. A silent app must never start a retry loop.
  // Agent work does not hold an approved install, so only the other reasons delay the retry.
  function retryWhenIdle(readiness: () => RestartReadiness): boolean {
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
      if (wait === retriedWait || holdsTimedRestart(blockersOf(readiness()))) return false;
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
        await run("/bin/launchctl", ["bootstrap", `gui/${userInfo().uid}`, plist], { timeout: 5_000 }).catch(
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
    await run("/bin/launchctl", ["kickstart", service], { timeout: 5_000 }).catch(() => undefined);
  }

  function approve(): Promise<void> {
    const staged = installableCommit();
    if (!staged) throw new Error(sourceText("error.update.notReady"));
    const pending = join(stateDirectory, "approved-commit.new");
    writeFileSync(pending, `${staged}\n`, { mode: 0o600 });
    renameSync(pending, join(stateDirectory, "approved-commit"));
    agentDeadline = null;
    agentTimeEnded(staged);
    return check();
  }

  // The job asks before copying the bundle, then asks again just before the swap. Only the
  // app can check for new turns and initiate its own quit in the same event loop turn.
  // The user approved the install, so running agents hold it for a short time only: the bundle is
  // copied while they work, and the quit waits for them without a reply. The job waits 60 seconds
  // for the quit. Work that a stop would lose gets a busy reply, and the job asks again later.
  function shouldQuitForInstall(readiness: () => RestartReadiness): boolean {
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
      const work = readiness();
      const blockers = blockersOf(work);
      if (holdsTimedRestart(blockers)) {
        writeFileSync(busy, token, { mode: 0o600 });
        return false;
      }
      const timeEnded = agentTimeEnded(staged);
      if (command === `quit ${token}`) {
        if (quitRequest?.token !== token) quitRequest = { token, at: now() };
        if (blockers.length === 0) return true;
        return timeEnded && (!work.writingAnswer || now() - quitRequest.at >= ANSWER_HOLD_MS);
      }
      writeFileSync(join(lock, "idle"), token, { mode: 0o600 });
    } catch {
      // The lock or the job can disappear at any time. Never quit on incomplete information.
    }
    return false;
  }

  return { status, check, approve, shouldQuitForInstall, retryWhenIdle };
}

/** An app that is not safe to restart and gives no reason has unknown work, which always holds. */
function blockersOf({ safeToRestart, reasons }: RestartReadiness): readonly string[] {
  return safeToRestart ? [] : reasons.length > 0 ? reasons : ["other"];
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
export const retryPokebotsUpdateWhenIdle = pokebotsUpdateJob.retryWhenIdle;
