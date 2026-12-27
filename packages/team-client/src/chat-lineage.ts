import type { AgentTask, AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import { isAgentTaskActive } from "./agent-tasks";

/** A chat of an agent: its own chat (`taskId` null) or a side thread. */
export interface LineageChat {
  agentId: string;
  taskId: string | null;
}

/** The workers that one chat started. Both lists are empty on a host without `agent-thread-lineage-v1`. */
export interface ChatLineage {
  /** The workers whose turn runs or waits to start, the oldest first. */
  running: AgentTask[];
  /** The workers that ended, the newest activity first. */
  previous: AgentTask[];
}

/**
 * The workers of one chat among the side threads of every agent: a worker can belong to another agent
 * than the chat that started it.
 */
export function chatLineage(tasks: readonly AgentTask[], chat: LineageChat): ChatLineage {
  const workers = tasks.filter(
    ({ parent }) => parent != null && parent.parentAgentId === chat.agentId && parent.parentTaskId === chat.taskId,
  );
  return {
    running: workers
      .filter(isAgentTaskActive)
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt)),
    previous: workers
      .filter((task) => !isAgentTaskActive(task))
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)),
  };
}

/**
 * The thread is work that an agent does inside another chat, so it has no row, count or notice of its own.
 * Only the host decides it: a thread with no recorded purpose, as on an older host, stays a chat. `parent` names
 * the chat that shows it, which is the own chat of its agent when no chat asked or that chat is gone. An archived
 * one stays out too, because that chat still lists it.
 */
export function isInternalTask(task: Pick<AgentTask, "purpose" | "parent">): boolean {
  return task.purpose === "internal" && task.parent != null;
}

/** The threads that are chats of their own. */
export function ownChats(tasks: readonly AgentTask[]): AgentTask[] {
  return tasks.filter((task) => !isInternalTask(task));
}

/**
 * An event of a joined server does not say what a thread is for. True when it shows a change that can come
 * with another purpose, so the client reads the purposes again. A progress line is no such change.
 */
export function purposeMayChange(held: AgentTask, task: AgentTask): boolean {
  if (task.purpose !== undefined || task.origin !== "agent") return false;
  const turnStarts = task.activeTurnId !== null && task.activeTurnId !== held.activeTurnId;
  // The last read of the purposes failed, so the thread shows until a read says what it is for.
  if (held.purpose === undefined) return turnStarts || task.state !== held.state || task.updatedAt !== held.updatedAt;
  if (!isInternalTask(held)) return false;
  // A person can have written in a thread that starts a turn after its first one.
  if (turnStarts) return held.activeTurnId !== null || held.outcome !== null;
  // A person can make running work a chat of its own, and its parent agent can be deleted while it runs.
  return task.updatedAt !== held.updatedAt && held.activeTurnId === task.activeTurnId;
}

/**
 * The agents with internal work of a thread that left the list of its agent. A deleted parent moves the work to
 * the own chat of its agent, and a parent past the end of the list changes nothing: only a new read tells them
 * apart.
 */
export function agentsOfLostParents(
  lists: () => readonly (AgentTasksSnapshot | undefined)[],
  before: AgentTasksSnapshot | undefined,
  after: AgentTasksSnapshot,
): string[] {
  const left = new Set(after.tasks.map((task) => task.id));
  const lost = new Set(before?.tasks.flatMap((task) => (left.has(task.id) ? [] : [task.id])));
  if (lost.size === 0) return [];
  return lists().flatMap((list) =>
    list?.tasks.some(
      (task) =>
        isInternalTask(task) &&
        task.parent?.parentAgentId === after.agentId &&
        task.parent.parentTaskId !== null &&
        lost.has(task.parent.parentTaskId),
    )
      ? [list.agentId]
      : [],
  );
}

/** What one delegated thread does now. `queued` waits for its turn, `waiting` waits for the person. */
export type DelegatedPhase = "waiting" | "running" | "queued" | "failed" | "stopped" | "completed";

export interface DelegatedItem {
  task: AgentTask;
  phase: DelegatedPhase;
  /** 0 for the work of this chat, 1 for the work that its work started, and so on. */
  depth: number;
  /** A chat of its own that this chat started. Its state shows, and this chat does not wait for it. */
  linked: boolean;
}

export interface DelegatedWork {
  /** Each thread under the thread that started it, in the order of `DELEGATED_PHASES`. */
  items: DelegatedItem[];
  /** The number of internal threads in each phase. A linked chat is not in them. */
  counts: Record<DelegatedPhase, number>;
  /** Internal work runs, waits to start or waits for the person: this chat is not finished. */
  active: boolean;
  /** The last change of any item, in milliseconds. 0 with no item. */
  updatedAt: number;
}

/** What a person must see first comes first. */
export const DELEGATED_PHASES: readonly DelegatedPhase[] = [
  "waiting",
  "running",
  "queued",
  "failed",
  "stopped",
  "completed",
];

const isActivePhase = (phase: DelegatedPhase) => phase === "waiting" || phase === "running" || phase === "queued";

/**
 * All work that one chat started, with the work that this work started. Pure, so the sidebar, the strip
 * above the message box and the phone show the same state.
 */
export function delegatedWork(
  tasks: readonly AgentTask[],
  chat: LineageChat,
  input: {
    /** An approval, a question or a browser takeover of the thread waits for the person. */
    waiting: (task: AgentTask) => boolean;
    /** Ended work shows only when it changed after this time, in milliseconds. */
    since: number;
  },
): DelegatedWork {
  const children = new Map<string, AgentTask[]>();
  for (const task of tasks) {
    if (!task.parent) continue;
    const key = chatKey(task.parent.parentAgentId, task.parent.parentTaskId);
    const held = children.get(key);
    if (held) held.push(task);
    else children.set(key, [task]);
  }
  const counts: DelegatedWork["counts"] = { waiting: 0, running: 0, queued: 0, failed: 0, stopped: 0, completed: 0 };
  let updatedAt = 0;
  const seen = new Set<string>();
  const collect = (agentId: string, taskId: string | null, depth: number): DelegatedItem[] => {
    const groups = (children.get(chatKey(agentId, taskId)) ?? []).flatMap((task): DelegatedItem[][] => {
      if (seen.has(task.id)) return [];
      seen.add(task.id);
      // A host with no purposes keeps the workers of a chat above its message box, as before.
      const linked = task.purpose !== undefined && !isInternalTask(task);
      // A linked chat shows its own work above its own message box.
      const nested = linked ? [] : collect(task.agentId, task.id, depth + 1);
      const own = delegatedPhase(task, input.waiting(task));
      // Work that waits for its own work is not finished.
      const phase =
        !isActivePhase(own) && nested.some((item) => !item.linked && isActivePhase(item.phase)) ? "running" : own;
      const changedAt = Date.parse(task.updatedAt) || 0;
      if (!isActivePhase(phase) && !(changedAt >= input.since)) return nested.length > 0 ? [nested] : [];
      if (!linked) counts[phase] += 1;
      updatedAt = Math.max(updatedAt, changedAt);
      return [[{ task, phase, depth, linked }, ...nested]];
    });
    return groups.sort(compareGroups).flat();
  };
  const items = collect(chat.agentId, chat.taskId, 0);
  // The chat above this work is archived or gone, so the work waits for the person here.
  const here = shownChatKey(chat);
  const raised = tasks.filter(
    (task) =>
      !seen.has(task.id) &&
      isInternalTask(task) &&
      task.state !== "closed" &&
      input.waiting(task) &&
      shownChatKey(shownChatOf(tasks, task)) === here,
  );
  for (const task of raised) {
    counts.waiting += 1;
    updatedAt = Math.max(updatedAt, Date.parse(task.updatedAt) || 0);
  }
  items.unshift(...raised.map((task): DelegatedItem => ({ task, phase: "waiting", depth: 0, linked: false })));
  return { items, counts, active: counts.waiting + counts.running + counts.queued > 0, updatedAt };
}

function delegatedPhase(task: AgentTask, waiting: boolean): DelegatedPhase {
  if (task.state === "closed") return endedPhase(task);
  if (waiting) return "waiting";
  if (task.state === "running") return "running";
  if (task.state === "queued") return "queued";
  // The turn ended, and the answer of another agent starts the next one.
  return task.awaitedReplies?.length ? "running" : endedPhase(task);
}

const endedPhase = ({ outcome }: AgentTask): DelegatedPhase =>
  outcome === "failed" ? "failed" : outcome === "completed" ? "completed" : "stopped";

/** The work of this chat before its linked chats, then by phase, then the oldest first. */
function compareGroups([left]: DelegatedItem[], [right]: DelegatedItem[]): number {
  if (!left || !right) return 0;
  return (
    Number(left.linked) - Number(right.linked) ||
    DELEGATED_PHASES.indexOf(left.phase) - DELEGATED_PHASES.indexOf(right.phase) ||
    Date.parse(left.task.createdAt) - Date.parse(right.task.createdAt)
  );
}

const chatKey = (agentId: string, taskId: string | null) => `${agentId}\n${taskId ?? ""}`;

/**
 * The chat that a person must open to see this thread: the thread itself, or the nearest open chat above
 * internal work. `taskId` is null for the own chat of an agent. An approval of internal work shows there.
 * An archived or deleted chat shows nothing, so the own chat of its agent is the last one.
 */
export function shownChatOf(tasks: readonly AgentTask[], task: AgentTask): LineageChat {
  if (!isInternalTask(task)) return { agentId: task.agentId, taskId: task.id };
  const seen = new Set([task.id]);
  let shown = task;
  while (shown.parent) {
    const { parentAgentId, parentTaskId } = shown.parent;
    const above =
      parentTaskId === null
        ? undefined
        : tasks.find((entry) => entry.agentId === parentAgentId && entry.id === parentTaskId);
    if (!above || seen.has(above.id)) return { agentId: parentAgentId, taskId: null };
    if (!isInternalTask(above) && above.state !== "closed") return { agentId: above.agentId, taskId: above.id };
    seen.add(above.id);
    shown = above;
  }
  return { agentId: shown.agentId, taskId: null };
}

/**
 * What internal work waits for, by the chat that shows it (`shownChatKey`). The chat above a waiting
 * thread needs the person, because the thread has no row of its own. An approval comes first.
 */
export function raisedWaits<Reason extends string>(
  tasks: readonly AgentTask[],
  waitOf: (task: AgentTask) => Reason | undefined,
): Map<string, Reason> {
  const raised = new Map<string, Reason>();
  for (const task of tasks) {
    if (!isInternalTask(task)) continue;
    const reason = waitOf(task);
    if (reason === undefined) continue;
    const key = shownChatKey(shownChatOf(tasks, task));
    if (!raised.has(key) || reason === "approval") raised.set(key, reason);
  }
  return raised;
}

export const shownChatKey = (chat: LineageChat) => chatKey(chat.agentId, chat.taskId);
