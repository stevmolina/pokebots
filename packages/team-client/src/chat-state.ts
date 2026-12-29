// The state of a chat, for every client: the sidebar, the Chats tab of a bot and the mobile app read it
// from here, so one chat never shows two states. Pure: no clock, no storage, no I/O. The inputs are the
// agent tasks (`AgentTask`) and the settlement of the host (`ThreadSettlementState`).

import {
  type AgentQueueWait,
  type AgentQueueWaitReason,
  type AgentQueueWaitState,
  type AgentTask,
  type AgentTaskActivity,
  isAgentTaskActivity,
  type QueueDelivery,
  THREAD_VISIT_HOLD_MS,
  type ThreadSettledBy,
} from "@pokebots/contracts/ipc";

import type { AppTextKey } from "@pokebots/i18n";

/** The live step of a working chat. A missing or unfamiliar signal has no specific icon. */
export type ChatActivity = AgentTaskActivity;

/** Shared catalog keys for the workspace, agent and phone chat lists. */
export const chatListText = {
  working: "common.chatActivity.working",
  thinking: "common.chatActivity.thinking",
  searching: "common.chatActivity.searching",
  reading: "common.chatActivity.reading",
  editing: "common.chatActivity.editing",
  testing: "common.chatActivity.testing",
  running: "common.chatActivity.running",
  needsYou: "common.chatActivity.needsYou",
  done: "common.chatActivity.done",
  snoozed: "common.chatActivity.snoozed",
  settled: "common.chatActivity.settled",
  approve: "common.chatActivity.approve",
  reply: "common.chatActivity.reply",
  failed: "common.chatActivity.failed",
  interrupted: "common.chatActivity.interrupted",
  limited: "common.chatActivity.limited",
  search: "common.chatActivity.search",
  newChat: "common.chatActivity.newChat",
} as const satisfies Record<string, AppTextKey>;

/** A chat with a message that waits for its turn: it counts as work, and its row shows this. */
export interface ChatQueueStatus {
  state: AgentQueueWaitState;
  /** Null while it starts, and when the host does not say why it waits. */
  reason: AgentQueueWaitReason | null;
  /** When the host accepted the message, on the clock of this device. Null when not known. */
  since: string | null;
}

export const queueStateText = {
  queued: "common.chatActivity.queued",
  starting: "common.chatActivity.starting",
} as const satisfies Record<AgentQueueWaitState, AppTextKey>;

export const queueWaitReasonText = {
  "server-full": "common.queueWait.serverFull",
  "low-memory": "common.queueWait.lowMemory",
  "agent-busy": "common.queueWait.agentBusy",
  "usage-limit": "common.queueWait.usageLimit",
  "sign-in": "common.queueWait.signIn",
  "provider-starting": "common.queueWait.providerStarting",
  other: "common.queueWait.other",
} as const satisfies Record<AgentQueueWaitReason, AppTextKey>;

/** The time that a message waited, as `m:ss` or `h:mm:ss`. Never negative. */
export function queueElapsed(since: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - (Date.parse(since) || now)) / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}:${two(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}

export interface ChatRunInput {
  /** The chat waits for an approval, an answer or a takeover. */
  needsUser?: boolean | undefined;
  /** A provider usage limit holds the agent. It counts only while a message of this chat waits for it. */
  limited?: boolean | undefined;
  /** A turn runs, or other live work of the chat: background work or a routine run. */
  working?: boolean | undefined;
  /** The queue of this chat, as far as the client has it. */
  deliveries?: readonly Pick<QueueDelivery, "status" | "createdAt">[] | undefined;
  /** The wait that the host reports for this chat. */
  wait?: AgentQueueWait | null | undefined;
  /** The last turn failed. */
  failed?: boolean | undefined;
  /** The chat has finished work. */
  done?: boolean | undefined;
}

export interface ChatRun {
  phase: ChatPhase;
  /** Set only for a `working` chat whose message is queued or starts. */
  queue: ChatQueueStatus | null;
}

/**
 * The one rule for what the work of a chat does now, for the sidebar, the chat and the phone:
 * needs the member, usage limit, working, starting, queued, failed, done. Pending work is never done, and a
 * limit that holds no message of the chat does not change it: its last turn ended.
 */
export function chatRun(input: ChatRunInput): ChatRun {
  const without = (phase: ChatPhase): ChatRun => ({ phase, queue: null });
  if (input.needsUser) return without("waiting");
  const queue = queueStatus(input);
  if (input.limited && queue) return without("limited");
  if (input.working || input.deliveries?.some((delivery) => delivery.status === "running")) return without("working");
  if (queue) return { phase: "working", queue };
  if (input.failed) return without("failed");
  return without(input.done ? "done" : "idle");
}

function queueStatus({ wait, deliveries }: ChatRunInput): ChatQueueStatus | null {
  const starting = deliveries?.find((delivery) => delivery.status === "starting");
  if (wait?.state === "starting") return { state: "starting", reason: wait.reason, since: wait.since };
  // The queue can be newer than the wait: a start ends the queued state.
  if (starting) return { state: "starting", reason: null, since: wait?.since ?? starting.createdAt };
  if (wait) return { state: "queued", reason: wait.reason, since: wait.since };
  const queued = deliveries?.find((delivery) => delivery.status === "queued");
  return queued ? { state: "queued", reason: null, since: queued.createdAt } : null;
}

const TASK_HOLD_REASONS = {
  "task-limit": "agent-busy",
  "agent-restarting": "provider-starting",
  "usage-limit": "usage-limit",
  "server-busy": "server-full",
  "agent-busy": "agent-busy",
  "one-turn": "agent-busy",
} as const satisfies Record<NonNullable<AgentTask["hold"]>, AgentQueueWaitReason>;

/** The queued state of a side thread: from the wait of the host, else from the task itself. */
export function taskQueueStatus(
  task: Pick<AgentTask, "state" | "hold" | "queuedMessages">,
  wait?: AgentQueueWait | null,
): ChatQueueStatus | null {
  if (task.state === "running" || task.state === "closed") return null;
  if (wait) return { state: wait.state, reason: wait.reason, since: wait.since };
  if (task.state !== "queued") return null;
  return {
    state: "queued",
    reason: task.hold ? TASK_HOLD_REASONS[task.hold] : null,
    since: task.queuedMessages[0]?.createdAt ?? null,
  };
}

/** Read only a structured activity field. Progress text can contain a user or provider description. */
export function chatActivity(activity: string | null | undefined): ChatActivity {
  return isAgentTaskActivity(activity) ? activity : "working";
}

/**
 * What a chat is for the member now. When several apply, the first one in this order counts:
 * - `needsYou`: it waits for an approval, an answer or a takeover, or a usage limit holds its work. A turn that
 *   failed or stopped is over and asks nothing, so its chat is `doneUnread` or `quiet`; its row shows the failure.
 * - `working`: a turn runs or waits to start, or the chat waits for work that comes later, such as a
 *   routine run or another agent, and nothing waits for the member.
 * - `doneUnread`: the last turn finished after the member last opened the chat.
 * - `quiet`: read, at rest and not settled.
 * - `settled`: the member or the host settled it, or the task is closed (archived).
 *
 * Two facts stop a state from applying. A closed task is always `settled`. A settle of the member covers
 * the output, the failure and the work that the agent goes on with, so only a wait comes before that
 * settle. The host ends that settle when the member writes in the chat.
 */
export type ChatState = "needsYou" | "working" | "doneUnread" | "quiet" | "settled";

/**
 * What the work of a chat does now, before the read mark and the settlement count. `limited`: a usage limit
 * holds work that waits.
 */
export type ChatPhase = "waiting" | "limited" | "working" | "failed" | "interrupted" | "done" | "idle";

/** Who settled a chat: the member, or the host after the idle time or at a merge. */
export type ChatSettledBy = "user" | "host" | "pullRequest";

export interface ChatStateInput {
  /** `taskChatPhase` gives it for a side thread. The client gives it for the agent's own chat. */
  phase: ChatPhase;
  /** The chat has output that the member did not read. */
  unread: boolean;
  /**
   * Who settled the chat, from `chatSettledBy`. On a host without `thread-settlement-v1`, give `user`
   * while the settle of this device is not older than the activity of the chat.
   */
  settled?: ChatSettledBy | undefined;
  /** The task is closed: the member or the host archived the chat. */
  closed?: boolean | undefined;
}

/** A chat in a section. `T` in the section functions keeps the caller's own fields. */
export interface ChatSectionItem extends ChatStateInput {
  /** Unique in the list. The agent's own chats all have the thread id `main`, so add the server and the agent. */
  key: string;
  /** The last change of the chat, in milliseconds. */
  changedAt: number;
  /** A new chat with no message yet. */
  draft?: boolean | undefined;
}

/** The chats that the Settled section adds at a time. */
export const SETTLED_PAGE_SIZE = 25;

/** How long a chat that the member read stays in Done. */
export const CHAT_DONE_MS = 24 * 60 * 60_000;

/**
 * The one rule for the state of a chat. Pins and snoozes are not states: a client that shows them
 * places those chats itself. The read mark only separates `doneUnread` from `quiet`, which share a section,
 * so a click on a chat never moves it.
 */
export function chatState(input: ChatStateInput): ChatState {
  // An archived chat has no turn and no request, and its unread output does not bring it back.
  if (input.closed) return "settled";
  if (input.phase === "waiting") return "needsYou";
  // The member's own settle covers the output, the failure and the work that goes on without the member.
  // The host wakes the chat when the member writes in it.
  if (input.settled === "user") return "settled";
  if (input.phase === "working") return "working";
  if (input.phase === "limited") return "needsYou";
  // A verified PR close can settle a completed chat before the owner reads it.
  if (input.settled === "pullRequest" && input.phase === "done") return "settled";
  if (input.unread) return "doneUnread";
  return input.settled ? "settled" : "quiet";
}

/** The last turn of a chat at rest failed. Its row in Done shows that, read or not. */
export function chatFailed(chat: Pick<ChatStateInput, "phase">, state: ChatState): boolean {
  return chat.phase === "failed" && (state === "doneUnread" || state === "quiet");
}

/** Who settled the chat, from the state that its host keeps. Undefined for a chat that is not settled. */
export function chatSettledBy(
  state: { settledAt?: number | undefined; settledBy?: ThreadSettledBy | undefined } | undefined,
): ChatSettledBy | undefined {
  if (state?.settledAt === undefined) return undefined;
  if (state.settledBy === "merged") return "pullRequest";
  return state.settledBy === "user" ? "user" : "host";
}

/** The phase of a side thread. */
export function taskChatPhase(
  task: Pick<AgentTask, "state" | "hold" | "outcome" | "awaitedReplies">,
  now: {
    /** An approval, a question or a browser takeover of this thread waits for the member. */
    waiting: boolean;
    /** Work that the task does not show: a message on its way, a subagent that runs on, or an open wait. */
    busy?: boolean | undefined;
  },
): ChatPhase {
  if (now.waiting) return "waiting";
  if (task.hold === "usage-limit") return "limited";
  if (task.state === "running" || task.state === "queued" || now.busy || task.awaitedReplies?.length) return "working";
  if (task.outcome === "completed") return "done";
  return task.outcome ?? "idle";
}

/** Chats with the same time keep the order of their keys, so a section does not move when nothing changed. */
export function newestChatActivityFirst(left: ChatSectionItem, right: ChatSectionItem): number {
  return right.changedAt - left.changedAt || left.key.localeCompare(right.key);
}

/**
 * The visit of one chat by the member on this device. A list keeps the visits in memory, so a chat does
 * not move while the member reads it. The times are from the clock of this device.
 */
export interface ChatVisit {
  /** The state of the chat when the member opened it. */
  openedState: ChatState;
  /** When the member left the chat, in milliseconds. Undefined while the chat is open. */
  leftAt?: number | undefined;
}

/** The visits of this device, by the `key` of each chat. */
export type ChatVisits = ReadonlyMap<string, ChatVisit>;

/**
 * The visits after the member opened a chat, or left all chats (`open` undefined). The chat that was
 * open gets its leave time. Call it when the open chat changes and when the state of the open chat
 * changes. It returns the same map when nothing changed.
 */
export function chatVisitsAfter(
  visits: ChatVisits,
  open: { key: string; state: ChatState } | undefined,
  now: number,
): ChatVisits {
  let next: Map<string, ChatVisit> | undefined;
  const change = (key: string, visit: ChatVisit) => {
    next ??= new Map(visits);
    next.set(key, visit);
  };
  for (const [key, visit] of visits) {
    if (visit.leftAt === undefined && key !== open?.key) change(key, { ...visit, leftAt: now });
  }
  if (open) {
    const visit = visits.get(open.key);
    if (!visit || visit.leftAt !== undefined) change(open.key, { openedState: open.state });
    // A settled chat that the member opened and that then got new work, or that the member brought
    // back, is not a visit of a settled chat anymore.
    else if (visit.openedState === "settled" && open.state !== "settled") change(open.key, { openedState: open.state });
  }
  return next ?? visits;
}

/**
 * The chat as a list shows it, with the visit of this device.
 * - The member's own settle and an archive always count.
 * - A chat that the member opened from Settled stays as it is.
 * - While the chat is open, a settle of the host does not count: an open chat never settles.
 * - After the member left, a settle of the host counts when the hold time is over. The hold time starts
 *   when the member left or at the last change, the later of the two.
 *
 * A visit never changes the time of the chat, so a click does not move a chat in its section.
 */
export function visitedChat<T extends ChatSectionItem>(chat: T, visit: ChatVisit | undefined, now: number): T {
  if (!chat.settled || chat.settled === "user" || !visit || visit.openedState === "settled") return chat;
  const held = visit.leftAt === undefined || now < Math.max(chat.changedAt, visit.leftAt) + THREAD_VISIT_HOLD_MS;
  return held ? { ...chat, settled: undefined } : chat;
}

/** The state that places a chat in a section. A quiet chat is in Done or in Settled. */
export type ChatPlace = Exclude<ChatState, "quiet">;

/**
 * The state that gives the section of a chat. It is the state of the visited chat, but a chat that the
 * member read has no section of its own: it stays in Done for `CHAT_DONE_MS` after its last change, then it
 * shows in Settled. A chat that the member did not open from Settled does not age while it is open, and it
 * has the full time again after the member leaves it.
 * Use `chatState(visitedChat(...))` for the marks of the row, so the unread mark goes away after the read.
 */
export function chatPlaceState(chat: ChatSectionItem, visit: ChatVisit | undefined, now: number): ChatPlace {
  if (chat.draft) return "working";
  const state = chatState(visitedChat(chat, visit, now));
  if (state !== "quiet") return state;
  const seenAt = visit && visit.openedState !== "settled" ? (visit.leftAt ?? now) : 0;
  return now - Math.max(chat.changedAt, seenAt) < CHAT_DONE_MS ? "doneUnread" : "settled";
}

/** A chat in a section of `chatListSections`, with the state for the marks of its row. */
export interface ChatListRow<T> {
  chat: T;
  /** `doneUnread` shows the unread mark. A chat that the member read is `quiet`. */
  state: ChatState;
}

/**
 * The sections of the chat list of one bot. It is one flat list: no section is in another section. Each
 * client shows a section with its label from `chatListText` and hides a section that has no chat.
 */
export interface ChatListSections<T> {
  /** The chats that wait for the member or a limit, then a new chat with no message, then the chats that work. */
  working: ChatListRow<T>[];
  /** The chats that finished or failed, read or not. */
  done: ChatListRow<T>[];
  /** All settled chats. A client shows them `SETTLED_PAGE_SIZE` at a time. */
  settled: ChatListRow<T>[];
}

/** The sections of a chat list, in the order that every client shows them. */
export const CHAT_LIST_SECTIONS = ["working", "done", "settled"] as const satisfies ReadonlyArray<
  keyof ChatListSections<unknown>
>;

/** Puts the chats of one bot in the sections of its list, for every client. In each section the newest change is first. */
export function chatListSections<T extends ChatSectionItem>(
  chats: readonly T[],
  now: number,
  visits?: ChatVisits,
): ChatListSections<T> {
  const needs: T[] = [];
  const drafts: T[] = [];
  const working: T[] = [];
  const done: T[] = [];
  const settled: T[] = [];
  for (const chat of chats) {
    const place = chatPlaceState(chat, visits?.get(chat.key), now);
    if (chat.draft) drafts.push(chat);
    else if (place === "needsYou") needs.push(chat);
    else if (place === "working") working.push(chat);
    else if (place === "doneUnread") done.push(chat);
    else settled.push(chat);
  }
  const rows = (list: T[]): ChatListRow<T>[] =>
    list
      .sort(newestChatActivityFirst)
      .map((chat) => ({ chat, state: chatState(visitedChat(chat, visits?.get(chat.key), now)) }));
  return { working: [...rows(needs), ...rows(drafts), ...rows(working)], done: rows(done), settled: rows(settled) };
}
