import {
  type AgentTask,
  type ConversationMessage,
  type ConversationSubagent,
  isQueuedAgentReply,
} from "@pokebots/contracts/ipc";
import { chatLineage } from "@pokebots/team-client/chat-lineage";
import type { MobileAgentWait } from "@/features/workspace/model/agent-activity";
import { type AwaitingReply, awaitingReplies } from "./awaiting-replies";

interface SubagentWork {
  messageId: string;
  subagent: ConversationSubagent;
}

export function delegatedWork(
  messages: readonly ConversationMessage[],
  tasks: readonly AgentTask[],
  parent: { agentId: string; threadId: string | null; taskId: string | null },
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

  const lineage = chatLineage(tasks, parent);
  const active = new Map(lineage.running.filter((task) => task.outcome === null).map((task) => [task.id, task]));
  for (const task of tasks) {
    const worker = task.worker;
    if (
      parent.threadId &&
      task.state === "running" &&
      worker?.parentAgentId === parent.agentId &&
      worker.parentThreadId === parent.threadId
    )
      active.set(task.id, task);
  }
  return {
    subagents,
    activeTasks: [...active.values()],
    finishedTasks: lineage.previous.filter((task) => Date.parse(task.updatedAt) >= since),
  };
}

export function delegatedRecipients(work: ReturnType<typeof delegatedWork>, replies: readonly AwaitingReply[]) {
  const recipients = new Map<string, { task?: AgentTask; reply?: AwaitingReply }>();
  for (const task of [...work.activeTasks, ...work.finishedTasks.filter((task) => task.outcome === "failed")]) {
    if (!recipients.has(task.agentId)) recipients.set(task.agentId, { task });
  }
  for (const reply of replies) {
    const group = recipients.get(reply.agentId);
    if (!group?.reply || (!group.reply.wait && reply.wait)) recipients.set(reply.agentId, { ...group, reply });
  }
  return [...recipients.entries()];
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
