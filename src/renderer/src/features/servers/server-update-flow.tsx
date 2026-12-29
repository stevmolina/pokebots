import type {
  AgentApproval,
  HostAdminDesktopApi,
  HostUpdateProgress,
  HostUpdateStatus,
  HostUpdateStep,
  UpdateRestartMode,
  UpdateRestartRequest,
} from "@pokebots/contracts/ipc";
import { runningServerUpdate, serverUpdateRefusal, updateErrorRefusal } from "@pokebots/team-client/server-updates";
import { toast } from "@pokebots/ui";
import {
  type ServerUpdateApproval,
  type ServerUpdateBusy,
  ServerUpdateDialog,
  type ServerUpdateDownload,
  type ServerUpdateFailure,
  type ServerUpdateStage,
  type ServerUpdateView,
} from "@pokebots/ui/features/servers/ServerUpdateDialog";
import { restartReasonKey } from "@pokebots/ui/features/updates/restart-reasons";
import { currentText } from "@pokebots/ui/text";
import { createEffect, createMemo, createRoot, createSignal, createStore, flush, onSettled, untrack } from "solid-js";
import type { HostRestartView } from "../updates/host-restart-toast";
import { statusAlertsShown } from "../updates/status-alerts";
import type { HostUpdateCalls } from "./ServerUpdatePanel";

/**
 * The OpenBot update of a joined server (`host-update-v1`), from the offer to the server back online.
 * The host sends no progress event, so the status is read again while the update runs. Starting or
 * restarting an update hides the dialog automatically into a live notice that opens it again. The
 * update outlives Server Settings and the dialog.
 */

export interface ServerUpdateTarget {
  serverId: string;
  name: string;
  /** A member can only request an update that waits for idle agents. */
  canManage: boolean;
  /** The host has `host-update-timed-v1`: its agents get a short time, then continue after the restart. */
  timed?: boolean;
  calls: Pick<HostUpdateCalls, "getUpdateStatus" | "checkForUpdate" | "startUpdate" | "cancelUpdate"> &
    Partial<Pick<HostAdminDesktopApi, "getUpdateProgress">>;
}

interface ServerUpdateOutcome {
  name: string;
  state: "updated" | "failed" | "refused" | "denied";
  /** Why it failed. */
  detail: string | null;
}

interface Flow {
  name: string;
  canManage: boolean;
  status: HostUpdateStatus;
  /** The version that the update installs. */
  version: string;
  /** When the download or the restart started; null while the update waits for the user. */
  startedAt: number | null;
  elapsedSeconds: number;
  /** The host announced the restart, or its connection dropped while the update ran. */
  restarting: boolean;
  wentDown: boolean;
  /** The last step of a host with `host-update-progress-v1`, and the time its installs keep it away. */
  progress: HostUpdateProgress | null;
  restartSeconds: number | null;
  /** When the restart began, and how long it has run. */
  awaySince: number | null;
  awaySeconds: number | null;
  /** Set with `error` when the host or the user's role refused the request. */
  refusal: "denied" | "refused" | null;
  /** The restart gives running agents a short time only. */
  timed: boolean;
  result: "online" | "failed" | null;
  failure: ServerUpdateFailure | null;
  busy: ServerUpdateBusy | null;
  error: string | null;
}

interface Runtime {
  calls: ServerUpdateTarget["calls"];
  /** Bumped when the flow ends, so a late answer is dropped. */
  generation: number;
  poll: ReturnType<typeof setTimeout> | undefined;
  clock: ReturnType<typeof setInterval> | undefined;
  limit: ReturnType<typeof setTimeout> | undefined;
  disposeNotice: (() => void) | undefined;
  /** A progress read is on its way. */
  readingProgress?: boolean;
}

/** How often the status is read while the update runs. */
const POLL_MS = 1000;
/** How often an offer reads the status, so a download that runs by itself shows. */
const OFFER_POLL_MS = 15_000;
/** The wait after a read failed, so a host that restarts is not asked every second. */
const RETRY_MS = 5000;
/** A host that is not back online by then did not restart. */
const RESTART_LIMIT_MS = 10 * 60_000;
/** How many times the answer of a check for a new version is read, one second apart. */
const CHECK_READS = 30;

const [flows, setFlows] = createStore<Record<string, Flow>>({});
const [openId, setOpenId] = createSignal<string | null>(null);
const runtimes = new Map<string, Runtime>();
const [approvalServers, setApprovalServers] = createSignal<ReadonlySet<string>>(new Set());
/** The version that each joined server can update to, from its last status read. The header shows it. */
const [available, setAvailable] = createStore<Record<string, string>>({});
/**
 * Each joined server whose update status this session read, for the Updates list: its name, and
 * whether its last status was a failed download or install.
 */
const [checked, setChecked] = createStore<Record<string, { name: string; failed: boolean }>>({});
/** The calls and the last status of each server in `available`, so the header can open its update. */
const known = new Map<string, { target: ServerUpdateTarget; status: HostUpdateStatus }>();
/** How the last update of each server ended in this session, for the Updates list. */
const [outcomes, setOutcomes] = createStore<Record<string, ServerUpdateOutcome>>({});
/** The server that the user entered last. An offer for an earlier server is dropped. */
let entered: string | null = null;

const noticeId = (serverId: string) => `server-update:${serverId}`;

function offerable(status: HostUpdateStatus): boolean {
  if (status.remoteUpdates !== "allowed" || status.restart || !status.availableVersion) return false;
  return (
    status.phase === "available" ||
    // The host checks for a new version again on a timer, and keeps the version it found.
    status.phase === "checking" ||
    status.phase === "downloading" ||
    status.phase === "ready" ||
    (status.phase === "error" && status.errorCode === "download_failed")
  );
}

/** True while this session follows the update of `serverId`. Its restart notices then stay quiet. */
export function followsServerUpdate(serverId: string): boolean {
  return flows[serverId] !== undefined;
}

/** The last status that the update of `serverId` read, so Server Settings shows the same one. */
export function serverUpdateStatus(serverId: string): HostUpdateStatus | null {
  return flows[serverId]?.status ?? null;
}

/** True when the host can install `status.availableVersion`, also while it does so. */
function updatable(status: HostUpdateStatus): boolean {
  return (
    status.remoteUpdates === "allowed" &&
    status.availableVersion !== null &&
    status.availableVersion !== status.currentVersion &&
    status.phase !== "unsupported" &&
    status.phase !== "up-to-date" &&
    status.errorCode !== "install_failed"
  );
}

function note(target: ServerUpdateTarget, status: HostUpdateStatus): void {
  const id = target.serverId;
  const failed =
    status.remoteUpdates === "allowed" &&
    status.phase === "error" &&
    (status.errorCode === "download_failed" || status.errorCode === "install_failed");
  const seen = untrack(() => checked[id]);
  if (status.remoteUpdates !== "allowed" || status.phase === "unsupported" || status.errorCode === "check_failed") {
    if (seen)
      setChecked((draft) => {
        delete draft[id];
      });
  } else if (seen?.name !== target.name || seen.failed !== failed)
    setChecked((draft) => {
      draft[id] = { name: target.name, failed };
    });
  const version = updatable(status) ? status.availableVersion : null;
  if (version) known.set(id, { target, status });
  else known.delete(id);
  // A host that takes updates again is no longer the one that refused.
  const outcome = untrack(() => outcomes[id]?.state);
  if (status.remoteUpdates === "allowed" && (outcome === "refused" || outcome === "denied")) setOutcome(id, null);
  if (untrack(() => available[id]) === (version ?? undefined)) return;
  setAvailable((draft) => {
    if (version) draft[id] = version;
    else delete draft[id];
  });
}

async function readStatus(target: ServerUpdateTarget): Promise<HostUpdateStatus | null> {
  try {
    const status = await target.calls.getUpdateStatus(target.serverId);
    note(target, status);
    return status;
  } catch {
    // A host that restarts or goes offline cannot answer; its next connection reads again.
    return null;
  }
}

/** The header state of `serverId`: the version that it can update to, and whether the update runs. */
export function serverUpdateBadge(serverId: string): { version: string; running: boolean } | null {
  const flow = flows[serverId];
  if (flow && running(flow)) return { version: flow.version, running: true };
  const version = available[serverId];
  return version ? { version, running: false } : null;
}

export interface ServerUpdateRow {
  serverId: string;
  name: string;
  state: "available" | "updating" | "restarting" | "updated" | "failed" | "refused" | "denied" | "current";
  /** The step, percent and time left of a running update. */
  step?: HostUpdateStep | null;
  percent?: number | null;
  secondsLeft?: number | null;
  /** Why the last update failed, when this session knows it. */
  detail: string | null;
  /** True when `showServerUpdate` opens the update here. Otherwise Server Settings > Updates holds it. */
  opensHere: boolean;
}

/**
 * The update state of each joined server that this session read, for the one Updates row of the
 * sidebar. Only a server whose owner, admin or permitted member may update it is read, so the list
 * holds no server that the user cannot update.
 */
export function serverUpdateRows(): ServerUpdateRow[] {
  return [...new Set([...Object.keys(checked), ...Object.keys(outcomes)])].map((serverId) => {
    const entry = checked[serverId];
    const outcome = outcomes[serverId];
    const flow = flows[serverId];
    const row = {
      serverId,
      name: entry?.name ?? outcome?.name ?? "",
      detail: outcome?.detail ?? null,
      opensHere: runtimes.has(serverId) || known.has(serverId),
    };
    if (flow && running(flow)) {
      const { state, step, percent, secondsLeft } = progressOf(flow);
      return { ...row, detail: null, state, step, percent, secondsLeft };
    }
    if (outcome?.state === "refused" || outcome?.state === "denied") return { ...row, state: outcome.state };
    if (flow?.result === "failed" || outcome?.state === "failed" || (!flow && entry?.failed))
      return { ...row, state: "failed" };
    if (available[serverId]) return { ...row, state: "available" };
    return { ...row, state: outcome?.state ?? "current" };
  });
}

function setOutcome(serverId: string, outcome: ServerUpdateOutcome | null): void {
  setOutcomes((draft) => {
    if (outcome) draft[serverId] = outcome;
    else delete draft[serverId];
  });
}

/**
 * Reads the update status of a joined server for the header, with no dialog. An update that a person
 * asked for and that still runs is followed again, as after a restart of this app.
 */
export async function checkServerUpdate(target: ServerUpdateTarget): Promise<void> {
  const status = await readStatus(target);
  if (status?.restart?.requestedBy && !runtimes.has(target.serverId)) begin(target, status, false);
}

/**
 * Entering a server reads its update for the sidebar even when automatic dialogs are off.
 * Null is a server with no update access; it drops the offer of the server entered before.
 */
export async function offerServerUpdate(target: ServerUpdateTarget | null): Promise<void> {
  entered = target?.serverId ?? null;
  if (!target) return;
  const id = target.serverId;
  // A running update keeps its notice and the header button.
  if (runtimes.has(id)) return;
  const status = await readStatus(target);
  if (!statusAlertsShown() || !status || entered !== id || runtimes.has(id) || !offerable(status)) return;
  begin(target, status);
}

/** Opens the update dialog of `target`, or shows the update that already runs there. */
export function openServerUpdate(target: ServerUpdateTarget, status: HostUpdateStatus): void {
  note(target, status);
  if (runtimes.has(target.serverId)) {
    show(target.serverId);
    return;
  }
  if (!status.availableVersion) return;
  begin(target, status);
}

/** The header action: shows the update of `serverId`, or reads its status again and offers it. */
export async function showServerUpdate(serverId: string): Promise<void> {
  if (runtimes.has(serverId)) {
    show(serverId);
    return;
  }
  const entry = known.get(serverId);
  if (!entry) return;
  const status = await readStatus(entry.target);
  if (status && updatable(status) && !runtimes.has(serverId)) begin(entry.target, status);
}

/**
 * Starts the update of `serverId` directly without opening its confirmation dialog. Only a server whose
 * last status had a new version starts.
 */
export async function startServerUpdate(serverId: string, mode: UpdateRestartRequest = "timed"): Promise<boolean> {
  const entry = known.get(serverId);
  if (!entry) {
    const flow = flows[serverId];
    return flow !== undefined && running(flow);
  }
  const status = await readStatus(entry.target);
  return status !== null && installable(status) && launch(entry.target, status, mode);
}

/**
 * The Update button of one server in the Updates list. It works as "Update all" does: agents get a short
 * time and continue after the restart, with no question first. A member's update waits for idle agents.
 * A running update, or one that did not start, opens its dialog.
 */
export async function updateListedServer(row: ServerUpdateRow, canAdminister: boolean): Promise<void> {
  const ready = row.state === "available" || row.state === "failed";
  if (ready && (await startServerUpdate(row.serverId, canAdminister ? "timed" : "when-idle"))) return;
  await showServerUpdate(row.serverId);
}

/**
 * What a server answered to a request to update:
 * - `started`: the host downloads or restarts, and the notice follows it.
 * - `current`: the host has no newer version now.
 * - `refused`: the host cannot update this way. The Updates list says why.
 * - `unreachable`: no answer, or the host could not look for a new version. Ask again later.
 * - `updated`: the host runs another version than at the first ask, so it installed an update since.
 */
type ServerUpdateAnswer = "started" | "current" | "refused" | "unreachable" | "updated";

export interface ServerUpdateAsk {
  answer: ServerUpdateAnswer;
  /** The version that the host runs; null when it gave no answer. */
  version: string | null;
}

/**
 * Asks the host for a new version now and starts it, whatever this session read before. The last read can
 * be hours old, so a server can be out of date with no sign of it here.
 */
export async function requestServerUpdate(
  target: ServerUpdateTarget,
  /** `timed` for a click that asks now; `when-idle` for a request that no person asks for at this moment. */
  mode: "timed" | "when-idle",
  /** The version that the host ran at the first ask of this request. */
  since?: string,
): Promise<ServerUpdateAsk> {
  const id = target.serverId;
  const flow = flows[id];
  // A click also starts now an update that only waits for idle.
  const upgrades = (status: HostUpdateStatus) => mode === "timed" && status.restart?.mode === "when-idle";
  if (flow && running(flow) && !(stageOf(flow) === "waiting" && upgrades(flow.status)))
    return { answer: "started", version: flow.status.currentVersion };
  let version: string | null = null;
  const answer = (value: ServerUpdateAnswer): ServerUpdateAsk => ({ answer: value, version });
  const refuse = (detail: string, state: "failed" | "refused" | "denied" = "refused"): ServerUpdateAsk => {
    setOutcome(id, { name: target.name, state, detail });
    return answer("refused");
  };
  try {
    let status = await target.calls.getUpdateStatus(id);
    version = status.currentVersion;
    if (since !== undefined && version !== since) return answer("updated");
    // A second request would replace the restart that the host has scheduled, also with a later one.
    if (mode === "when-idle" && status.restart) return answer("started");
    const { t } = currentText();
    const refusal = serverUpdateRefusal(status);
    if (refusal === "unsupported") return refuse(t("server.update.unsupportedTitle", { name: target.name }));
    if (refusal) return refuse(t(refusal === "managed" ? "server.update.managedTitle" : "server.update.disabledTitle"));
    if (!installable(status) && status.phase !== "checking") status = await target.calls.checkForUpdate(id);
    for (let reads = 0; status.phase === "checking" && reads < CHECK_READS; reads += 1) {
      await new Promise((done) => setTimeout(done, POLL_MS));
      status = await target.calls.getUpdateStatus(id);
    }
    note(target, status);
    if (installable(status)) {
      if (await launch(target, status, mode)) return answer("started");
      flush();
      // A start that the host or the user's role refused gets the same answer again, so it is not repeated.
      const outcome = untrack(() => outcomes[id]?.state);
      return answer(outcome === "refused" || outcome === "denied" ? "refused" : "unreachable");
    }
    if (status.errorCode === "install_failed")
      return refuse(t("server.update.status.installFailed", { name: target.name }), "failed");
    if (upgrades(status)) {
      await target.calls.startUpdate(mode, id);
      return answer("started");
    }
    return answer(status.phase === "up-to-date" ? "current" : "unreachable");
  } catch (error) {
    const refusal = updateErrorRefusal(error);
    const { errorMessage, t } = currentText();
    if (refusal) return refuse(errorMessage(error, t("server.settings.actionFailed")), refusal);
    // A host that restarts or goes offline cannot answer.
    return answer("unreachable");
  }
}

/** True when a start installs a version. A host whose backup copy failed keeps the version and tries again. */
function installable(status: HostUpdateStatus): boolean {
  return updatable(status.phase === "ready" ? { ...status, errorCode: null } : status);
}

async function launch(target: ServerUpdateTarget, status: HostUpdateStatus, mode: UpdateRestartRequest) {
  const id = target.serverId;
  if (!runtimes.has(id)) begin(target, status, false);
  // A store write shows after a flush only, and the start reads the new flow.
  flush();
  const flow = flows[id];
  if (!flow) return false;
  if ((flow.restarting || flow.wentDown) && !flow.result) return true;
  setOutcome(id, null);
  reopen(id);
  setFlows((draft) => {
    const current = draft[id];
    if (current) current.timed = mode === "timed" && target.timed === true;
  });
  flush();
  await act(id, "start", (runtime) => runtime.calls.startUpdate(mode, id), { autoHide: true });
  flush();
  const next = flows[id];
  if (!next) return false;
  if (next.error) setOutcome(id, { name: target.name, state: next.refusal ?? "failed", detail: next.error });
  const started = running(next);
  // An offer that did not start has no notice to end it.
  if (openId() !== id) {
    if (started) hide(id, next);
    else end(id);
  }
  return started;
}

/** A retry after a failure starts a new update. */
function reopen(id: string): void {
  if (!flows[id]?.result) return;
  setFlows((draft) => {
    const current = draft[id];
    if (!current) return;
    current.result = null;
    current.failure = null;
    current.wentDown = false;
    current.restarting = false;
    current.awaySince = null;
    current.awaySeconds = null;
  });
}

function begin(target: ServerUpdateTarget, status: HostUpdateStatus, openDialog = true): void {
  const id = target.serverId;
  runtimes.set(id, {
    calls: target.calls,
    generation: 0,
    poll: undefined,
    clock: undefined,
    limit: undefined,
    disposeNotice: undefined,
  });
  const flow: Flow = {
    name: target.name,
    canManage: target.canManage,
    status,
    version: status.availableVersion ?? status.currentVersion,
    startedAt: null,
    elapsedSeconds: 0,
    restarting: false,
    wentDown: false,
    progress: null,
    restartSeconds: null,
    awaySince: null,
    awaySeconds: null,
    refusal: null,
    timed: false,
    result: null,
    failure: null,
    busy: null,
    error: null,
  };
  setFlows((draft) => {
    draft[id] = { ...flow };
  });
  // The store shows the new flow in a later read only.
  apply(id, status, flow);
  if (openDialog) show(id);
}

function stageOf(flow: Flow): ServerUpdateStage {
  if (flow.result) return flow.result;
  if (flow.wentDown || flow.restarting || flow.status.phase === "installing") return "restarting";
  if (flow.status.restart) return flow.status.phase === "ready" ? "waiting" : "downloading";
  return "offer";
}

function progressOf(flow: Flow) {
  return runningServerUpdate({
    status: flow.status,
    progress: flow.progress,
    restartSeconds: flow.restartSeconds,
    awaySeconds: flow.restarting || flow.wentDown ? flow.awaySeconds : null,
  });
}

/** Reads the step beside the status. The time it gives is kept for the restart, when the host is away. */
async function readProgress(id: string): Promise<void> {
  const runtime = runtimes.get(id);
  if (!runtime?.calls.getUpdateProgress || runtime.readingProgress) return;
  runtime.readingProgress = true;
  try {
    const progress = await runtime.calls.getUpdateProgress(id);
    if (runtimes.get(id) !== runtime) return;
    setFlows((draft) => {
      const current = draft[id];
      if (!current) return;
      current.progress = progress;
      current.restartSeconds = progress?.restartSeconds ?? current.restartSeconds;
    });
  } catch {
    // A host that restarts cannot answer. The last step stays.
  } finally {
    runtime.readingProgress = false;
  }
}

/** Counts the restart from the first sign of it. */
function startAway(id: string): void {
  setFlows((draft) => {
    const current = draft[id];
    if (!current || current.awaySince !== null) return;
    current.awaySince = Date.now();
    current.awaySeconds = 0;
  });
  startClock(id);
}

function downloadOf(flow: Flow): ServerUpdateDownload {
  const { phase, errorCode, restart } = flow.status;
  if (flow.result === "online" || flow.wentDown || flow.restarting) return "done";
  if (phase === "downloading" || ((phase === "checking" || phase === "available") && restart)) return "running";
  if (phase === "ready" || phase === "installing") return "done";
  return phase === "error" && errorCode === "download_failed" ? "failed" : "pending";
}

function running(flow: Flow): boolean {
  const stage = stageOf(flow);
  return stage === "downloading" || stage === "waiting" || stage === "restarting";
}

function apply(id: string, status: HostUpdateStatus, stored: Flow | undefined = flows[id]): Flow | null {
  if (!stored || stored.result) return null;
  const runtime = runtimes.get(id);
  if (runtime) note({ serverId: id, name: stored.name, canManage: stored.canManage, calls: runtime.calls }, status);
  // A store write shows in a later read only, so the checks below read this copy.
  const flow: Flow = {
    ...stored,
    status,
    version: stored.wentDown ? stored.version : (status.availableVersion ?? stored.version),
  };
  // A server switch or a short drop also reads as down. A host that still waits to restart did not restart.
  if (flow.wentDown && status.restart && status.phase !== "installing") {
    flow.wentDown = false;
    if (!flow.restarting)
      setFlows((draft) => {
        const current = draft[id];
        if (!current) return;
        current.awaySince = null;
        current.awaySeconds = null;
      });
    if (runtime?.limit !== undefined && !flow.restarting) {
      clearTimeout(runtime.limit);
      runtime.limit = undefined;
    }
    setFlows((draft) => {
      const current = draft[id];
      if (current) current.wentDown = false;
    });
  }
  // The first answer after the restart tells whether the new version runs.
  if (flow.wentDown) {
    setFlows((draft) => {
      const current = draft[id];
      if (current) current.status = status;
    });
    if (status.currentVersion === flow.version) finish(id, "online", null);
    else finish(id, "failed", "version");
    return null;
  }
  setFlows((draft) => {
    const current = draft[id];
    if (!current) return;
    current.status = status;
    if (status.availableVersion) current.version = status.availableVersion;
  });
  if (status.errorCode === "install_failed") {
    finish(id, "failed", "install");
    return null;
  }
  const started = flow.startedAt !== null;
  if (status.phase === "error" && started) {
    finish(id, "failed", "download");
    return null;
  }
  // An update that ends before this session started it, such as one installed from the host.
  if (!running(flow) && !offerable(status) && status.phase !== "error") {
    end(id);
    return null;
  }
  if (running(flow)) {
    startClock(id);
    void readProgress(id);
  } else stopClock(id);
  schedulePoll(id, flow);
  return flow;
}

function schedulePoll(id: string, flow: Flow | undefined = flows[id], delay?: number): void {
  const runtime = runtimes.get(id);
  if (!runtime || !flow) return;
  if (runtime.poll !== undefined) clearTimeout(runtime.poll);
  runtime.poll = undefined;
  if (flow.result) return;
  const generation = runtime.generation;
  runtime.poll = setTimeout(
    () => {
      runtime.poll = undefined;
      void read(id, generation);
    },
    delay ??
      (flow.wentDown
        ? RETRY_MS
        : stageOf(flow) === "offer" && downloadOf(flow) !== "running"
          ? OFFER_POLL_MS
          : POLL_MS),
  );
}

async function read(id: string, generation: number): Promise<void> {
  const runtime = runtimes.get(id);
  if (!runtime || runtime.generation !== generation) return;
  try {
    const status = await runtime.calls.getUpdateStatus(id);
    if (runtime.generation === generation) apply(id, status);
  } catch {
    // A host that restarts cannot answer. Its connection tells when it is back.
    if (runtime.generation === generation) schedulePoll(id, flows[id], RETRY_MS);
  }
}

function startClock(id: string): void {
  const runtime = runtimes.get(id);
  if (!runtime || runtime.clock !== undefined) return;
  const startedAt = Date.now();
  setFlows((draft) => {
    const current = draft[id];
    if (!current) return;
    current.startedAt = startedAt;
    current.elapsedSeconds = 0;
  });
  runtime.clock = setInterval(() => {
    setFlows((draft) => {
      const current = draft[id];
      if (!current) return;
      current.elapsedSeconds = Math.floor((Date.now() - startedAt) / 1000);
      if (current.awaySince !== null) current.awaySeconds = Math.floor((Date.now() - current.awaySince) / 1000);
    });
  }, 1000);
}

function stopClock(id: string): void {
  const runtime = runtimes.get(id);
  if (runtime?.clock !== undefined) clearInterval(runtime.clock);
  if (runtime) runtime.clock = undefined;
  if (flows[id]?.startedAt !== null)
    setFlows((draft) => {
      const current = draft[id];
      if (current) current.startedAt = null;
    });
}

/** The restart has a limit from the moment it starts. */
function startRestartLimit(id: string): void {
  const runtime = runtimes.get(id);
  if (!runtime || runtime.limit !== undefined) return;
  runtime.limit = setTimeout(() => {
    runtime.limit = undefined;
    finish(id, "failed", "restart");
  }, RESTART_LIMIT_MS);
}

function stopTimers(runtime: Runtime): void {
  runtime.generation += 1;
  if (runtime.poll !== undefined) clearTimeout(runtime.poll);
  if (runtime.clock !== undefined) clearInterval(runtime.clock);
  if (runtime.limit !== undefined) clearTimeout(runtime.limit);
  runtime.poll = undefined;
  runtime.clock = undefined;
  runtime.limit = undefined;
}

function finish(id: string, result: "online" | "failed", failure: ServerUpdateFailure | null): void {
  const runtime = runtimes.get(id);
  const flow = flows[id];
  if (!runtime || !flow) return;
  stopTimers(runtime);
  setFlows((draft) => {
    const current = draft[id];
    if (!current) return;
    current.result = result;
    current.failure = failure;
    current.busy = null;
  });
  const name = flow.name;
  const version = flow.version;
  const description = failureText({ ...flow, failure });
  setOutcome(id, {
    name,
    state: result === "online" ? "updated" : "failed",
    detail: result === "online" ? null : (description ?? null),
  });
  if (openId() === id) return;
  // The dialog is hidden, so its notice reports the result.
  end(id);
  setTimeout(() => {
    const { t } = currentText();
    if (result === "online") toast.success(t("server.update.dialog.doneTitle", { name, version }));
    else
      toast.error(t("server.update.dialog.failedTitle", { name }), {
        description,
        report: { operation: "update", source: "system", cause_code: "unknown" },
      });
  }, 0);
}

function failureText(flow: Flow): string | undefined {
  const { t } = currentText();
  switch (flow.failure) {
    case "download":
      return t("server.update.status.downloadFailed", { name: flow.name });
    case "install":
      return t("server.update.status.installFailed", { name: flow.name });
    case "version":
      return t("server.update.dialog.notInstalled", { name: flow.name, current: flow.status.currentVersion });
    case "restart":
      return t("server.update.dialog.restartFailed", { name: flow.name });
    default:
      return undefined;
  }
}

/** Stops following the update. The update itself continues on the host. */
function end(id: string): void {
  const runtime = runtimes.get(id);
  if (runtime) {
    stopTimers(runtime);
    closeNotice(id, runtime);
  }
  runtimes.delete(id);
  if (openId() === id) setOpenId(null);
  setFlows((draft) => {
    delete draft[id];
  });
}

function show(id: string): void {
  const runtime = runtimes.get(id);
  if (runtime) closeNotice(id, runtime);
  setOpenId(id);
}

function closeNotice(id: string, runtime: Runtime): void {
  if (!runtime.disposeNotice) return;
  const dispose = runtime.disposeNotice;
  runtime.disposeNotice = undefined;
  dispose();
  toast.dismiss(noticeId(id));
}

/** Later ends an offer. Hide keeps a running update in a notice with its live status. */
function hide(id: string, flow: Flow | undefined = flows[id]): void {
  if (!flow) return;
  if (!running(flow)) {
    end(id);
    return;
  }
  setOpenId(null);
  const runtime = runtimes.get(id);
  if (!runtime || runtime.disposeNotice) return;
  // An explicit root, because the notice outlives the dialog. A write to the Toaster from an owner
  // throws, so the notice is raised outside the root.
  const parts = createRoot((dispose) => ({ dispose, line: <span>{noticeLine(id)}</span> }));
  runtime.disposeNotice = parts.dispose;
  setTimeout(() => {
    if (runtime.disposeNotice !== parts.dispose) return;
    const { t } = currentText();
    toast(t("server.update.dialog.hiddenTitle", { name: flow.name }), {
      id: noticeId(id),
      description: parts.line,
      duration: Number.POSITIVE_INFINITY,
      action: { label: t("server.update.dialog.show"), onClick: () => show(id) },
      onDismiss: () => {
        // Closing the notice hides it only. The Updates list still shows the update and its result.
        if (runtime.disposeNotice !== parts.dispose) return;
        runtime.disposeNotice = undefined;
        parts.dispose();
      },
    });
  }, 0);
}

/** A host before the immediate restart gives this work a short time in a timed restart. */
const AGENT_WORK: ReadonlySet<string> = new Set([
  "agent-turn",
  "queued-delivery",
  "drain-task",
  "routine-run",
  "channel-work",
]);

function noticeLine(id: string): string {
  const flow = flows[id];
  if (!flow) return "";
  const { t, format } = currentText();
  switch (stageOf(flow)) {
    case "waiting":
      // A timed restart does not wait for an approval: the agent asks again after it.
      if (flow.timed && flow.status.restart?.waitingFor.some((reason) => AGENT_WORK.has(reason)))
        return t("server.update.dialog.agentTime");
      if (!flow.timed && flow.status.restart?.mode === "when-idle" && approvalServers().has(id))
        return t("sidebar.state.waitingApproval");
      return flow.status.restart?.waitingFor.length
        ? t("server.update.dialog.restartWaiting", {
            reasons: format.list(flow.status.restart.waitingFor.map((reason) => t(restartReasonKey(reason)))),
          })
        : t("server.update.dialog.restartSoon");
    case "restarting": {
      const { secondsLeft } = progressOf(flow);
      return secondsLeft === null
        ? t("server.update.status.installing", { name: flow.name })
        : t("server.update.status.restartingLeft", { name: flow.name, seconds: secondsLeft });
    }
    default:
      return flow.status.progress === null
        ? t("server.update.status.downloadingUnknown", { version: flow.version })
        : t("server.update.status.downloading", {
            version: flow.version,
            progress: format.percent(flow.status.progress / 100),
          });
  }
}

async function act(
  id: string,
  busy: ServerUpdateBusy,
  call: (runtime: Runtime) => Promise<HostUpdateStatus>,
  options?: { autoHide?: boolean },
) {
  const runtime = runtimes.get(id);
  if (!runtime || flows[id]?.busy) return;
  const generation = runtime.generation;
  setFlows((draft) => {
    const current = draft[id];
    if (!current) return;
    current.busy = busy;
    current.error = null;
    current.refusal = null;
  });
  try {
    const status = await call(runtime);
    if (runtimes.get(id) !== runtime) return;
    setFlows((draft) => {
      const current = draft[id];
      if (current) current.busy = null;
    });
    // A drop or a server switch after the call makes its answer old. The next read gives the status.
    const next = runtime.generation === generation ? apply(id, status) : flows[id];
    if (options?.autoHide && openId() === id && next && running(next)) hide(id, next);
  } catch (error) {
    if (runtimes.get(id) !== runtime) return;
    const { t, errorMessage } = currentText();
    setFlows((draft) => {
      const current = draft[id];
      if (!current) return;
      current.busy = null;
      current.error = errorMessage(error, t("server.settings.actionFailed"));
      current.refusal = updateErrorRefusal(error);
    });
  }
}

function start(id: string, mode: UpdateRestartMode, autoHide: boolean): void {
  if (!flows[id]) return;
  setOutcome(id, null);
  reopen(id);
  void act(id, "start", (runtime) => runtime.calls.startUpdate(mode, id), { autoHide });
}

/**
 * Follows each server's connection: a host that drops or announces its restart is restarting, and a
 * host that is back online answers with its new version.
 */
function follow(hosts: readonly HostRestartView[]): void {
  for (const id of [...runtimes.keys()]) {
    const flow = flows[id];
    if (!flow || flow.result) continue;
    const host = hosts.find((item) => item.id === id);
    if (!host) {
      end(id);
      continue;
    }
    const active = flow.startedAt !== null || flow.status.restart !== null;
    if (host.restart === "restarting" && !flow.restarting) {
      setFlows((draft) => {
        const current = draft[id];
        if (current) current.restarting = true;
      });
      startRestartLimit(id);
      startAway(id);
    }
    if (!host.online && active && !flow.wentDown) {
      setFlows((draft) => {
        const current = draft[id];
        if (current) current.wentDown = true;
      });
      startRestartLimit(id);
      startAway(id);
      // A read that left before the drop answers for the old version.
      const runtime = runtimes.get(id);
      if (runtime) {
        runtime.generation += 1;
        if (runtime.poll !== undefined) clearTimeout(runtime.poll);
        runtime.poll = undefined;
      }
    } else if (host.online && flow.wentDown) {
      const runtime = runtimes.get(id);
      if (runtime) void read(id, runtime.generation);
    }
  }
}

function viewOf(flow: Flow): ServerUpdateView {
  return {
    name: flow.name,
    currentVersion: flow.status.currentVersion,
    version: flow.version,
    stage: stageOf(flow),
    download: downloadOf(flow),
    progress: flow.status.progress,
    restartMode: flow.status.restart?.mode ?? null,
    waitingFor: flow.status.restart?.waitingFor ?? [],
    failure: flow.failure,
    elapsedSeconds: flow.elapsedSeconds,
  };
}

/**
 * The update dialog of the open update. Mount it once per workspace. `hosts` are the joined servers
 * and their connections, as the restart notices read them.
 */
export function ServerUpdateDialogHost(props: {
  hosts: readonly HostRestartView[];
  ownerServerId?: string | undefined;
  agents?: readonly { id: string; name: string }[];
  approvals?: readonly AgentApproval[];
  otherApprovals?: readonly {
    serverId: string;
    agent: { name: string };
    request: AgentApproval;
  }[];
  openThread?: (serverId: string, agentId: string, threadId: string) => void;
  decline?: (approval: AgentApproval) => Promise<boolean>;
}) {
  // Released hosts do not timestamp approvals. Count only the time we have seen this request
  // continuously on the connected owner's server, including before the update dialog opened.
  const observed = createMemo((previous?: Map<string, number>) => {
    const times = new Map<string, number>();
    const server = props.ownerServerId;
    if (server) {
      for (const approval of props.approvals ?? []) {
        const key = approvalKey(server, approval);
        times.set(key, previous?.get(key) ?? Date.now());
      }
    }
    for (const { serverId, request } of props.otherApprovals ?? []) {
      const key = approvalKey(serverId, request);
      times.set(key, previous?.get(key) ?? Date.now());
    }
    return times;
  });
  // Observe requests while hidden too. Only the server IDs are needed for the live update notice.
  createEffect(
    () => {
      const ids = new Set<string>();
      const times = observed();
      if (times.size > 0) {
        if (props.ownerServerId && props.approvals?.length) ids.add(props.ownerServerId);
        for (const item of props.otherApprovals ?? []) ids.add(item.serverId);
      }
      return ids;
    },
    (ids) => {
      setApprovalServers(ids);
    },
  );
  function approvalKey(server: string, request: AgentApproval) {
    return JSON.stringify([server, request.agentId, request.threadId, request.turnId, request.requestId]);
  }
  const blocker = createMemo((): ServerUpdateApproval | null => {
    const id = openId();
    const times = observed();
    if (!id || !props.openThread) return null;
    const active = id === props.ownerServerId;
    const other = props.otherApprovals?.find((item) => item.serverId === id);
    const request = active ? props.approvals?.[0] : other?.request;
    if (!request) return null;
    const agent = active ? props.agents?.find((item) => item.id === request.agentId) : other?.agent;
    const key = approvalKey(id, request);
    const since = times.get(key);
    if (!agent || since === undefined) return null;
    return {
      key,
      name: agent.name,
      request,
      since,
      open: () => {
        if (blocker()?.key !== key) return;
        hide(id);
        props.openThread?.(id, request.agentId, request.threadId);
      },
      decline: active
        ? () => {
            if (
              blocker()?.key !== key ||
              blocker()?.since !== since ||
              id !== props.ownerServerId ||
              !props.decline ||
              !flows[id]?.canManage ||
              Date.now() - since < 15 * 60_000
            )
              return;
            const decline = props.decline;
            const offer = flows[id];
            const startVersion = offer && stageOf(offer) === "offer" ? offer.version : null;
            void act(id, "decline", async (runtime) => {
              const accepted = await decline(request);
              if (!accepted) throw new Error(currentText().t("prompt.approval.answerFailed"));
              const status = await runtime.calls.getUpdateStatus(id);
              if (
                !startVersion ||
                status.availableVersion !== startVersion ||
                runtimes.get(id) !== runtime ||
                id !== props.ownerServerId ||
                !offerable(status)
              )
                return status;
              return runtime.calls.startUpdate("when-idle", id);
            });
          }
        : null,
    };
  });
  // Each mount shows the entered server as not loaded. Only a host that was online in this mount can drop.
  const seenOnline = new Set<string>();
  createEffect(
    () => props.hosts.map((host) => ({ ...host })),
    (hosts) =>
      untrack(() => {
        for (const host of hosts) if (host.online) seenOnline.add(host.id);
        follow(hosts.map((host) => ({ ...host, online: host.online || !seenOnline.has(host.id) })));
      }),
  );
  // A server switch mounts the workspace again, and the update continues. Only its reads pause.
  onSettled(() => {
    for (const id of runtimes.keys()) schedulePoll(id);
    return () => {
      setApprovalServers(new Set<string>());
      for (const runtime of runtimes.values()) {
        runtime.generation += 1;
        if (runtime.poll !== undefined) clearTimeout(runtime.poll);
        runtime.poll = undefined;
      }
    };
  });
  const current = () => {
    const id = openId();
    const flow = id ? flows[id] : undefined;
    return id && flow ? { id, flow } : null;
  };
  const view = () => {
    const open = current();
    return open ? viewOf(open.flow) : null;
  };
  return (
    <ServerUpdateDialog
      update={view()}
      approval={blocker()}
      canManage={current()?.flow.canManage ?? false}
      busy={current()?.flow.busy ?? null}
      error={current()?.flow.error ?? null}
      onStart={(mode) => {
        const id = openId();
        if (id) start(id, mode, mode === "now" || !blocker());
      }}
      onRestartNow={() => {
        const id = openId();
        if (id) void act(id, "now", (runtime) => runtime.calls.startUpdate("now", id), { autoHide: true });
      }}
      onCancelRestart={() => {
        const id = openId();
        if (id) void act(id, "cancel", (runtime) => runtime.calls.cancelUpdate(id));
      }}
      onHide={() => {
        const id = openId();
        if (id) hide(id);
      }}
      onDone={() => {
        const id = openId();
        if (id) end(id);
      }}
    />
  );
}
