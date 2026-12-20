import { type AgentTask, THREAD_SETTLEMENT_MAIN_THREAD_ID } from "@pokebots/contracts/ipc";
import {
  type ChatPhase,
  type ChatSectionItem,
  type ChatSettledBy,
  type ChatState,
  chatState,
  taskChatPhase,
  workingSection,
} from "@pokebots/team-client/chat-state";
import type { MobileAgentWaitReason } from "./agent-activity";
import type { MobileAgent } from "./workspace-types";

/** One chat of an agent: its own chat, or a side thread. */
export interface AgentChat extends ChatSectionItem {
  /** The thread id of the host: `main` for the agent's own chat, else the task id. */
  id: string;
  agent: MobileAgent;
  /** Null for the agent's own chat. */
  task: AgentTask | null;
  state: ChatState;
  /** What the chat waits on from the user. */
  wait: MobileAgentWaitReason | undefined;
  /** The end of the snooze of the agent's own chat, while it lasts. */
  snoozedUntil: number | undefined;
  /** The server is online, so the user can settle the chat or bring it back. */
  live: boolean;
}

/** A side thread of an agent. */
export type TaskChat = AgentChat & { task: AgentTask };

/** The side threads, without the own chats of the agents. */
export function taskChats(chats: readonly AgentChat[]): TaskChat[] {
  return chats.flatMap((chat) => (chat.task ? [{ ...chat, task: chat.task }] : []));
}

/** What the phone knows about the chats of its servers now. */
export interface ChatFacts {
  /** False for a server that is away: what ran or waited there is not known. */
  live: (serverId: string) => boolean;
  tasks: (agent: MobileAgent) => readonly AgentTask[];
  /** The agent's own chat runs a turn or waits for the user. */
  activity: (agent: MobileAgent) => { working: boolean; wait: MobileAgentWaitReason | undefined } | undefined;
  taskWait: (agent: MobileAgent, task: AgentTask) => MobileAgentWaitReason | undefined;
  unread: (agent: MobileAgent, chatId: string) => boolean;
  /** `changedAt` is the last change of the chat: a settle of this phone that is older than it no longer counts. */
  settledBy: (serverId: string, agentId: string, chatId: string, changedAt: number) => ChatSettledBy | undefined;
  snoozedUntil: (agent: MobileAgent) => number | undefined;
}

const time = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);

/** A turn of a server that is away can have ended, so the phone does not show it as work. */
function restingTask(task: AgentTask): AgentTask {
  return task.state === "running" || task.state === "queued" || task.awaitedReplies?.length
    ? { ...task, state: task.state === "closed" ? "closed" : "idle", hold: null, awaitedReplies: [] }
    : task;
}

/**
 * The chats of the agents, each with the state of the shared rule (`chat-state.ts`). A worker, a thread
 * that another chat started and that still runs, is part of that chat and has no row while it does not
 * wait for the user.
 */
export function agentChats(agents: readonly MobileAgent[], facts: ChatFacts): AgentChat[] {
  const chats: AgentChat[] = [];
  const add = (
    agent: MobileAgent,
    task: AgentTask | null,
    phase: ChatPhase,
    wait: MobileAgentWaitReason | undefined,
    changedAt: number,
  ) => {
    const id = task?.id ?? THREAD_SETTLEMENT_MAIN_THREAD_ID;
    const input = {
      phase,
      unread: facts.unread(agent, id),
      settled: facts.settledBy(agent.serverId, agent.id, id, changedAt),
      closed: task?.state === "closed",
    };
    chats.push({
      ...input,
      key: `${agent.serverId}:${agent.id}:${id}`,
      id,
      agent,
      task,
      wait,
      changedAt,
      state: chatState(input),
      snoozedUntil: task ? undefined : facts.snoozedUntil(agent),
      live: facts.live(agent.serverId),
    });
  };
  for (const agent of agents) {
    const live = facts.live(agent.serverId);
    const own = live ? facts.activity(agent) : undefined;
    add(agent, null, own?.wait ? "waiting" : own?.working ? "working" : "idle", own?.wait, time(agent.updatedAt));
    for (const task of facts.tasks(agent)) {
      const wait = live ? facts.taskWait(agent, task) : undefined;
      // A worker that waits for the user shows, so that the wait does not go unseen.
      if (task.worker && wait === undefined) continue;
      const phase = taskChatPhase(live ? task : restingTask(task), { waiting: wait !== undefined });
      add(agent, task, phase, wait, time(task.closedAt ?? task.updatedAt));
    }
  }
  return chats;
}

/**
 * The Working section: the chats that need the user, work, or are done and not read. A snoozed chat
 * stays out until it works or waits, or until its snooze ends.
 */
export function workingChats(chats: readonly AgentChat[]): AgentChat[] {
  return workingSection(
    chats.filter((chat) => !chat.snoozedUntil || chat.phase === "waiting" || chat.phase === "working"),
  );
}

/** What the user can do with the chat now. A wait or work comes before a settle, so the chat has none then. */
export function settleAction(chat: Pick<AgentChat, "phase" | "state" | "live">): "settle" | "restore" | null {
  if (!chat.live) return null;
  if (chat.state === "settled") return "restore";
  return chat.phase === "waiting" || chat.phase === "working" ? null : "settle";
}

const dayStart = (at: number) => {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

export interface ChatDay<T> {
  /** The first moment of the local day. */
  day: number;
  /** `today` and `yesterday` have their own names. */
  name: "today" | "yesterday" | "date";
  chats: T[];
}

/** The chats that are not settled, by the local day of their last change, the newest first. */
export function chatDays<T extends AgentChat>(chats: readonly T[], now: number): ChatDay<T>[] {
  const today = dayStart(now);
  const yesterday = dayStart(today - 1);
  const days: ChatDay<T>[] = [];
  const open = chats
    .filter((chat) => chat.state !== "settled")
    .sort((left, right) => right.changedAt - left.changedAt || left.key.localeCompare(right.key));
  for (const chat of open) {
    const day = dayStart(chat.changedAt);
    const last = days.at(-1);
    if (last?.day === day) last.chats.push(chat);
    else days.push({ day, name: day >= today ? "today" : day === yesterday ? "yesterday" : "date", chats: [chat] });
  }
  return days;
}
