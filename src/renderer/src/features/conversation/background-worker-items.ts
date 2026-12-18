import type { AgentTask } from "@pokebots/contracts/ipc";
import type { BackgroundWorker } from "@pokebots/ui/features/conversation/BackgroundWorkers";

type Subagent = {
  id: string;
  title: string;
  status: string;
  startedAt: string;
  background?: true | undefined;
  steps?: readonly { text: string }[];
};
export function backgroundWorkerItems(input: {
  agent: BackgroundWorker["agent"];
  messages: readonly { turnId?: string | undefined; subagents?: readonly Subagent[] | undefined }[];
  tasks: readonly AgentTask[];
  onOpenSubagent: (id: string) => void;
  onOpenTask: ((agentId: string, id: string) => void) | undefined;
}): BackgroundWorker[] {
  return [
    ...runningSubagents(input.messages).map((worker) => ({
      id: `subagent:${worker.id}`,
      agent: input.agent,
      title: worker.title,
      since: worker.startedAt,
      activity: worker.steps?.at(-1)?.text,
      state: "running" as const,
      onOpen: () => input.onOpenSubagent(worker.id),
    })),
    ...input.tasks.map((task) => ({
      id: task.id,
      agent: input.agent,
      title: task.title,
      since: task.createdAt,
      state: "running" as const,
      activity: task.progress,
      step: task.worker?.step,
      total: task.worker?.total,
      onOpen: () => input.onOpenTask?.(task.agentId, task.id),
    })),
  ];
}
/**
 * The background subagents that still run. A background subagent outlives its turn, so it counts
 * from any message until the backend marks it ended (task notification, process exit, or boot
 * recovery). A foreground subagent already shows in the turn's own activity; listing it here made
 * the composer jump on each turn that used one.
 */
export function runningSubagents<T extends Subagent>(
  messages: readonly { subagents?: readonly T[] | undefined }[],
): T[] {
  const latest = new Map<string, T>();
  for (const message of messages)
    for (const worker of message.subagents ?? []) {
      latest.delete(worker.id);
      if (worker.status === "running" && worker.background) latest.set(worker.id, worker);
    }
  return [...latest.values()];
}
