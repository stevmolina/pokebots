import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { UpdateOperationFailure } from "./update-service";

/**
 * Whether this instance may restart for a host-managed update right now.
 *
 * Every input is a point-in-time fact owned somewhere else; this module only combines them, so
 * the coordinator can poll one function. An open browser tab or a connected Team API client with
 * nothing moving never blocks: the clients reconnect after the restart.
 */
export interface RestartReadinessInput {
  /** Reasons from AgentService.hasActiveWork: turns, queued deliveries, drains, routines, channels, provider processes. */
  agentWork: string[];
  /** Reasons from HostService.describeRestartBlockers: connected streams, live browser views, moving host-side transfers. */
  hostBlockers: string[];
  /** Agent browser control sessions. */
  activeBrowserControls: number;
  /** A client-side file transfer moving in either direction. */
  activeFileTransfers: boolean;
  /** The updater itself is checking, downloading or installing. */
  updaterBusy: boolean;
  /** First initialization — including database migrations — has not succeeded yet. */
  initializationPending: boolean;
}

export interface RestartReadiness {
  safeToRestart: boolean;
  reasons: string[];
}

export function checkRestartReadiness(input: RestartReadinessInput): RestartReadiness {
  const reasons = [...input.agentWork, ...input.hostBlockers];
  if (input.activeBrowserControls > 0) reasons.push("browser-control");
  if (input.activeFileTransfers) reasons.push("file-transfer");
  if (input.updaterBusy) reasons.push("update-operation");
  if (input.initializationPending) reasons.push("initialization");
  return { safeToRestart: reasons.length === 0, reasons };
}

/**
 * The runner work of a joined server that cannot continue it: a server without
 * `session-runner-pause-v1` fails the turn when this computer goes away.
 */
export const RUNNER_WORK_WITHOUT_PAUSE = "session-runner-without-pause";

/**
 * What a restart that a person asked for still waits for: a stop here loses data or breaks the update.
 * Each ends by itself. All other work continues after the restart.
 */
const ALWAYS_WAITS_FOR: ReadonlySet<string> = new Set([
  "file-transfer",
  "update-operation",
  "initialization",
  "other",
  RUNNER_WORK_WITHOUT_PAUSE,
]);

/** The reasons that hold a restart that a person asked for. */
export function manualRestartBlockers({ safeToRestart, reasons }: RestartReadiness): string[] {
  if (safeToRestart) return [];
  // Not safe with no reason is unknown work.
  if (reasons.length === 0) return ["other"];
  return [...new Set(reasons.filter((reason) => ALWAYS_WAITS_FOR.has(reason)))];
}

/**
 * Installs the downloaded update, and marks first that the next start continues the turns that the
 * restart stops. The mark goes away only when the install stopped no work: after a failure in or after
 * the teardown, and while another install runs, it stays.
 */
export function installWithResumeMark(
  updater: { getStatus(): UpdateStatus; installUpdate(): Effect.Effect<void, UpdateOperationFailure> },
  resumeAgentsAfterRestart: (resume: boolean) => void,
): Effect.Effect<void, UpdateOperationFailure> {
  return Effect.suspend(() => {
    // The updater refuses it, and a mark must not replace the one of an install that runs.
    if (updater.getStatus().phase !== "ready") return updater.installUpdate();
    resumeAgentsAfterRestart(true);
    return updater.installUpdate().pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          const { phase, errorCode } = updater.getStatus();
          if (phase !== "installing" && errorCode !== "install_failed") resumeAgentsAfterRestart(false);
        }),
      ),
    );
  });
}

/**
 * Quits so that the next start continues the turns that the quit stops. A quit that does not start
 * takes the mark back, so a later normal quit does not continue them.
 */
export function quitIntoUpdate(options: {
  resumeAgentsAfterRestart: (resume: boolean) => void;
  quit: () => void;
  quitStarted: () => boolean;
}): boolean {
  options.resumeAgentsAfterRestart(true);
  try {
    options.quit();
  } finally {
    if (!options.quitStarted()) options.resumeAgentsAfterRestart(false);
  }
  return options.quitStarted();
}
