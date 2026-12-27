import type { AgentTask, AgentTaskHold, AgentTaskOutcome } from "@pokebots/contracts/ipc";
import type { MobileTextKey, MobileTranslate } from "@pokebots/i18n/mobile";
import { chatListText, queueStateText } from "@pokebots/team-client/chat-state";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import type { AgentChat } from "@/features/workspace/model/chats";

const OUTCOME_TEXT = {
  completed: "mobile.server.threads.state.completed",
  failed: "mobile.server.threads.state.failed",
  interrupted: "mobile.server.threads.state.interrupted",
} as const satisfies Record<AgentTaskOutcome, MobileTextKey>;

const HOLD_TEXT = {
  "agent-restarting": "mobile.server.threads.hold.agentRestarting",
  "usage-limit": "mobile.server.threads.hold.usageLimit",
  "server-busy": "mobile.server.threads.hold.serverBusy",
  "agent-busy": "mobile.server.threads.hold.agentBusy",
  "one-turn": "mobile.server.threads.hold.oneTurn",
} as const satisfies Record<Exclude<AgentTaskHold, "task-limit">, MobileTextKey>;

/**
 * The state of a chat in words, from the shared rule: what it waits on, what it does now, or how its last
 * turn ended. Null for a chat with nothing to say, such as the agent's own chat at rest.
 */
export function chatStatus(chat: AgentChat, t: MobileTranslate): string | null {
  if (chat.wait) return t(AGENT_WAIT_STATE[chat.wait]);
  if (chat.phase === "limited") return t("mobile.agent.runtime.usageLimit");
  if (chat.queue) return t(queueStateText[chat.queue.state]);
  if (chat.phase === "working" && chat.task?.state === "queued") return t("mobile.server.threads.state.queued");
  if (chat.phase === "working") return t(chatListText[chat.activity ?? "working"]);
  if (chat.phase === "failed" || chat.phase === "interrupted") return t(OUTCOME_TEXT[chat.phase]);
  // The row has no unread mark to read out: its title is semibold. So the words say it.
  if (chat.state === "doneUnread")
    return t("mobile.agent.list.withState", {
      label: t("mobile.server.threads.state.completed"),
      state: t("mobile.agent.list.unreadGroup.title"),
    });
  if (chat.phase === "done") return t("mobile.server.threads.state.completed");
  return chat.task ? t("mobile.server.threads.state.new") : null;
}

/** As on desktop: why the next message of a queued task waits. Without a known hold, no reason. */
export function agentTaskHoldText(task: AgentTask, limit: number, t: MobileTranslate): string | null {
  if (task.state !== "queued" || task.hold === null) return null;
  if (task.hold === "task-limit") return t("mobile.server.threads.hold.threadLimit", { count: limit });
  return t(HOLD_TEXT[task.hold]);
}
