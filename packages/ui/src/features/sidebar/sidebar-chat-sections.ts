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

/** The last change of a chat: its activity, a start, a message of the member, a settle or a reopen. */
function changedAt(source: SidebarChatSource): number {
  const { activity, preference } = source;
  return Math.max(
    activity.eventAt,
    activity.userAt ?? 0,
    activity.startedAt ?? 0,
    preference.settledAt ?? 0,
    preference.reopenedAt ?? 0,
  );
}

/** The input of the rule for one chat, with the caller's own fields. */
export function sidebarChatItem<T extends SidebarChatSource>(source: T): T & ChatSectionItem {
  return {
    ...source,
    phase: source.activity.phase,
    unread: source.activity.unread,
    endedSeen: false,
    settled: sidebarChatSettledBy(source.activity, source.preference),
    closed: source.closed,
    changedAt: changedAt(source),
  };
}

/** The state of one chat, from the shared rule. */
export function sidebarChatState(source: SidebarChatSource): ChatState {
  return chatState(sidebarChatItem(source));
}

export type SidebarChatGroup = Exclude<ChatState, "quiet"> | "recent" | "snoozed";

/**
 * Project the shared chat state into the sidebar groups and sort each by latest change. The visits of
 * this device keep an open chat in its group: `chatPlaceState` gives the group. Each item is the visited
 * chat, so `chatState(item)` gives the marks of its row: a Done chat that the member has open shows no
 * unread mark.
 */
export function groupSidebarChats<T extends SidebarChatSource>(
  sources: readonly T[],
  now: number,
  visits?: ChatVisits,
): Record<SidebarChatGroup, (T & ChatSectionItem)[]> {
  const groups: Record<SidebarChatGroup, (T & ChatSectionItem)[]> = {
    needsYou: [],
    working: [],
    doneUnread: [],
    recent: [],
    snoozed: [],
    settled: [],
  };
  for (const source of sources) {
    const item = sidebarChatItem(source);
    const visit = visits?.get(item.key);
    const place = chatPlaceState(item, visit, now);
    const { activity, preference } = source;
    const snoozed =
      place !== "settled" && activeThreadSnooze(activity, preference.snoozed, now, preference.serverDecides);
    const group = snoozed ? "snoozed" : place === "quiet" ? "recent" : place;
    groups[group].push(visitedChat(item, visit, now));
  }
  for (const items of Object.values(groups)) {
    items.sort((left, right) => right.changedAt - left.changedAt || left.key.localeCompare(right.key));
  }
  return groups;
}
