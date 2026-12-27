import {
  type AgentTask,
  type ConversationMessage,
  type ConversationSubagent,
  isQueuedAgentReply,
} from "@pokebots/contracts/ipc";
import {
  DELEGATED_PHASES,
  type DelegatedItem,
  type DelegatedPhase,
  delegatedWork,
} from "@pokebots/team-client/chat-lineage";
import type { MobileAgentWait } from "@/features/workspace/model/agent-activity";
import { type AwaitingReply, awaitingReplies } from "./awaiting-replies";

interface SubagentWork {
  messageId: string;
  subagent: ConversationSubagent;
}

/** What one chat gave to others: its subagents, and its delegated threads in the state of the shared rule. */
export function chatDelegation(
  messages: readonly ConversationMessage[],
  tasks: readonly AgentTask[],
  parent: { agentId: string; threadId: string | null; taskId: string | null },
  waiting: (task: AgentTask) => boolean,
  /** Also the internal work that ended before the last message of the person. */
  all = false,
) {
  const latest = new Map<string, SubagentWork>();
  for (const message of messages)
    for (const subagent of message.subagents ?? []) latest.set(subagent.id, { messageId: message.id, subagent });
  const since = Date.parse(
    messages.findLast((message) => message.author === "user" && !message.exchange)?.createdAt ?? "",
  );
  const subagents = [...latest.values()].filter(
    ({ subagent }) => subagent.status === "running" || Date.parse(subagent.endedAt ?? subagent.startedAt) >= since,
  );
  const work = delegatedWork(tasks, parent, { waiting, since: all ? 0 : since });
  const { updatedAt } = work;
  // A chat of its own has its row in the chat list.
  const items = all ? work.items.filter((item) => !item.linked) : work.items;
  const known = new Set(items.map(({ task }) => task.id));
  // A host without the stored parents names only the workers that run.
  const workers = tasks
    .filter(
      ({ id, state, worker }) =>
        parent.threadId !== null &&
        state === "running" &&
        worker?.parentAgentId === parent.agentId &&
        worker.parentThreadId === parent.threadId &&
        !known.has(id),
    )
    .map((task): DelegatedItem => ({ task, phase: waiting(task) ? "waiting" : "running", depth: 0, linked: false }));
  return { subagents, items: [...workers, ...items], updatedAt };
}

export const isActiveItem = ({ phase }: DelegatedItem) =>
  phase === "waiting" || phase === "running" || phase === "queued";

const REPLY_PHASE = {
  asked: "queued",
  working: "running",
  replied: "completed",
  failed: "failed",
} as const satisfies Record<AwaitingReply["state"], DelegatedPhase>;

/** One piece of work in the line above the message box. */
export type DelegatedEntry = { phase: DelegatedPhase } & (
  | { kind: "task"; agentId: string; task: AgentTask }
  | { kind: "reply"; agentId: string; reply: AwaitingReply }
  | { kind: "subagent"; subagent: ConversationSubagent }
);

/**
 * The work that the line above the message box counts, what a person must act on first: the threads that
 * work or failed, the subagents that run and the answers that this chat waits for. A teammate that works
 * in a thread of this chat counts once. A chat of its own counts only when nothing else is there.
 */
export function delegatedEntries(
  { items, subagents }: Pick<ReturnType<typeof chatDelegation>, "items" | "subagents">,
  replies: readonly AwaitingReply[],
): DelegatedEntry[] {
  const tasks = items.filter((item) => !item.linked && (isActiveItem(item) || item.phase === "failed"));
  const working = new Set(tasks.filter(isActiveItem).map(({ task }) => task.agentId));
  const entries: DelegatedEntry[] = [
    ...tasks.map(({ task, phase }): DelegatedEntry => ({ kind: "task", agentId: task.agentId, task, phase })),
    ...subagents
      .filter(({ subagent }) => subagent.status === "running")
      .map(({ subagent }): DelegatedEntry => ({ kind: "subagent", subagent, phase: "running" })),
    ...replies
      .filter((reply) => reply.wait || !working.has(reply.agentId))
      .map(
        (reply): DelegatedEntry => ({
          kind: "reply",
          agentId: reply.agentId,
          reply,
          phase: reply.wait ? "waiting" : REPLY_PHASE[reply.state],
        }),
      ),
  ];
  return entries.sort((left, right) => DELEGATED_PHASES.indexOf(left.phase) - DELEGATED_PHASES.indexOf(right.phase));
}

/** The host keeps side-thread requests even when their messages are outside the loaded page. */
export function taskReplies(
  messages: readonly ConversationMessage[],
  task: AgentTask | undefined,
  waits: Readonly<Record<string, MobileAgentWait>>,
): AwaitingReply[] {
  const rows = awaitingReplies(messages, task?.queue?.filter(isQueuedAgentReply) ?? [], waits);
  if (!task?.awaitedReplies) return rows;
  const reported = new Map(rows.map((row) => [row.id, row]));
  const pending = task.awaitedReplies
    .filter(({ messageId, recipientAgentId }) => reported.get(`${messageId}:${recipientAgentId}`)?.state !== "replied")
    .map(({ messageId, recipientAgentId, status }): AwaitingReply => {
      const id = `${messageId}:${recipientAgentId}`;
      return {
        id,
        agentId: recipientAgentId,
        state: status === "queued" ? "asked" : "working",
        requestedAt: reported.get(id)?.requestedAt,
        preview: null,
        deliveryId: null,
        wait: waits[recipientAgentId] ?? null,
      };
    });
  const result = [...pending, ...rows.filter((row) => row.state === "replied" || row.state === "failed")];
  return [...result.filter((row) => row.wait), ...result.filter((row) => !row.wait)];
}
