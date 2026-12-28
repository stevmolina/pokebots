import { isIndefiniteSnooze } from "@pokebots/contracts/ipc";
import {
  type ChatActivity,
  type ChatPhase,
  type ChatQueueStatus,
  chatSettledBy,
  chatState,
} from "@pokebots/team-client/chat-state";

/** What an agent waits for: an answer to its question, an approval, or the user in the browser. */
export type SidebarWaitReason = "question" | "approval" | "takeover";

export const sidebarShelfOrder = ["pinned", "needs", "working", "done", "snoozed", "settled"] as const;
export type SidebarShelf = (typeof sidebarShelfOrder)[number];
export type SidebarThreadPhase = ChatPhase;

export interface SidebarThreadActivity {
  phase: SidebarThreadPhase;
  step?: ChatActivity | undefined;
  /** Set for a `working` chat whose message is queued or starts. */
  queue?: ChatQueueStatus | null | undefined;
  waitReason?: SidebarWaitReason | undefined;
  title?: string | undefined;
  eventAt: number;
  /** The thread has not reported its own activity time yet. */
  eventAtIsFallback?: boolean | undefined;
  /** An unread reply proved this chat exists before the host sent its message time. */
  awaitingMessageTime?: boolean | undefined;
  /** The latest time of the thread that the client learned when the member opened it. It did not move the row. */
  loadedAt?: number | undefined;
  unread: boolean;
  userAt?: number | undefined;
  startedAt?: number | undefined;
  /** The time that orders this turn, even when history gives a more accurate start. */
  workingOrderAt?: number | undefined;
  /** An active turn or queue item ID, if the host provides one. */
  workId?: string | undefined;
  subagents?: number | undefined;
  reconnecting?: boolean | undefined;
}

export interface SidebarThreadDisplay {
  activity: SidebarThreadActivity;
  title: string;
  reconnectAt: number | undefined;
}

/** Retains the displayed activity and stops the shelf clock while the server reconnects. */
export function retainReconnectingThread(
  next: SidebarThreadDisplay,
  previous: SidebarThreadDisplay | undefined,
  now: number,
): SidebarThreadDisplay {
  if (!next.activity.reconnecting) return next;
  return {
    activity: previous ? { ...previous.activity, reconnecting: true } : next.activity,
    title: previous?.title ?? next.title,
    reconnectAt: previous?.reconnectAt ?? now,
  };
}

export interface SidebarThreadPreference {
  pinned?: boolean | undefined;
  settledAt?: number | undefined;
  /** Why the host settled the chat. Only a host that decides (`serverDecides`) names it. */
  settledBy?: "user" | "idle" | "merged" | undefined;
  reopenedAt?: number | undefined;
  snoozed?: { at: number; until: number } | undefined;
  /**
   * The host keeps this preference and settles and wakes the chat itself (`thread-settlement-v1`). Its
   * times are from the host clock, so the client does not compare them with the activity it shows.
   */
  serverDecides?: boolean | undefined;
}

const HOUR = 60 * 60 * 1000;
const RECENT = 72 * HOUR;

export function sidebarEventTime(iso: string | null | undefined): number {
  return (iso && Date.parse(iso)) || 0;
}

function needsUser(phase: SidebarThreadPhase): boolean {
  return phase === "waiting" || phase === "failed" || phase === "limited";
}

/** The latest moment the row knows of, which is never after `now` for a host that keeps its own clock. */
function latestThreadTime(activity: SidebarThreadActivity, now: number): number {
  return Math.max(now, activity.eventAt, activity.userAt ?? 0, activity.startedAt ?? 0);
}

/** The chat does something now, or stopped for the member. */
function isLive(phase: SidebarThreadPhase): boolean {
  return phase === "working" || phase === "waiting";
}

/**
 * The activity a row shows. A start, a wait or an end of work counts as an event now. Another change of
 * phase does not: it comes when the client loads the messages of a chat, for example after a click, and a
 * click must not move a row. A time from the thread can replace an estimate from its agent profile. After
 * that the time never goes back.
 *
 * `open`: the member has the chat open. The messages that load then can show a later time than the list knew,
 * such as the end of the last turn. That time is history, so the row keeps its place, also after the member
 * leaves. A later time than that moves the row.
 *
 * A turn that starts again starts now, also when the host names no work. Keeping the start of an
 * earlier turn would order the row by a turn that ended.
 */
export function sidebarThreadActivity(
  next: SidebarThreadActivity,
  previous: SidebarThreadActivity | undefined,
  now: number,
  open = false,
): SidebarThreadActivity {
  const working = next.phase === "working";
  if (!previous) {
    const startedAt = next.startedAt ?? (working ? next.eventAt || now : undefined);
    return { ...next, startedAt, workingOrderAt: working ? Math.max(startedAt ?? 0, next.userAt ?? 0) : undefined };
  }
  const worked = previous.phase !== next.phase && (isLive(previous.phase) || isLive(next.phase));
  // A host can name the work after it started. That is the same work.
  const hasNewWork = previous.workId !== undefined && next.workId !== undefined && previous.workId !== next.workId;
  const happened = worked || hasNewWork;
  const sameWork = previous.phase === "working" && working && !hasNewWork;
  const startedAt = next.startedAt ?? (working ? (sameWork ? (previous.startedAt ?? now) : now) : undefined);
  // History can supply an older start or a past follow-up. Only a message after the
  // last known activity can move the same turn ahead of another one.
  const userAt = next.userAt ?? 0;
  const workingOrderAt = sameWork
    ? Math.max(previous.workingOrderAt ?? previous.startedAt ?? now, userAt > previous.eventAt ? userAt : 0)
    : working
      ? Math.max(startedAt ?? 0, userAt)
      : undefined;
  const loadedAt = Math.max(next.eventAt, next.userAt ?? 0);
  if (
    !happened &&
    !previous.eventAtIsFallback &&
    !next.eventAtIsFallback &&
    loadedAt > previous.eventAt &&
    (open || loadedAt <= (previous.loadedAt ?? 0))
  ) {
    return {
      ...next,
      title: next.title ?? previous.title,
      eventAt: previous.eventAt,
      userAt: next.userAt && Math.min(next.userAt, previous.eventAt),
      startedAt,
      workingOrderAt,
      loadedAt: Math.max(loadedAt, previous.loadedAt ?? 0),
    };
  }
  const receivedThreadTime = previous.eventAtIsFallback && !next.eventAtIsFallback;
  const holdingThreadTime = !previous.eventAtIsFallback && next.eventAtIsFallback;
  return {
    ...next,
    title: next.title ?? previous.title,
    eventAt: receivedThreadTime
      ? next.eventAt
      : Math.max(holdingThreadTime ? 0 : next.eventAt, previous.eventAt, happened ? now : 0),
    workingOrderAt,
    awaitingMessageTime: next.eventAtIsFallback && (previous.unread || previous.awaitingMessageTime),
    eventAtIsFallback: holdingThreadTime || happened ? false : next.eventAtIsFallback,
    startedAt,
  };
}

export function activeThreadSnooze(
  activity: SidebarThreadActivity,
  snoozed: SidebarThreadPreference["snoozed"],
  now: number,
  serverDecides?: boolean,
): boolean {
  if (!snoozed) return false;
  const active = isIndefiniteSnooze(snoozed.until) || snoozed.until > now;
  // The host ends a snooze on new work; its start is from the host clock.
  if (serverDecides) return active;
  return (
    active && (activity.userAt ?? 0) <= snoozed.at && (!needsUser(activity.phase) || activity.eventAt <= snoozed.at)
  );
}

export function activeThreadSettle(activity: SidebarThreadActivity, settledAt: number | undefined): boolean {
  return (
    settledAt !== undefined && Math.max(activity.eventAt, activity.userAt ?? 0, activity.startedAt ?? 0) <= settledAt
  );
}

/**
 * The shelf of a chat: its pin, its snooze, then its `chatState`. On a host that decides
 * (`serverDecides`), Done stays Done until the host settles it. On another host, Done ends by time.
 *
 * The shelves differ from `chatState`: a settle of the user also hides a chat that waits or works, and a
 * chat that failed or hit a limit stays in Needs you after the user read it. There is no shelf for a
 * quiet chat: it shows in Done or, when it never had a turn, in Settled.
 */
export function sidebarThreadShelf(
  activity: SidebarThreadActivity,
  preference: SidebarThreadPreference,
  now: number,
): SidebarShelf {
  const { serverDecides, reopenedAt } = preference;
  if (preference.pinned) return "pinned";
  if (activeThreadSnooze(activity, preference.snoozed, now, serverDecides)) return "snoozed";
  const settled = serverDecides
    ? chatSettledBy(preference)
    : activeThreadSettle(activity, preference.settledAt)
      ? "user"
      : undefined;
  if (settled === "user") return "settled";
  const state = chatState({ phase: activity.phase, unread: activity.unread, endedSeen: false, settled });
  if (state === "needsYou") return "needs";
  if (state === "working" || state === "settled") return state;
  if (state === "doneUnread") return "done";
  const recent = serverDecides || Math.max(activity.eventAt, reopenedAt ?? 0) > now - RECENT;
  return recent && (activity.phase === "done" || reopenedAt !== undefined) ? "done" : "settled";
}

/**
 * The patch that clears a settle or a snooze the activity has left behind, or undefined when both
 * still hold. A row whose server reconnects keeps both: its activity is the one this client held.
 */
export function sidebarStaleThreadPatch(input: {
  activity: SidebarThreadActivity;
  settledAt?: number | undefined;
  snoozed?: SidebarThreadPreference["snoozed"];
  now: number;
  /** A host that decides wakes its chats itself. */
  serverDecides?: boolean | undefined;
}): SidebarThreadPreference | undefined {
  if (input.activity.reconnecting || input.serverDecides) return undefined;
  if (input.settledAt !== undefined && !activeThreadSettle(input.activity, input.settledAt)) {
    return { settledAt: undefined };
  }
  if (input.snoozed !== undefined && !activeThreadSnooze(input.activity, input.snoozed, input.now)) {
    return { snoozed: undefined };
  }
  return undefined;
}

/**
 * What "Settle" writes. The time is never before the activity of the row: a host whose clock runs
 * ahead of this one would otherwise undo the settle at once.
 */
export function sidebarThreadSettlePatch(activity: SidebarThreadActivity, now: number): SidebarThreadPreference {
  return { settledAt: latestThreadTime(activity, now), reopenedAt: undefined, snoozed: undefined };
}

/** What "Unsettle" writes: the session is back in Done while the reopen is recent. */
export function sidebarThreadUnsettlePatch(now: number): SidebarThreadPreference {
  return { settledAt: undefined, reopenedAt: now };
}

/** What undoing a bulk settle writes: each row's previous settle, reopen and snooze state, without touching its pin. */
export function sidebarThreadUndoSettlePatch(previous: SidebarThreadPreference): SidebarThreadPreference {
  return {
    settledAt: previous.settledAt,
    reopenedAt: previous.reopenedAt,
    snoozed: previous.snoozed,
  };
}

/** What "Snooze" writes. Clears any settle and anchors `at` at the latest known activity so it holds immediately. */
export function sidebarThreadSnoozePatch(
  activity: SidebarThreadActivity,
  until: number,
  now: number,
): SidebarThreadPreference {
  return { snoozed: { at: latestThreadTime(activity, now), until }, settledAt: undefined };
}

/** What "Bring back" / "Unsnooze" writes. */
export function sidebarThreadUnsnoozePatch(): SidebarThreadPreference {
  return { snoozed: undefined };
}
