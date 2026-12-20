/**
 * Where a chat of the sidebar shows: in Working, in Settled, or under its bot only. The shared rule
 * (`chatState` in `@pokebots/team-client/chat-state`) decides; this module only gives it the inputs that
 * the sidebar holds. Pins and snoozes are not states, so they do not move a chat here.
 */

import {
  type ChatSectionItem,
  type ChatSettledBy,
  type ChatState,
  chatSettledBy,
  chatState,
  SETTLED_PAGE_SIZE,
  settledSection,
  workingSection,
} from "@pokebots/team-client/chat-state";
import { activeThreadSettle, type SidebarThreadActivity, type SidebarThreadPreference } from "./sidebar-thread-shelves";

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
    settled: sidebarChatSettledBy(source.activity, source.preference),
    closed: source.closed,
    changedAt: changedAt(source),
  };
}

/** The state of one chat, from the shared rule. */
export function sidebarChatState(source: SidebarChatSource): ChatState {
  return chatState(sidebarChatItem(source));
}

/**
 * The two sections of the list. `settledPages` is how many pages of `SETTLED_PAGE_SIZE` the Settled
 * section shows; `settledCount` counts all of them.
 */
export function sidebarChatSections<T extends SidebarChatSource>(
  sources: readonly T[],
  settledPages: number,
): { working: (T & ChatSectionItem)[]; settled: (T & ChatSectionItem)[]; settledCount: number } {
  const items = sources.map(sidebarChatItem);
  const allSettled = settledSection(items, Number.POSITIVE_INFINITY);
  return {
    working: workingSection(items),
    settled: allSettled.slice(0, Math.max(1, settledPages) * SETTLED_PAGE_SIZE),
    settledCount: allSettled.length,
  };
}
