import type { AgentTask, AgentTaskHold, AgentTaskOutcome } from "@pokebots/contracts/ipc";
import type { MobileTextKey, MobileTranslate } from "@pokebots/i18n/mobile";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import type { AgentChat } from "@/features/workspace/model/chats";
import { threadWorking } from "../../workspace/model/thread-work";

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

/** As on desktop: what a running task does now, else how its last turn ended. */
function agentTaskStatus(task: AgentTask, t: MobileTranslate): string {
  if (threadWorking(task)) return task.progress ?? t("mobile.server.threads.state.running");
  if (task.state === "queued") return t("mobile.server.threads.state.queued");
  if (task.outcome === null) return t("mobile.server.threads.state.new");
  return t(OUTCOME_TEXT[task.outcome]);
}

/**
 * The state of a chat in words, from the shared rule: what it waits on, what it does now, or how its last
 * turn ended. Null for a chat with nothing to say, such as the agent's own chat at rest.
 */
export function chatStatus(chat: AgentChat, t: MobileTranslate): string | null {
  if (chat.wait) return t(AGENT_WAIT_STATE[chat.wait]);
  if (chat.phase === "limited") return t("mobile.agent.runtime.usageLimit");
  if (chat.phase === "working")
    return chat.task ? agentTaskStatus(chat.task, t) : t("mobile.server.threads.state.running");
  if (chat.phase === "failed" || chat.phase === "interrupted") return t(OUTCOME_TEXT[chat.phase]);
  if (chat.phase === "done" || chat.state === "doneUnread") return t("mobile.server.threads.state.completed");
  return chat.task ? t("mobile.server.threads.state.new") : null;
}

/** The chat stopped on a failure, a stop or a limit that the user did not see: its state shows in red. */
export function chatStopped(chat: AgentChat): boolean {
  return chat.state === "needsYou" && chat.phase !== "waiting";
}

/** As on desktop: why the next message of a queued task waits. Without a known hold, no reason. */
export function agentTaskHoldText(task: AgentTask, limit: number, t: MobileTranslate): string | null {
  if (task.state !== "queued" || task.hold === null) return null;
  if (task.hold === "task-limit") return t("mobile.server.threads.hold.threadLimit", { count: limit });
  return t(HOLD_TEXT[task.hold]);
}
