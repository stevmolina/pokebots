import type { AgentTask } from "@pokebots/contracts/ipc";
import type { BackgroundWorker } from "@pokebots/ui/features/conversation/BackgroundWorkers";

type Subagent = {
  id: string;
  title: string;
  status: string;
  startedAt: string;
  endedAt?: string | null | undefined;
  background?: true | undefined;
  steps?: readonly { text: string }[];
};
type Message = {
  turnId?: string | undefined;
  author?: "you" | "agent" | undefined;
  createdAt?: string | undefined;
  exchange?: unknown;
  routine?: unknown;
  senderAgentId?: string | undefined;
  subagents?: readonly Subagent[] | undefined;
};

/**
 * The rows above the message box: the workers of this chat that run, then the ones that ended since
 * the person's last message. The next message of the person starts a new count.
 */
export function backgroundWorkerItems(input: {
  agent: BackgroundWorker["agent"];
  messages: readonly Message[];
  /** The workers that run now. */
  tasks: readonly AgentTask[];
  /** The workers that ended. Empty on a host that does not keep the parent of a worker. */
  ended?: readonly AgentTask[] | undefined;
  onOpenSubagent: (id: string) => void;
  onOpenTask: ((agentId: string, id: string) => void) | undefined;
}): BackgroundWorker[] {
  const asked = input.messages.findLast(
    (message) => message.author === "you" && !message.exchange && !message.routine && !message.senderAgentId,
  )?.createdAt;
  const since = asked === undefined ? Number.NaN : Date.parse(asked);
  const running = new Set(input.tasks.map((task) => task.id));
  const subagents = backgroundSubagents(input.messages);
  const subagentRow = (worker: Subagent): BackgroundWorker => ({
    id: `subagent:${worker.id}`,
    agent: input.agent,
    title: worker.title,
    since: worker.startedAt,
    activity: worker.steps?.at(-1)?.text,
    state: subagentState(worker.status),
    onOpen: () => input.onOpenSubagent(worker.id),
  });
  const taskRow = (task: AgentTask, state: BackgroundWorker["state"]): BackgroundWorker => ({
    id: task.id,
    recipientAgentId: task.agentId,
    agent: input.agent,
    title: task.title,
    since: task.createdAt,
    state,
    activity: task.progress,
    step: task.worker?.step,
    total: task.worker?.total,
    onOpen: () => input.onOpenTask?.(task.agentId, task.id),
  });
  return [
    ...subagents.filter((worker) => worker.status === "running").map(subagentRow),
    ...input.tasks.map((task) => taskRow(task, "running")),
    ...subagents
      .filter((worker) => worker.status !== "running" && Date.parse(worker.endedAt ?? worker.startedAt) >= since)
      .map(subagentRow),
    ...(input.ended ?? [])
      .filter((task) => !running.has(task.id) && Date.parse(task.updatedAt) >= since)
      .map((task) => taskRow(task, taskState(task))),
  ];
}

const subagentState = (status: string): BackgroundWorker["state"] =>
  status === "running" || status === "completed" || status === "failed" ? status : "stopped";

const taskState = ({ outcome }: AgentTask): BackgroundWorker["state"] =>
  outcome === "completed" || outcome === "failed" ? outcome : "stopped";

/**
 * The background subagents, each in its latest state. A background subagent outlives its turn, so it
 * counts from any message until the backend marks it ended (task notification, process exit, or boot
 * recovery). A foreground subagent already shows in the turn's own activity; listing it here made
 * the composer jump on each turn that used one.
 */
function backgroundSubagents(messages: readonly Message[]): Subagent[] {
  const latest = new Map<string, Subagent>();
  for (const message of messages)
    for (const worker of message.subagents ?? []) {
      latest.delete(worker.id);
      if (worker.background) latest.set(worker.id, worker);
    }
  return [...latest.values()];
}
