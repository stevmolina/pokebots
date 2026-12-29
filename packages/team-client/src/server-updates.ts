// What a client shows for the update of one server: desktop with a joined server, web and phone.

import type {
  HostUpdateProgress,
  HostUpdateStatus,
  HostUpdateStep,
  UpdateRestartRequest,
} from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";

export interface RunningServerUpdate {
  /**
   * `scheduled`: the update is ready and the host waits for a quiet time, so nothing runs yet.
   * `restarting`: the server is away for the restart, so it cannot answer.
   */
  state: "scheduled" | "updating" | "restarting";
  step: HostUpdateStep | null;
  /** An integer from 0 to 100 while the step is `download`, or null. */
  percent: number | null;
  /** The seconds until a restarting server is back, or null when the server never said. */
  secondsLeft: number | null;
}

/**
 * The running update of a server. `progress` is the last answer of a host with
 * `host-update-progress-v1`; without it only the phase names the step. `restartSeconds` is the last
 * time that the host gave before it went away, and `awaySeconds` is how long the restart has run,
 * null while the server has not started it.
 */
export function runningServerUpdate(input: {
  status: HostUpdateStatus | null;
  progress: HostUpdateProgress | null;
  restartSeconds: number | null;
  awaySeconds: number | null;
}): RunningServerUpdate {
  const { status, progress, restartSeconds, awaySeconds } = input;
  if (awaySeconds !== null) {
    const left = restartSeconds === null ? 0 : restartSeconds - awaySeconds;
    return { state: "restarting", step: "restart", percent: null, secondsLeft: left > 0 ? left : null };
  }
  const phase = status?.phase === "downloading" ? "download" : status?.phase === "installing" ? "restart" : null;
  const step = progress?.step ?? phase;
  if (step === null && status && updateScheduled(status))
    return { state: "scheduled", step: null, percent: null, secondsLeft: null };
  const percent = step === "download" ? (progress?.percent ?? status?.progress ?? null) : null;
  return { state: "updating", step, percent, secondsLeft: null };
}

/** True while the host only holds a ready update for a quiet time. A click with `timed` starts it now. */
function updateScheduled({ phase, restart }: HostUpdateStatus): boolean {
  if (phase !== "ready" || restart?.mode !== "when-idle") return false;
  // An older host names no step for its backup copy, only this reason.
  return restart.waitingFor.length > 0 && !restart.waitingFor.includes("backup");
}

/** Why a server cannot be updated from a client: the host's own answer, or null. */
export function serverUpdateRefusal(status: HostUpdateStatus): "unsupported" | "managed" | "disabled" | null {
  if (status.phase === "unsupported") return "unsupported";
  return status.remoteUpdates === "allowed" ? null : status.remoteUpdates;
}

/**
 * What a failed request says: the user's role does not allow it (`denied`), the host does not take
 * updates from a client (`refused`), or neither (null). The host sends the English text of its error.
 */
export function updateErrorRefusal(error: unknown): "denied" | "refused" | null {
  const message = error instanceof Error ? error.message : "";
  if (message.includes(sourceText("error.team.adminRequired"))) return "denied";
  const refusals = [sourceText("error.update.remoteDisabled"), sourceText("error.update.managedByHost")];
  return refusals.some((text) => message.includes(text)) ? "refused" : null;
}

/** True when the host can install `status.availableVersion`, also while it does so. */
export function updateAvailable(status: HostUpdateStatus): boolean {
  return (
    status.remoteUpdates === "allowed" &&
    status.availableVersion !== null &&
    status.availableVersion !== status.currentVersion &&
    status.phase !== "unsupported" &&
    status.phase !== "up-to-date" &&
    status.errorCode !== "install_failed"
  );
}

/** True when a start installs a version. A host whose backup copy failed keeps the version and tries again. */
export function updateInstallable(status: HostUpdateStatus): boolean {
  return updateAvailable(status.phase === "ready" ? { ...status, errorCode: null } : status);
}

/** The wait between two reads of a host that checks for a new version. */
export const SERVER_UPDATE_CHECK_POLL_MS = 1000;
/** How many times the answer of a check for a new version is read. */
export const SERVER_UPDATE_CHECK_READS = 30;

/**
 * What a server answered to a request to update:
 * - `started`: the host downloads or restarts.
 * - `current`: the host has no newer version now.
 * - `refused`: the host cannot update this way. `reason` says why.
 * - `unreachable`: no answer, or the host could not look for a new version. Ask again later.
 * - `updated`: the host runs another version than at the first ask, so it installed an update since.
 */
export type ServerUpdateAnswer = "started" | "current" | "refused" | "unreachable" | "updated";

export type ServerUpdateRefusal =
  | { kind: "unsupported" | "managed" | "disabled" | "install_failed" }
  | { kind: "denied" | "refused"; error: unknown };

export interface ServerUpdateVerdict {
  answer: ServerUpdateAnswer;
  /** The version that the host runs; null when it gave no answer. */
  version: string | null;
  reason?: ServerUpdateRefusal;
}

export interface ServerUpdateAskCalls {
  getStatus: () => Promise<HostUpdateStatus>;
  check: () => Promise<HostUpdateStatus>;
  start: (mode: UpdateRestartRequest) => Promise<unknown>;
  /** Starts the update that `status` offers, and says how that went. */
  launch: (status: HostUpdateStatus) => Promise<"started" | "refused" | "unreachable">;
  /** The status that the check ended with. */
  observe?: (status: HostUpdateStatus) => void;
}

/**
 * Asks the host for a new version now and starts it, whatever the client read before. The last read
 * can be hours old, so a server can be out of date with no sign of it. `mode` is `timed` for a click
 * that asks now, and `when-idle` for a request that no person asks for at this moment. `since` is the
 * version that the host ran at the first ask of this request.
 */
export async function askServerUpdate(
  calls: ServerUpdateAskCalls,
  mode: "timed" | "when-idle",
  since?: string,
): Promise<ServerUpdateVerdict> {
  let version: string | null = null;
  const answer = (value: ServerUpdateAnswer, reason?: ServerUpdateRefusal): ServerUpdateVerdict =>
    reason ? { answer: value, version, reason } : { answer: value, version };
  try {
    let status = await calls.getStatus();
    version = status.currentVersion;
    if (since !== undefined && version !== since) return answer("updated");
    // A second request would replace the restart that the host has scheduled, also with a later one.
    if (mode === "when-idle" && status.restart) return answer("started");
    const refusal = serverUpdateRefusal(status);
    if (refusal) return answer("refused", { kind: refusal });
    if (!updateInstallable(status) && status.phase !== "checking") status = await calls.check();
    for (let reads = 0; status.phase === "checking" && reads < SERVER_UPDATE_CHECK_READS; reads += 1) {
      await new Promise((done) => setTimeout(done, SERVER_UPDATE_CHECK_POLL_MS));
      status = await calls.getStatus();
    }
    calls.observe?.(status);
    if (updateInstallable(status)) return answer(await calls.launch(status));
    if (status.errorCode === "install_failed") return answer("refused", { kind: "install_failed" });
    // A click also starts now an update that only waits for idle.
    if (mode === "timed" && status.restart?.mode === "when-idle") {
      await calls.start(mode);
      return answer("started");
    }
    return answer(status.phase === "up-to-date" ? "current" : "unreachable");
  } catch (error) {
    const refusal = updateErrorRefusal(error);
    // A host that restarts or goes offline cannot answer.
    return refusal ? answer("refused", { kind: refusal, error }) : answer("unreachable");
  }
}
