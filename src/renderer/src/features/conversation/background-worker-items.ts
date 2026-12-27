import type { DelegatedItem } from "@pokebots/team-client/chat-lineage";
import type { BackgroundWorker } from "@pokebots/ui/features/conversation/BackgroundWorkers";
import type { ConversationLineage } from "./conversation-lineage";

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
  /** The chat of the message box, null for the agent's own chat. Undefined: only the subagents of the messages show. */
  taskId: string | null | undefined;
  lineage: ConversationLineage | undefined;
  onOpenSubagent: (id: string) => void;
}): BackgroundWorker[] {
  const asked = input.messages.findLast(
    (message) => message.author === "you" && !message.exchange && !message.routine && !message.senderAgentId,
  )?.createdAt;
  const since = asked === undefined ? Number.NaN : Date.parse(asked);
  const { taskId, lineage } = input;
  const listed = taskId === undefined ? [] : (lineage?.work(taskId, since).items ?? []);
  // The steps of a running worker come from its plan. A host without the stored parents names only these.
  const workers = new Map(
    (taskId === undefined ? [] : (lineage?.workersOf(taskId) ?? [])).map((task) => [task.id, task]),
  );
  const known = new Set(listed.map((item) => item.task.id));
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
  const taskRow = ({ task, phase, depth, linked }: DelegatedItem): BackgroundWorker => {
    const worker = workers.get(task.id)?.worker ?? task.worker;
    return {
      id: task.id,
      recipientAgentId: task.agentId,
      agent: input.agent,
      name: task.agentId === input.agent?.id ? undefined : lineage?.agentName(task.agentId),
      title: task.title,
      since: task.createdAt,
      updatedAt: task.updatedAt,
      state: phase,
      wait: phase === "waiting" ? lineage?.waitOf(task) : undefined,
      activity: phase === "failed" ? task.error : task.progress,
      step: worker?.step,
      total: worker?.total,
      depth,
      linked,
      stale: lineage?.offline(),
      onOpen: () => lineage?.open(task.agentId, task.id),
    };
  };
  const active = ({ phase }: DelegatedItem) => phase === "waiting" || phase === "running" || phase === "queued";
  return [
    ...listed.filter(active).map(taskRow),
    ...subagents.filter((worker) => worker.status === "running").map(subagentRow),
    ...[...workers.values()]
      .filter((task) => !known.has(task.id))
      .map((task) => taskRow({ task, phase: "running", depth: 0, linked: false })),
    ...subagents
      .filter((worker) => worker.status !== "running" && Date.parse(worker.endedAt ?? worker.startedAt) >= since)
      .map(subagentRow),
    ...listed.filter((item) => !active(item)).map(taskRow),
  ];
}

const subagentState = (status: string): BackgroundWorker["state"] =>
  status === "running" || status === "completed" || status === "failed" ? status : "stopped";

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
