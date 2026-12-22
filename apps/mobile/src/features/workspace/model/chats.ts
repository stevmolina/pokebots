import { type AgentTask, THREAD_SETTLEMENT_MAIN_THREAD_ID } from "@pokebots/contracts/ipc";
import {
  type ChatActivity,
  type ChatPhase,
  type ChatSectionItem,
  type ChatSettledBy,
  type ChatState,
  type ChatVisits,
  chatActivity,
  chatPlaceState,
  chatState,
  taskChatPhase,
  visitedChat,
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
  /** The state for the marks of the row, with the visit of this phone. */
  state: ChatState;
  /**
   * The state that gives the group of the chat, with the visit of this phone: a Done chat that the member
   * has open stays in Done after the read.
   */
  place: ChatState;
  activity?: ChatActivity | undefined;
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
  activity: (
    agent: MobileAgent,
  ) => { working: boolean; activity?: string | undefined; wait: MobileAgentWaitReason | undefined } | undefined;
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
    activity?: string,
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
      place: chatState(input),
      activity: phase === "working" ? chatActivity(activity) : undefined,
      snoozedUntil: task ? undefined : facts.snoozedUntil(agent),
      live: facts.live(agent.serverId),
    });
  };
  for (const agent of agents) {
    const live = facts.live(agent.serverId);
    const own = live ? facts.activity(agent) : undefined;
    add(
      agent,
      null,
      own?.wait ? "waiting" : own?.working ? "working" : "idle",
      own?.wait,
      time(agent.updatedAt),
      own?.activity,
    );
    for (const task of facts.tasks(agent)) {
      const wait = live ? facts.taskWait(agent, task) : undefined;
      // A worker that waits for the user shows, so that the wait does not go unseen.
      if (task.worker && wait === undefined) continue;
      const phase = taskChatPhase(live ? task : restingTask(task), { waiting: wait !== undefined });
      add(
        agent,
        task,
        phase,
        wait,
        time(task.closedAt ?? task.updatedAt),
        live && task.state === "running" && task.activeTurnId ? task.activity : undefined,
      );
    }
  }
  return chats;
}

/**
 * The chats with the visits of this phone (`chatVisitsAfter`). An open chat keeps its place, and a chat that
 * the member left sorts by the leave time. The function returns the same chat when it has no visit.
 */
export function visitedChats(chats: readonly AgentChat[], visits: ChatVisits, now: number): AgentChat[] {
  if (visits.size === 0) return chats.slice();
  return chats.map((chat) => {
    const visit = visits.get(chat.key);
    if (!visit) return chat;
    const visited = visitedChat(chat, visit, now);
    return { ...visited, state: chatState(visited), place: chatPlaceState(chat, visit, now) };
  });
}

const ACTIVE_PLACES: ReadonlySet<ChatState> = new Set(["needsYou", "working", "doneUnread"]);

/**
 * The chats that need the user, work, or are done and not read, the newest change first. A Done chat that
 * the member has open stays. A snoozed chat stays out until it works or waits, or until its snooze ends.
 */
export function workingChats(chats: readonly AgentChat[]): AgentChat[] {
  return chats
    .filter(
      (chat) =>
        ACTIVE_PLACES.has(chat.place) && (!chat.snoozedUntil || chat.phase === "waiting" || chat.phase === "working"),
    )
    .sort((left, right) => right.changedAt - left.changedAt || left.key.localeCompare(right.key));
}

/** What the user can do with the chat now. A wait or work comes before a settle, so the chat has none then. */
export function settleAction(chat: Pick<AgentChat, "phase" | "state" | "live">): "settle" | "restore" | null {
  if (!chat.live) return null;
  if (chat.state === "settled") return "restore";
  return chat.phase === "waiting" || chat.phase === "working" ? null : "settle";
}
