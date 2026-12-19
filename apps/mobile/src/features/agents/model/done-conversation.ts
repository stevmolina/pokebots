import { type AgentTask, type ConversationSnapshot, isAgentAnswer } from "@pokebots/contracts/ipc";
import { isAgentTaskOpen } from "@pokebots/team-client/agent-tasks";
import { threadWorking } from "../../workspace/model/thread-work";

interface Reply {
  text: string;
  createdAt: string;
}

export function latestDoneReply(conversation: ConversationSnapshot): Reply | null {
  let latest = null;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const message of conversation.messages) {
    if (message.status !== "completed" || !isAgentAnswer(message)) continue;
    const time = Date.parse(message.createdAt);
    if (time >= latestTime) {
      latest = { text: message.text, createdAt: message.createdAt };
      latestTime = time;
    }
  }
  return latest;
}

export function latestDoneConversation(
  main: Reply | null,
  threads: readonly { task: AgentTask; reply: Reply | null | undefined }[],
) {
  let latest: { taskId: string; title: string; reply: Reply } | null = null;
  const mainTime = main ? Date.parse(main.createdAt) : Number.NaN;
  let latestTime = Number.isFinite(mainTime) ? mainTime : Number.NEGATIVE_INFINITY;
  for (const { task, reply } of threads) {
    if (!isAgentTaskOpen(task) || threadWorking(task) || task.state === "queued" || !reply) continue;
    const time = Date.parse(reply.createdAt);
    if (time > latestTime) {
      latest = { taskId: task.id, title: task.title, reply };
      latestTime = time;
    }
  }
  return latest;
}
