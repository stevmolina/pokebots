// What a client shows for the update of one server: desktop with a joined server, web and phone.

import type { HostUpdateProgress, HostUpdateStatus, HostUpdateStep } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";

export interface RunningServerUpdate {
  /** `restarting`: the server is away for the restart, so it cannot answer. */
  state: "updating" | "restarting";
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
  const percent = step === "download" ? (progress?.percent ?? status?.progress ?? null) : null;
  return { state: "updating", step, percent, secondsLeft: null };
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
