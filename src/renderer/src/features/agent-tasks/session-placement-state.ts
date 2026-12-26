import {
  type AgentSessionPlacements,
  HOME_MACHINE_ID,
  type IndependentServer,
  type SessionMachine,
  type SessionPlacementResult,
} from "@pokebots/contracts/ipc";
import { currentText } from "@pokebots/ui/text";
import { createStore, onCleanup, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import type { SessionPlacementPort } from "./agent-tasks-port";

interface PlacementState {
  machines: Record<string, SessionMachine[]>;
  placements: Record<string, AgentSessionPlacements>;
  independentServers: Record<string, IndependentServer[]>;
}

/** How the work of a moved session went, in words. */
function workNote(result: SessionPlacementResult): string | undefined {
  const { t } = currentText();
  const branch = result.branch ?? "";
  switch (result.work) {
    case "moved":
      return t("composer.runOn.workMoved", { branch });
    case "not-git":
      return t("composer.runOn.workNotGit");
    case "no-remote":
      return t("composer.runOn.workNoRemote");
    case "failed":
      return t("composer.runOn.workFailed", { branch });
    case "none":
      return undefined;
  }
}

/** A read newer than this is still good: a remount of the Run on row does not read again. */
const FRESH_MS = 30_000;
/** While a row shows the agent, the machines are read again this often, so a computer that comes online shows. */
const WATCH_MS = 60_000;
/** The first wait after a failed read. Each next failure doubles it, up to `RETRY_MAX_MS`. */
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

/** The reads of one agent: at most one at a time, and the timers of the rows that show it. */
interface AgentReads {
  inFlight: Promise<void> | undefined;
  /** The `generation` that the read in flight started in. A read of an older one is not shared. */
  inFlightGeneration: number;
  /** When the last read that succeeded ended, or undefined while none did since the last reset. */
  readAt: number | undefined;
  failures: number;
  /** The Run on rows that show this agent now. Retries and the slow repeat run only while there is one. */
  watchers: number;
  retry: ReturnType<typeof setTimeout> | undefined;
  repeat: ReturnType<typeof setInterval> | undefined;
}

interface SessionPlacementOptions {
  /** Undefined while the server cannot place sessions: this computer, or a host with `agent-thread-placement-v1`. */
  port: () => SessionPlacementPort | undefined;
  /** False after the owner of this state ended: an answer that comes later changes nothing. */
  scopeIsCurrent: () => boolean;
}

/**
 * Where the sessions of each agent run: the machines that the member may choose, and the sessions that
 * run on a runner. The home keeps the history, so a session that no list names runs on the home.
 */
export function createSessionPlacements({ port, scopeIsCurrent }: SessionPlacementOptions) {
  const [state, setState] = createStore<PlacementState>({ machines: {}, placements: {}, independentServers: {} });

  const reads = new Map<string, AgentReads>();
  /** Grows on each `invalidate`: a read that started before a reconnect may wait on the old connection. */
  let generation = 0;
  function readsOf(agentId: string): AgentReads {
    let entry = reads.get(agentId);
    if (!entry) {
      entry = {
        inFlight: undefined,
        inFlightGeneration: 0,
        readAt: undefined,
        failures: 0,
        watchers: 0,
        retry: undefined,
        repeat: undefined,
      };
      reads.set(agentId, entry);
    }
    return entry;
  }
  function stopTimers(entry: AgentReads): void {
    if (entry.retry !== undefined) clearTimeout(entry.retry);
    if (entry.repeat !== undefined) clearInterval(entry.repeat);
    entry.retry = undefined;
    entry.repeat = undefined;
  }
  onCleanup(() => {
    for (const entry of reads.values()) stopTimers(entry);
    reads.clear();
  });

  /**
   * Reads the machines and the placed sessions of an agent. A read of the same agent that runs already is
   * shared, and a read newer than `FRESH_MS` is kept unless `force`. A failed read keeps what the state
   * has and tries again later, with a longer wait each time, while a Run on row shows the agent.
   */
  function refresh(agentId: string, force = false): Promise<void> {
    const entry = readsOf(agentId);
    if (entry.inFlight && entry.inFlightGeneration === generation) return entry.inFlight;
    if (!force && entry.readAt !== undefined && Date.now() - entry.readAt < FRESH_MS) return Promise.resolve();
    const placement = untrack(port);
    if (!placement) return Promise.resolve();
    if (entry.retry !== undefined) clearTimeout(entry.retry);
    entry.retry = undefined;
    const started = generation;
    // Started on the next microtask, so `read` is set before its `finally` can run.
    const read = Promise.resolve().then(async () => {
      try {
        const [machines, placements] = await Promise.all([
          placement.listSessionMachines(agentId),
          placement.listSessionPlacements(agentId),
        ]);
        // A read from before a reconnect leaves the state to the read that started after it.
        if (started !== generation || !scopeIsCurrent()) return;
        entry.readAt = Date.now();
        entry.failures = 0;
        setState((current) => {
          current.machines[agentId] = machines.machines;
          current.placements[agentId] = placements;
          current.independentServers[agentId] = machines.independentServers ?? [];
        });
      } catch {
        // The menu shows what it had, or nothing, until a later read works: a session keeps running where it runs.
        if (started !== generation) return;
        entry.failures += 1;
        if (scopeIsCurrent() && entry.watchers > 0) {
          const wait = Math.min(RETRY_MIN_MS * 2 ** (entry.failures - 1), RETRY_MAX_MS);
          entry.retry = setTimeout(() => {
            entry.retry = undefined;
            if (entry.watchers > 0) void refresh(agentId, true);
          }, wait);
        }
      } finally {
        if (entry.inFlight === read) entry.inFlight = undefined;
      }
    });
    entry.inFlight = read;
    entry.inFlightGeneration = started;
    return read;
  }

  /**
   * A Run on row shows the agent: read it (once, if a read is fresh or runs), and read it again slowly while
   * the row stays, so a computer that comes online or a setting that changes shows without a reload. Gives
   * the function that ends the watch.
   */
  function watch(agentId: string): () => void {
    const entry = readsOf(agentId);
    entry.watchers += 1;
    entry.repeat ??= setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refresh(agentId);
    }, WATCH_MS);
    void refresh(agentId);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      entry.watchers -= 1;
      if (entry.watchers === 0) stopTimers(entry);
    };
  }

  /** The server came back or changed: the next read of each agent asks it, and each shown agent reads now. */
  function invalidate(): void {
    generation += 1;
    for (const [agentId, entry] of reads) {
      entry.readAt = undefined;
      entry.failures = 0;
      if (entry.watchers > 0) void refresh(agentId, true);
    }
  }

  /** The machine id that the session runs on, or null for the home. A task id of null is the agent's own chat. */
  function runOn(agentId: string, taskId: string | null): string | null {
    const placements = state.placements[agentId];
    if (!placements) return null;
    return taskId === null
      ? placements.chat
      : (placements.threads.find((entry) => entry.taskId === taskId)?.runOn ?? null);
  }

  /** A read that started before the host saved a placement cannot show its new machine. */
  async function refreshAfterChange(agentId: string): Promise<void> {
    await reads.get(agentId)?.inFlight;
    if (scopeIsCurrent()) await refresh(agentId, true);
  }

  /** The name of a machine, as the menu shows it. */
  function machineName(agentId: string, machineId: string | null): string {
    const { t } = currentText();
    if (machineId === null || machineId === HOME_MACHINE_ID) return t("composer.runOn.home");
    return state.machines[agentId]?.find((machine) => machine.id === machineId)?.name ?? machineId;
  }

  /**
   * Moves one session. Tells the person how the work went, or why the move failed. Gives true when the
   * session now runs on `target`.
   */
  async function move(agentId: string, taskId: string | null, target: string | null): Promise<boolean> {
    const placement = untrack(port);
    if (!placement) return false;
    const { t, errorMessage } = currentText();
    try {
      const result = await placement.updateSessionPlacement({ agentId, taskId, runOn: target });
      if (!scopeIsCurrent()) return true;
      await refreshAfterChange(agentId);
      if (!scopeIsCurrent()) return true;
      const title = t("composer.runOn.moved", { machine: machineName(agentId, target) });
      const description = workNote(result);
      const show = result.work === "moved" || result.work === "none" ? actionToast.success : actionToast.warning;
      show(title, description ? { description } : undefined);
      return true;
    } catch (error) {
      if (scopeIsCurrent()) {
        const title = t("composer.runOn.error");
        const message = errorMessage(error, title);
        actionToast.error(title, message === title ? undefined : { description: message });
      }
      return false;
    }
  }

  return {
    available: () => port() !== undefined,
    /** The machines of the agent. Empty until the first read. */
    machines: (agentId: string): readonly SessionMachine[] => state.machines[agentId] ?? [],
    /** Paired independent servers of the agent. Empty until the first read. */
    independentServers: (agentId: string): readonly IndependentServer[] => state.independentServers[agentId] ?? [],
    refresh,
    refreshAfterChange,
    watch,
    invalidate,
    runOn,
    autoPicked: (agentId: string, taskId: string) => state.placements[agentId]?.autoTaskIds?.includes(taskId) ?? false,
    machineName,
    move,
  };
}
