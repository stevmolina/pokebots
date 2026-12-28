/**
 * The shared chat rule classifies each chat. The sidebar displays active snoozes in More chats.
 */

import {
  type ChatSectionItem,
  type ChatSettledBy,
  type ChatState,
  type ChatVisits,
  chatPlaceState,
  chatSettledBy,
  chatState,
  visitedChat,
} from "@pokebots/team-client/chat-state";
import {
  activeThreadSettle,
  activeThreadSnooze,
  type SidebarThreadActivity,
  type SidebarThreadPreference,
} from "./sidebar-thread-shelves";

/** One chat as the sidebar holds it: its activity, its preference and its task state. */
export interface SidebarChatSource {
  key: string;
  activity: SidebarThreadActivity;
  preference: SidebarThreadPreference;
  /** The task of the chat is closed: the member or the host archived it. */
  closed?: boolean | undefined;
}

/**
 * Who settled the chat. A host with `thread-settlement-v1` decides. On another host, the settle of
 * this device stands while it is not older than the activity of the chat.
 */
export function sidebarChatSettledBy(
  activity: SidebarThreadActivity,
  preference: SidebarThreadPreference,
): ChatSettledBy | undefined {
  if (preference.serverDecides) return chatSettledBy(preference);
  return activeThreadSettle(activity, preference.settledAt) ? "user" : undefined;
}

/**
 * The time that sorts a chat. While it works, it is the start of the work or the last message of the member,
 * so the steps of two chats at work do not swap their rows. Else it is the last change of the chat, or a
 * settle or a reopen of the member. A settle of the host does not count: it can come while the chat is open.
 */
function changedAt(source: SidebarChatSource): number {
  const { activity, preference } = source;
  const started = Math.max(activity.userAt ?? 0, activity.startedAt ?? 0);
  if (activity.phase === "working") {
    const orderAt = activity.workingOrderAt ?? started;
    if (orderAt > 0) return orderAt;
  }
  const settledAt = sidebarChatSettledBy(activity, preference) === "user" ? preference.settledAt : undefined;
  return Math.max(activity.eventAt, started, settledAt ?? 0, preference.reopenedAt ?? 0);
}

/** The input of the rule for one chat, with the caller's own fields. */
export function sidebarChatItem<T extends SidebarChatSource>(source: T): T & ChatSectionItem {
  return {
    ...source,
    phase: source.activity.phase,
    unread: source.activity.unread,
    settled: sidebarChatSettledBy(source.activity, source.preference),
    closed: source.closed,
    changedAt: changedAt(source),
  };
}

/** The state of one chat, from the shared rule. */
export function sidebarChatState(source: SidebarChatSource): ChatState {
  return chatState(sidebarChatItem(source));
}

/** The sections of the sidebar. Only explicit waits go in Needs you. */
export type SidebarChatGroup = "needsYou" | "working" | "done" | "snoozed" | "settled";

/**
 * Project the shared chat state into the sidebar groups and sort each by latest change. A chat whose work a
 * usage limit holds is at the top of Working. A failed chat is in Done, read or not, and its row shows the
 * failure. The visits of this device keep an open chat in its group: `chatPlaceState` gives the group. Each
 * item is the visited chat, so `chatState(item)` gives the marks of its row: a Done chat that the member
 * read shows no unread mark.
 *
 * A bot that has no conversation yet has no row here. Its chat has only the time of the bot profile, which
 * also moves for a change of its settings. The bot shows in its folder.
 */
export function groupSidebarChats<T extends SidebarChatSource>(
  sources: readonly T[],
  now: number,
  visits?: ChatVisits,
): Record<SidebarChatGroup, (T & ChatSectionItem)[]> {
  const alerts: (T & ChatSectionItem)[] = [];
  const groups: Record<SidebarChatGroup, (T & ChatSectionItem)[]> = {
    needsYou: [],
    working: [],
    done: [],
    snoozed: [],
    settled: [],
  };
  for (const source of sources) {
    const item = sidebarChatItem(source);
    const visit = visits?.get(item.key);
    const { activity, preference } = source;
    // A failed turn with no output counts as read. It had a conversation, so its row stays.
    const ended = activity.phase === "failed" || activity.phase === "limited";
    const missingHistory = (activity.eventAtIsFallback || item.changedAt === 0) && !activity.awaitingMessageTime;
    if (!ended && chatState(item) === "quiet" && missingHistory) continue;
    const place = chatPlaceState(item, visit, now);
    const row = visitedChat(item, visit, now);
    if (place !== "settled" && activeThreadSnooze(activity, preference.snoozed, now, preference.serverDecides))
      groups.snoozed.push(row);
    else if (place === "needsYou" && row.phase !== "waiting") alerts.push(row);
    else groups[place === "doneUnread" ? "done" : place].push(row);
  }
  for (const items of [alerts, ...Object.values(groups)]) {
    items.sort((left, right) => right.changedAt - left.changedAt || left.key.localeCompare(right.key));
  }
  return { ...groups, working: [...alerts, ...groups.working] };
}
