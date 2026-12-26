import {
  type AgentSessionPlacements,
  HOME_MACHINE_ID,
  type SessionMachine,
  type SessionPlacementResult,
} from "@pokebots/contracts/ipc";
import type { MobileTranslate } from "@pokebots/i18n/mobile";

/** Older hosts only offer placement when a runner can be chosen. Auto also keeps home visible. */
export function offeredMachines(
  machines: readonly SessionMachine[] | undefined,
  showHomeOnly = false,
): readonly SessionMachine[] {
  return showHomeOnly || machines?.some((machine) => machine.kind === "computer") ? (machines ?? []) : [];
}

export function isAutoPlacement(placements: AgentSessionPlacements | undefined, taskId: string | null): boolean {
  return taskId !== null && placements?.autoTaskIds?.includes(taskId) === true;
}

/** The machine id that a session runs on now. A session that the host does not name runs on the home. */
export function currentMachineId(placements: AgentSessionPlacements | undefined, taskId: string | null): string {
  if (!placements) return HOME_MACHINE_ID;
  if (taskId === null) return placements.chat ?? HOME_MACHINE_ID;
  return placements.threads.find((thread) => thread.taskId === taskId)?.runOn ?? HOME_MACHINE_ID;
}

/** The runner id that the wire takes: null is the home. */
export function runOnOf(machineId: string): string | null {
  return machineId === HOME_MACHINE_ID ? null : machineId;
}

/** The note that tells what happened to the work files of a moved session. Null when nothing moved. */
export function workMoveText(result: SessionPlacementResult, t: MobileTranslate): string | null {
  const branch = result.branch ?? "";
  switch (result.work) {
    case "moved":
      return t("mobile.agent.runOn.workMoved", { branch });
    case "not-git":
      return t("mobile.agent.runOn.workNotGit");
    case "no-remote":
      return t("mobile.agent.runOn.workNoRemote");
    case "failed":
      return branch ? t("mobile.agent.runOn.workFailed", { branch }) : t("mobile.agent.runOn.workStayed");
    case "none":
      return null;
  }
}
