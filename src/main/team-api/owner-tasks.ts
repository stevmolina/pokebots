/**
 * Actions that the owner approved for a shared room run as tasks of an agent. A member who can use the
 * agent sees its tasks, but not these: the result is the owner's until they share it.
 */
import type { AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import type { TeamApiAgentTasks } from "./dependencies";

type Hidden = (threadId: string) => boolean;

export function withoutOwnerTasks(snapshot: AgentTasksSnapshot, hidden: Hidden): AgentTasksSnapshot {
  return { ...snapshot, tasks: snapshot.tasks.filter((task) => !hidden(task.id)) };
}

/** The lists without the owner's tasks. A request that names one is refused before it gets here (`refuseThreads`). */
export function memberAgentTasks(tasks: TeamApiAgentTasks, hidden: Hidden): TeamApiAgentTasks {
  return {
    listTasks: (agentId) => withoutOwnerTasks(tasks.listTasks(agentId), hidden),
    taskLists: () => {
      const list = tasks.taskLists();
      return (agentId) => withoutOwnerTasks(list(agentId), hidden);
    },
    launchedTaskIds: () => tasks.launchedTaskIds(),
    orphanTaskIds: (agentId) => tasks.orphanTaskIds(agentId),
    listTaskReads: (...input) => tasks.listTaskReads(...input).filter((read) => !hidden(read.taskId)),
    listSessionPlacements: (agentId) => {
      const placements = tasks.listSessionPlacements(agentId);
      return {
        ...placements,
        threads: placements.threads.filter((placement) => !hidden(placement.taskId)),
        ...(placements.autoTaskIds ? { autoTaskIds: placements.autoTaskIds.filter((id) => !hidden(id)) } : {}),
      };
    },
    listAgents: (...input) => tasks.listAgents(...input),
    readTask: (...input) => tasks.readTask(...input),
    readTaskPage: (...input) => tasks.readTaskPage(...input),
    readTaskAround: (...input) => tasks.readTaskAround(...input),
    startTask: (...input) => tasks.startTask(...input),
    sendMessage: (...input) => tasks.sendMessage(...input),
    stopTask: (...input) => tasks.stopTask(...input),
    closeTask: (...input) => tasks.closeTask(...input),
    reopenTask: (...input) => tasks.reopenTask(...input),
    renameTask: (...input) => tasks.renameTask(...input),
    promoteTask: (...input) => tasks.promoteTask(...input),
    updateTaskRuntime: (...input) => tasks.updateTaskRuntime(...input),
    deleteTask: (...input) => tasks.deleteTask(...input),
    markTaskRead: (...input) => tasks.markTaskRead(...input),
    branchTask: (...input) => tasks.branchTask(...input),
    runQueuedMessageAsTask: (...input) => tasks.runQueuedMessageAsTask(...input),
    updateSessionPlacement: (...input) => tasks.updateSessionPlacement(...input),
  };
}
