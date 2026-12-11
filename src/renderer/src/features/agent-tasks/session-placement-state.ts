import {
  type AgentSessionPlacements,
  HOME_MACHINE_ID,
  type SessionMachine,
  type SessionPlacementResult,
} from "@pokebots/contracts/ipc";
import { currentText } from "@pokebots/ui/text";
import { createStore, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import type { SessionPlacementPort } from "./agent-tasks-port";

interface PlacementState {
  machines: Record<string, SessionMachine[]>;
  placements: Record<string, AgentSessionPlacements>;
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
  const [state, setState] = createStore<PlacementState>({ machines: {}, placements: {} });

  /** Reads the machines and the placed sessions of an agent. A failed read keeps what the state has. */
  async function refresh(agentId: string): Promise<void> {
    const placement = untrack(port);
    if (!placement) return;
    try {
      const [machines, placements] = await Promise.all([
        placement.listSessionMachines(agentId),
        placement.listSessionPlacements(agentId),
      ]);
      if (!scopeIsCurrent()) return;
      setState((current) => {
        current.machines[agentId] = machines.machines;
        current.placements[agentId] = placements;
      });
    } catch {
      // The menu then shows what it had, or nothing: a session keeps running where it runs.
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
      await refresh(agentId);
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
    refresh,
    runOn,
    machineName,
    move,
  };
}
