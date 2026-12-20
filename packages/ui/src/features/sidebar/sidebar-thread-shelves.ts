export const sidebarShelfOrder = ["pinned", "needs", "working", "done", "snoozed", "settled"] as const;
export type SidebarShelf = (typeof sidebarShelfOrder)[number];
export type SidebarThreadPhase = "waiting" | "failed" | "limited" | "working" | "done" | "idle";

export interface SidebarThreadActivity {
  phase: SidebarThreadPhase;
  title?: string | undefined;
  eventAt: number;
  /** The thread has not reported its own activity time yet. */
  eventAtIsFallback?: boolean | undefined;
  unread: boolean;
  userAt?: number | undefined;
  startedAt?: number | undefined;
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

/**
 * The activity a row shows. A change of phase or work counts as an event now. A time from the thread
 * can replace an estimate from its agent profile. After that the time never goes back.
 *
 * A turn that starts again starts now, also when the host names no work. Keeping the start of an
 * earlier turn would order the row by a turn that ended.
 */
export function sidebarThreadActivity(
  next: SidebarThreadActivity,
  previous: SidebarThreadActivity | undefined,
  now: number,
): SidebarThreadActivity {
  if (!previous) {
    return { ...next, startedAt: next.startedAt ?? (next.phase === "working" ? next.eventAt || now : undefined) };
  }
  const phaseChanged = previous.phase !== next.phase;
  const hasNewWork = previous.workId !== next.workId;
  const sameWork = previous.phase === "working" && next.phase === "working" && !hasNewWork;
  const receivedThreadTime = previous.eventAtIsFallback && !next.eventAtIsFallback;
  const holdingThreadTime = !previous.eventAtIsFallback && next.eventAtIsFallback;
  return {
    ...next,
    title: next.title ?? previous.title,
    eventAt: receivedThreadTime
      ? next.eventAt
      : Math.max(holdingThreadTime ? 0 : next.eventAt, previous.eventAt, phaseChanged || hasNewWork ? now : 0),
    eventAtIsFallback: holdingThreadTime ? false : next.eventAtIsFallback,
    startedAt: next.startedAt ?? (next.phase !== "working" ? undefined : sameWork ? (previous.startedAt ?? now) : now),
  };
}

/**
 * The preference a row uses: the stored one, with the pin and the snooze that the older parts of the
 * sidebar keep for the main chat of an agent.
 */
export function sidebarThreadPreference(input: {
  stored: SidebarThreadPreference;
  activity: SidebarThreadActivity;
  /** The agent of this main chat is in the pinned strip. */
  legacyPinned?: boolean | undefined;
  legacySnooze?: { at: number; until: number } | undefined;
}): SidebarThreadPreference {
  return {
    ...input.stored,
    pinned: input.stored.pinned ?? input.legacyPinned,
    snoozed: input.stored.snoozed ?? input.legacySnooze,
  };
}

/**
 * The start of a snooze that the older parts of the sidebar keep as a marker with an end time only.
 * It is the moment this client first saw that marker, so a user message sent later wakes the snooze.
 * A marker that names another end time is a new snooze.
 */
export function sidebarLegacySnooze(
  held: { at: number; until: number } | undefined,
  until: number,
  activity: SidebarThreadActivity,
): { at: number; until: number } {
  if (held && held.until === until) return held;
  return { at: Math.max(activity.eventAt, activity.userAt ?? 0), until };
}

export function activeThreadSnooze(
  activity: SidebarThreadActivity,
  snoozed: SidebarThreadPreference["snoozed"],
  now: number,
  serverDecides?: boolean,
): boolean {
  // The host ends a snooze on new work; its start is from the host clock.
  if (serverDecides) return snoozed !== undefined && snoozed.until > now;
  return (
    snoozed !== undefined &&
    snoozed.until > now &&
    (activity.userAt ?? 0) <= snoozed.at &&
    (!needsUser(activity.phase) || activity.eventAt <= snoozed.at)
  );
}

export function activeThreadSettle(activity: SidebarThreadActivity, settledAt: number | undefined): boolean {
  return (
    settledAt !== undefined && Math.max(activity.eventAt, activity.userAt ?? 0, activity.startedAt ?? 0) <= settledAt
  );
}

/**
 * Whether a chat that the host settled shows as settled. A chat that the host settled by itself
 * never had unread output or work, so either one shows the chat at once, before the host wakes it too.
 * A chat that the user settled waits for the host, which wakes it on new work.
 */
function serverSettled(activity: SidebarThreadActivity, preference: SidebarThreadPreference): boolean {
  if (preference.settledAt === undefined) return false;
  if (preference.settledBy === "user") return true;
  return !activity.unread && !needsUser(activity.phase) && activity.phase !== "working";
}

/**
 * The shelf of a chat whose host decides. Done stays Done until the host settles it: after the idle
 * time from the completion and the read, at a merge, or by the user. The snooze ends at its time.
 */
function serverThreadShelf(
  activity: SidebarThreadActivity,
  preference: SidebarThreadPreference,
  now: number,
): SidebarShelf {
  if (preference.pinned) return "pinned";
  if (preference.snoozed !== undefined && preference.snoozed.until > now) return "snoozed";
  if (serverSettled(activity, preference)) return "settled";
  if (needsUser(activity.phase)) return "needs";
  if (activity.phase === "working") return "working";
  if (activity.phase === "done" || activity.unread || preference.reopenedAt !== undefined) return "done";
  return "settled";
}

export function sidebarThreadShelf(
  activity: SidebarThreadActivity,
  preference: SidebarThreadPreference,
  now: number,
): SidebarShelf {
  if (preference.serverDecides) return serverThreadShelf(activity, preference, now);
  if (preference.pinned) return "pinned";
  if (activeThreadSnooze(activity, preference.snoozed, now)) return "snoozed";
  if (activeThreadSettle(activity, preference.settledAt)) return "settled";
  if (needsUser(activity.phase)) return "needs";
  if (activity.phase === "working") return "working";
  const recent = Math.max(activity.eventAt, preference.reopenedAt ?? 0) > now - RECENT;
  if (activity.unread || (activity.phase === "done" && recent) || (preference.reopenedAt && recent)) return "done";
  return "settled";
}

/**
 * The time a shelf orders by, the most recent first. Working orders by the latest activity: a long
 * turn that still writes is worked on more recently than a turn that just began, and the host
 * reports the latest activity for every thread, while it names the start of a turn only sometimes.
 */
export function sidebarShelfSortTime(
  shelf: SidebarShelf,
  activity: SidebarThreadActivity,
  preference: SidebarThreadPreference,
): number {
  if (shelf === "working") return Math.max(activity.eventAt, activity.startedAt ?? 0);
  if (shelf === "snoozed") return -(preference.snoozed?.until ?? 0);
  if (shelf === "settled") return Math.max(activity.eventAt, preference.settledAt ?? 0);
  return Math.max(activity.eventAt, preference.reopenedAt ?? 0);
}

/** What one row needs to be placed in a shelf and ordered in it. */
export interface SidebarShelfRow {
  key: string;
  activity: SidebarThreadActivity;
  preference: SidebarThreadPreference;
  /** The frozen clock of a row whose server reconnects. */
  reconnectAt?: number | undefined;
}

/**
 * The rows of every shelf, each with the most recent first. Rows with the same time keep the order
 * of their keys, so a shelf does not reorder when nothing about its rows changed.
 */
export function sidebarThreadShelfGroups<T extends SidebarShelfRow>(
  rows: readonly T[],
  now: number,
): { shelf: SidebarShelf; rows: T[] }[] {
  const byShelf = new Map<SidebarShelf, T[]>(sidebarShelfOrder.map((shelf) => [shelf, []]));
  for (const row of rows) {
    byShelf.get(sidebarThreadShelf(row.activity, row.preference, row.reconnectAt ?? now))?.push(row);
  }
  for (const [shelf, group] of byShelf) {
    group.sort(
      (a, b) =>
        sidebarShelfSortTime(shelf, b.activity, b.preference) - sidebarShelfSortTime(shelf, a.activity, a.preference) ||
        a.key.localeCompare(b.key),
    );
  }
  return [...byShelf].map(([shelf, group]) => ({ shelf, rows: group }));
}

export interface SidebarShelfBotGroup<T> {
  key: string;
  rows: T[];
}

/**
 * Groups a shelf's already-sorted rows by bot, keeping the order of the first row seen for each bot
 * and preserving the sorted order of sessions within each bot.
 */
export function sidebarShelfBotGroups<T extends { serverId?: string | undefined; agentId: string }>(
  rows: readonly T[],
): SidebarShelfBotGroup<T>[] {
  const groups: SidebarShelfBotGroup<T>[] = [];
  const byBot = new Map<string, SidebarShelfBotGroup<T>>();
  for (const row of rows) {
    const key = JSON.stringify([row.serverId ?? null, row.agentId]);
    let group = byBot.get(key);
    if (!group) {
      group = { key, rows: [] };
      byBot.set(key, group);
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}

/**
 * Which sessions of a grouped bot show under its shelf row: none when collapsed, all when expanded
 * with "Show more", or up to `limit` (keeping the currently open session visible when further down).
 */
export function sidebarShelfGroupSessions<T extends { current?: boolean | undefined }>(input: {
  rows: readonly T[];
  open: boolean;
  showAll: boolean;
  limit: number;
}): { shown: T[]; hidden: number; pill: boolean } {
  if (!input.open) return { shown: [], hidden: 0, pill: false };
  if (input.showAll || input.rows.length <= input.limit) {
    return { shown: [...input.rows], hidden: 0, pill: input.rows.length > input.limit };
  }
  const first = input.rows.slice(0, input.limit);
  const active = input.rows.find((row) => row.current);
  const shown = active && !first.includes(active) ? [...first.slice(0, input.limit - 1), active] : first;
  return { shown, hidden: input.rows.length - shown.length, pill: true };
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

/** What a snooze preset writes. Its start is never before the activity of the row, for the same reason. */
export function sidebarThreadSnoozePatch(
  preset: "hour" | "threeHours" | "tomorrow" | "monday",
  activity: SidebarThreadActivity,
  now: number,
): SidebarThreadPreference {
  const at = latestThreadTime(activity, now);
  return { settledAt: undefined, snoozed: { at, until: threadSnoozeUntil(preset, at) } };
}

/** What "Wake" writes. */
export function sidebarThreadWakePatch(): SidebarThreadPreference {
  return { snoozed: undefined };
}

export function threadSnoozeUntil(preset: "hour" | "threeHours" | "tomorrow" | "monday", now: number): number {
  if (preset === "hour") return now + HOUR;
  if (preset === "threeHours") return now + 3 * HOUR;
  const wake = new Date(now);
  const days = preset === "tomorrow" ? 1 : (8 - wake.getDay()) % 7 || 7;
  wake.setDate(wake.getDate() + days);
  return wake.setHours(9, 0, 0, 0);
}

/** The quiet mark of a session row: a ring, a spinning ring while it works, a diamond when it needs the user. */
export function sidebarSessionMark(activity: {
  phase: SidebarThreadPhase;
  reconnecting?: boolean | undefined;
}): "idle" | "working" | "waiting" | "failed" {
  if (activity.reconnecting) return "idle";
  if (activity.phase === "working") return "working";
  if (activity.phase === "waiting" || activity.phase === "limited") return "waiting";
  if (activity.phase === "failed") return "failed";
  return "idle";
}
