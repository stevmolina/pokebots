import type { AgentQueueWait } from "@pokebots/contracts/ipc";
import { type AgentTask, THREAD_SETTLEMENT_MAIN_THREAD_ID } from "@pokebots/contracts/ipc";
import { isInternalTask, raisedWaits, shownChatKey } from "@pokebots/team-client/chat-lineage";
import type { ChatQueueStatus } from "@pokebots/team-client/chat-state";
import {
  type ChatActivity,
  type ChatPhase,
  type ChatPlace,
  type ChatSectionItem,
  type ChatSettledBy,
  type ChatState,
  type ChatVisits,
  chatActivity,
  chatPlaceState,
  chatRun,
  chatState,
  taskChatPhase,
  taskQueueStatus,
  visitedChat,
} from "@pokebots/team-client/chat-state";
import type { MobileAgentWaitReason } from "./agent-activity";
import type { MobileAgent } from "./workspace-types";

/** One chat of an agent: its own chat, or a side thread. */
export interface AgentChat extends ChatSectionItem {
  /** Its message waits for its turn or starts. */
  queue?: ChatQueueStatus | undefined;
  /** The thread id of the host: `main` for the agent's own chat, else the task id. */
  id: string;
  agent: MobileAgent;
  /** Null for the agent's own chat. */
  task: AgentTask | null;
  /** The state for the marks of the row, with the visit of this phone. */
  state: ChatState;
  /**
   * The state that gives the group of the chat, with the visit of this phone (`chatPlaceState`): a chat
   * that the member read stays in Done, and a read chat of an earlier day is in Settled.
   */
  place: ChatPlace;
  activity?: ChatActivity | undefined;
  /** What the chat waits on from the user. */
  wait: MobileAgentWaitReason | undefined;
  /** The end of the snooze of the chat, while it lasts. */
  snoozedUntil: number | undefined;
  /** The host gave no message time for this own chat yet, so `changedAt` is the time of the bot profile. */
  undated: boolean;
  /** The chat has a row in the sections of home. A bot with no conversation has none. */
  listed: boolean;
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
  /** The host says what each thread is for (`agent-thread-purpose-v1`). */
  purposed?: (serverId: string) => boolean;
  taskWait: (agent: MobileAgent, task: AgentTask) => MobileAgentWaitReason | undefined;
  /**
   * What the internal work of a chat waits for (`useRaisedWaits`). That work can belong to an agent that is not
   * in the list. Without it, the tasks of the listed agents give it.
   */
  raisedWait?: (agent: MobileAgent, taskId: string | null) => MobileAgentWaitReason | undefined;
  /** The chat (`main` or a task id) waits for work after its turn ended: a command, a routine run or an open plan. */
  background: (agent: MobileAgent, chatId: string) => boolean;
  /** The last turn in the agent's own chat failed. A side thread has its own outcome. */
  failed?: (agent: MobileAgent) => boolean;
  unread: (agent: MobileAgent, chatId: string) => boolean;
  /** What the host says about the message of this chat (`main` or a task id) that waits for its turn. */
  queueWait?: (agent: MobileAgent, chatId: string) => AgentQueueWait | undefined;
  /** `changedAt` is the last change of the chat: a settle of this phone that is older than it no longer counts. */
  settledBy: (serverId: string, agentId: string, chatId: string, changedAt: number) => ChatSettledBy | undefined;
  /** When the user brought the chat back from Settled, in milliseconds. */
  reopenedAt: (serverId: string, agentId: string, chatId: string) => number | undefined;
  snoozedUntil: (agent: MobileAgent, chatId: string, phase: ChatPhase) => number | undefined;
  /** When the agent last answered in its own chat (`mainMessageTimes`). Undefined while the phone does not know. */
  mainMessageAt: (agent: MobileAgent) => number | undefined;
}

/** A chat before the visits and the time give its group. */
type PlainChat = Omit<AgentChat, "place" | "listed">;

const time = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);

/**
 * The time of the last reply in each agent's own chat, by agent id, from a runtime snapshot of the host.
 * The host sends one at connect and after a turn, so the phone knows the time without a read of the chat.
 */
export function mainMessageTimes(
  latestMessages: readonly { agentId: string; createdAt: string }[],
): Record<string, number> {
  return Object.fromEntries(latestMessages.map((message) => [message.agentId, time(message.createdAt)]));
}

/** A turn of a server that is away can have ended, so the phone does not show it as work. */
function restingTask(task: AgentTask): AgentTask {
  return task.state === "running" || task.state === "queued" || task.awaitedReplies?.length
    ? { ...task, state: task.state === "closed" ? "closed" : "idle", hold: null, awaitedReplies: [] }
    : task;
}

/** What the internal work of each chat waits for, from the tasks of the listed agents. */
function listedRaisedWaits(agents: readonly MobileAgent[], facts: ChatFacts): NonNullable<ChatFacts["raisedWait"]> {
  const byServer = new Map<string, { agents: Map<string, MobileAgent>; tasks: AgentTask[] }>();
  for (const agent of agents) {
    const server = byServer.get(agent.serverId) ?? { agents: new Map<string, MobileAgent>(), tasks: [] };
    byServer.set(agent.serverId, server);
    server.agents.set(agent.id, agent);
    server.tasks.push(...facts.tasks(agent));
  }
  const raised = new Map(
    [...byServer].map(([serverId, server]) => [
      serverId,
      raisedWaits(server.tasks, (task) => {
        const agent = facts.live(serverId) ? server.agents.get(task.agentId) : undefined;
        return agent && facts.taskWait(agent, task);
      }),
    ]),
  );
  return (agent, taskId) => raised.get(agent.serverId)?.get(shownChatKey({ agentId: agent.id, taskId }));
}

/**
 * The chats of the agents, each with the state of the shared rule (`chat-state.ts`). A worker, a thread
 * that another chat started and that still runs, is part of that chat and has no row while it does not
 * wait for the user. Internal work has no row at all: the chat that asked for it waits in its place.
 */
export function agentChats(agents: readonly MobileAgent[], facts: ChatFacts): PlainChat[] {
  const chats: PlainChat[] = [];
  const add = (
    agent: MobileAgent,
    task: AgentTask | null,
    phase: ChatPhase,
    wait: MobileAgentWaitReason | undefined,
    changedAt: number,
    activity?: string,
    undated = false,
    queue: ChatQueueStatus | null = null,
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
      changedAt: Math.max(changedAt, facts.reopenedAt(agent.serverId, agent.id, id) ?? 0),
      state: chatState(input),
      activity: phase === "working" ? chatActivity(activity) : undefined,
      queue: queue ?? undefined,
      snoozedUntil: facts.snoozedUntil(agent, id, phase),
      undated,
      live: facts.live(agent.serverId),
    });
  };
  const raisedWait = facts.raisedWait ?? listedRaisedWaits(agents, facts);
  for (const agent of agents) {
    const live = facts.live(agent.serverId);
    const own = live ? facts.activity(agent) : undefined;
    // `agent.updatedAt` also moves for side threads and settings, so it is not the time of this chat.
    const messageAt = facts.mainMessageAt(agent);
    const ownWait = own?.wait ?? raisedWait(agent, null);
    const run = chatRun({
      needsUser: Boolean(ownWait),
      working: Boolean(own?.working || (live && facts.background(agent, THREAD_SETTLEMENT_MAIN_THREAD_ID))),
      wait: live ? facts.queueWait?.(agent, THREAD_SETTLEMENT_MAIN_THREAD_ID) : undefined,
      failed: live && facts.failed?.(agent),
    });
    add(
      agent,
      null,
      run.phase,
      ownWait,
      messageAt ?? time(agent.updatedAt),
      own?.activity,
      messageAt === undefined,
      run.queue,
    );
    for (const task of facts.tasks(agent)) {
      if (isInternalTask(task)) continue;
      // The host did not say yet what this thread is for. The list reads again, and no row flashes.
      if (task.origin === "agent" && task.purpose === undefined && facts.purposed?.(agent.serverId)) continue;
      const wait = live ? (facts.taskWait(agent, task) ?? raisedWait(agent, task.id)) : undefined;
      // On an older host, a worker that waits for the user shows, so that the wait does not go unseen.
      if (task.worker && task.purpose === undefined && wait === undefined) continue;
      const taskPhase = taskChatPhase(live ? task : restingTask(task), {
        waiting: wait !== undefined,
        busy: live && facts.background(agent, task.id),
      });
      // The host knows of a waiting message before the task list is read again.
      const queue =
        live && taskPhase !== "waiting" && taskPhase !== "limited"
          ? taskQueueStatus(task, facts.queueWait?.(agent, task.id))
          : null;
      const phase = queue ? "working" : taskPhase;
      add(
        agent,
        task,
        phase,
        wait,
        time(task.closedAt ?? task.updatedAt),
        live && task.state === "running" && task.activeTurnId ? task.activity : undefined,
        false,
        queue,
      );
    }
  }
  return chats;
}

/**
 * The chats with their group, from the visits of this phone (`chatVisitsAfter`) and the time. A visit does
 * not change the order of the chats.
 *
 * An own chat with no message time has no row while it is quiet: the bot has no conversation, or the host
 * did not send the time. A visit of a quiet chat does not give it a row. A chat that the member opened
 * while it was unread or at work keeps its row, so a read does not take it out of Done.
 */
export function visitedChats(chats: readonly PlainChat[], visits: ChatVisits, now: number): AgentChat[] {
  return chats.map((chat) => {
    const visit = visits.get(chat.key);
    const visited = visitedChat(chat, visit, now);
    const state = chatState(visited);
    const opened = visit?.openedState;
    const listed = !chat.undated || state !== "quiet" || (!!opened && opened !== "quiet" && opened !== "settled");
    return { ...visited, state, listed, place: listed ? chatPlaceState(chat, visit, now) : "settled" };
  });
}

/** The order of the chats in a group: the newest change first. */
export function newestChatFirst(left: AgentChat, right: AgentChat): number {
  return right.changedAt - left.changedAt || left.key.localeCompare(right.key);
}

/** The chats that need the user, work or finished, without the snoozed ones, the newest change first. */
export function workingChats(chats: readonly AgentChat[]): AgentChat[] {
  return chats
    .filter((chat) => chat.listed && chat.place !== "settled" && chat.snoozedUntil === undefined)
    .sort(newestChatFirst);
}

/** What the user can do with the chat now. A wait or work comes before a settle, so the chat has none then. */
export function settleAction(chat: Pick<AgentChat, "phase" | "place" | "live">): "settle" | "restore" | null {
  if (!chat.live) return null;
  if (chat.place === "settled") return "restore";
  return chat.phase === "waiting" || chat.phase === "working" ? null : "settle";
}
