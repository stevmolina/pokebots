// The state of a chat, for every client: the sidebar, the Chats tab of a bot and the mobile app read it
// from here, so one chat never shows two states. Pure: no clock, no storage, no I/O. The inputs are the
// agent tasks (`AgentTask`) and the settlement of the host (`ThreadSettlementState`).

import {
  type AgentTask,
  type AgentTaskActivity,
  isAgentTaskActivity,
  THREAD_SETTLE_IDLE_MS,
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
  moreChats: "common.chatActivity.moreChats",
  recent: "common.chatActivity.recent",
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

/** Read only a structured activity field. Progress text can contain a user or provider description. */
export function chatActivity(activity: string | null | undefined): ChatActivity {
  return isAgentTaskActivity(activity) ? activity : "working";
}

/**
 * What a chat is for the member now. When several apply, the first one in this order counts:
 * - `needsYou`: it waits for an approval, an answer or a takeover, or its last turn failed, was
 *   interrupted or hit a usage limit and the member did not see that yet.
 * - `working`: a turn runs or waits to start, and nothing waits for the member.
 * - `doneUnread`: the last turn finished after the member last opened the chat.
 * - `quiet`: read, at rest and not settled.
 * - `settled`: the member or the host settled it, or the task is closed (archived).
 *
 * Two facts stop a state from applying. A closed task is always `settled`. A settle of the member covers
 * the unread output and the failure that came before it, so only a wait or work comes before that settle.
 */
export type ChatState = "needsYou" | "working" | "doneUnread" | "quiet" | "settled";

/** What the work of a chat does now, before the read mark and the settlement count. */
export type ChatPhase = "waiting" | "limited" | "working" | "failed" | "interrupted" | "done" | "idle";

/** Who settled a chat: the member, or the host after the idle time or at a merge. */
export type ChatSettledBy = "user" | "host";

export interface ChatStateInput {
  /** `taskChatPhase` gives it for a side thread. The client gives it for the agent's own chat. */
  phase: ChatPhase;
  /** The chat has output that the member did not read. */
  unread: boolean;
  /**
   * The member saw that the turn failed, was interrupted or hit a limit. Without it, a chat with no
   * unread output counts as seen. Give it when the client knows better: a failed turn can have no output.
   */
  endedSeen?: boolean | undefined;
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
}

/** The chats that the Settled section adds at a time. */
export const SETTLED_PAGE_SIZE = 25;

/**
 * The one rule for the state of a chat. Pins and snoozes are not states: a client that shows them
 * places those chats itself.
 */
export function chatState(input: ChatStateInput): ChatState {
  // An archived chat has no turn and no request, and its unread output does not bring it back.
  if (input.closed) return "settled";
  if (input.phase === "waiting") return "needsYou";
  if (input.phase === "working") return "working";
  // The member's own settle covers the output and the failure that came before it. The host wakes the
  // chat when newer work comes, so a settle that stands is never older than them.
  if (input.settled === "user") return "settled";
  const ended = input.phase === "failed" || input.phase === "interrupted" || input.phase === "limited";
  if (ended && !(input.endedSeen ?? !input.unread)) return "needsYou";
  if (input.unread) return "doneUnread";
  return input.settled ? "settled" : "quiet";
}

/** Who settled the chat, from the state that its host keeps. Undefined for a chat that is not settled. */
export function chatSettledBy(
  state: { settledAt?: number | undefined; settledBy?: ThreadSettledBy | undefined } | undefined,
): ChatSettledBy | undefined {
  if (state?.settledAt === undefined) return undefined;
  return state.settledBy === "user" ? "user" : "host";
}

/** The phase of a side thread. */
export function taskChatPhase(
  task: Pick<AgentTask, "state" | "hold" | "outcome" | "awaitedReplies">,
  now: {
    /** An approval, a question or a browser takeover of this thread waits for the member. */
    waiting: boolean;
    /** Work that the task does not show yet: a message on its way, or a subagent that runs on. */
    busy?: boolean | undefined;
  },
): ChatPhase {
  if (now.waiting) return "waiting";
  if (task.hold === "usage-limit") return "limited";
  if (task.state === "running" || task.state === "queued" || now.busy || task.awaitedReplies?.length) return "working";
  if (task.outcome === "completed") return "done";
  return task.outcome ?? "idle";
}

/** The chats of the Working section: `needsYou`, `working` and `doneUnread` in one list, the newest change first. */
export function workingSection<T extends ChatSectionItem>(chats: readonly T[]): T[] {
  return chats
    .filter((chat) => {
      const state = chatState(chat);
      return state === "needsYou" || state === "working" || state === "doneUnread";
    })
    .sort(newestFirst);
}

/**
 * The chats of the Settled section, the newest change first: `pages` pages of `SETTLED_PAGE_SIZE`.
 * Give `Number.POSITIVE_INFINITY` for all of them, for example to count them.
 */
export function settledSection<T extends ChatSectionItem>(chats: readonly T[], pages = 1): T[] {
  return chats
    .filter((chat) => chatState(chat) === "settled")
    .sort(newestFirst)
    .slice(0, pages * SETTLED_PAGE_SIZE);
}

/** Chats with the same time keep the order of their keys, so a section does not move when nothing changed. */
function newestFirst(left: ChatSectionItem, right: ChatSectionItem): number {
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
 * - After the member left, a settle of the host counts when the idle time is over. The idle time starts
 *   when the member left or at the last change, the later of the two.
 * - After the member left, the chat sorts by the leave time, so it is the first of its group.
 */
export function visitedChat<T extends ChatSectionItem>(chat: T, visit: ChatVisit | undefined, now: number): T {
  if (!visit || visit.openedState === "settled") return chat;
  const leftAt = visit.leftAt;
  const changedAt = leftAt === undefined ? chat.changedAt : Math.max(chat.changedAt, leftAt);
  const held = leftAt === undefined || now < changedAt + THREAD_SETTLE_IDLE_MS;
  const settled = chat.settled === "host" && held ? undefined : chat.settled;
  if (changedAt === chat.changedAt && settled === chat.settled) return chat;
  return { ...chat, changedAt, settled };
}

/**
 * The state that gives the group of a chat in a list that has a Done group. It is the state of the
 * visited chat, with one difference: a Done chat that the member has open stays in Done after the read.
 * Use `chatState(visitedChat(...))` for the marks of the row, so the unread mark goes away.
 */
export function chatPlaceState(chat: ChatSectionItem, visit: ChatVisit | undefined, now: number): ChatState {
  const state = chatState(visitedChat(chat, visit, now));
  const open = visit !== undefined && visit.leftAt === undefined;
  return open && visit.openedState === "doneUnread" && state === "quiet" ? "doneUnread" : state;
}

/** A chat in a section of `chatListSections`, with the state for the marks of its row. */
export interface ChatListRow<T> {
  chat: T;
  /** `doneUnread` shows the unread mark. A Done chat that the member has open is `quiet` in the Done section. */
  state: ChatState;
}

/**
 * The sections of the chat list of one bot. It is one flat list: no section is in another section. Each
 * client shows a section with its label from `chatListText` and hides a section that has no chat.
 */
export interface ChatListSections<T> {
  /** The chats that need the member, then the chats that work. */
  working: ChatListRow<T>[];
  /** The chats with output that the member did not read, and the Done chat that the member has open. */
  done: ChatListRow<T>[];
  /** The other chats that are not settled. A chat that the member left is first. */
  recent: ChatListRow<T>[];
  /** All settled chats. A client shows them `SETTLED_PAGE_SIZE` at a time. */
  settled: ChatListRow<T>[];
}

/** The sections of a chat list, in the order that every client shows them. */
export const CHAT_LIST_SECTIONS = ["working", "done", "recent", "settled"] as const satisfies ReadonlyArray<
  keyof ChatListSections<unknown>
>;

/**
 * Puts the chats of one bot in the sections of its list, for every client. In each section the newest
 * change is first. Give a new chat with no message a `changedAt` of `Number.MAX_SAFE_INTEGER` to make it
 * the first chat of Recent.
 */
export function chatListSections<T extends ChatSectionItem>(
  chats: readonly T[],
  now: number,
  visits?: ChatVisits,
): ChatListSections<T> {
  type Placed = ChatListRow<T> & { changedAt: number };
  const needs: Placed[] = [];
  const working: Placed[] = [];
  const done: Placed[] = [];
  const recent: Placed[] = [];
  const settled: Placed[] = [];
  for (const chat of chats) {
    const visit = visits?.get(chat.key);
    const visited: ChatSectionItem = visitedChat(chat, visit, now);
    const placed = { chat, state: chatState(visited), changedAt: visited.changedAt };
    const place = chatPlaceState(chat, visit, now);
    if (place === "needsYou") needs.push(placed);
    else if (place === "working") working.push(placed);
    else if (place === "doneUnread") done.push(placed);
    else if (place === "settled") settled.push(placed);
    else recent.push(placed);
  }
  // The same order as `newestFirst`, with the time of the visited chat.
  const byNewest = (left: Placed, right: Placed) =>
    right.changedAt - left.changedAt || left.chat.key.localeCompare(right.chat.key);
  const rows = (list: Placed[]): ChatListRow<T>[] => list.sort(byNewest).map(({ chat, state }) => ({ chat, state }));
  return {
    working: [...rows(needs), ...rows(working)],
    done: rows(done),
    recent: rows(recent),
    settled: rows(settled),
  };
}
