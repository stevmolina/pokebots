// The state of a chat, for every client: the sidebar, the Chats tab of a bot and the mobile app read it
// from here, so one chat never shows two states. Pure: no clock, no storage, no I/O. The inputs are the
// agent tasks (`AgentTask`) and the settlement of the host (`ThreadSettlementState`).

import {
  type AgentTask,
  type AgentTaskActivity,
  isAgentTaskActivity,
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
