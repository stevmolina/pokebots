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
  /** AgentService.writingAnswer: an agent writes text to the user now. */
  writingAnswer?: boolean;
}

export interface RestartReadiness {
  safeToRestart: boolean;
  reasons: string[];
  /** An agent writes text to the user now. Not a reason: released clients show reasons, and the turn is one. */
  writingAnswer?: boolean;
}

export function checkRestartReadiness(input: RestartReadinessInput): RestartReadiness {
  const reasons = [...input.agentWork, ...input.hostBlockers];
  if (input.activeBrowserControls > 0) reasons.push("browser-control");
  if (input.activeFileTransfers) reasons.push("file-transfer");
  if (input.updaterBusy) reasons.push("update-operation");
  if (input.initializationPending) reasons.push("initialization");
  return { safeToRestart: reasons.length === 0, reasons, writingAnswer: input.writingAnswer === true };
}

/** How long a restart that the user asked for lets running agents work. They continue after it. */
export const TIMED_RESTART_AGENT_TIME_MS = 15_000;

/**
 * How much longer a timed restart waits for an answer that an agent writes at that moment. Stopped there,
 * the user sees half an answer. A stop during a tool step or while the agent thinks shows nothing.
 */
export const TIMED_RESTART_ANSWER_TIME_MS = 120_000;

/**
 * The runner work of a joined server that cannot continue it: a server without
 * `session-runner-pause-v1` fails the turn when this computer goes away.
 */
export const RUNNER_WORK_WITHOUT_PAUSE = "session-runner-without-pause";

/**
 * What a timed restart always waits for: a stop here loses data or breaks the update. Each ends by
 * itself. Other work continues after the restart, so it holds the restart for a short time only.
 */
const ALWAYS_WAITS_FOR: ReadonlySet<string> = new Set([
  "file-transfer",
  "update-operation",
  "initialization",
  "other",
  RUNNER_WORK_WITHOUT_PAUSE,
]);

/** Whether one of these reasons holds a timed restart with no limit. */
export function holdsTimedRestart(reasons: readonly string[]): boolean {
  return reasons.some((reason) => ALWAYS_WAITS_FOR.has(reason));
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
