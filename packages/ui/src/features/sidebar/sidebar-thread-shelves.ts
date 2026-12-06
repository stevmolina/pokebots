export const sidebarShelfOrder = ["pinned", "needs", "working", "done", "snoozed", "settled"] as const;
export type SidebarShelf = (typeof sidebarShelfOrder)[number];
export type SidebarThreadPhase = "waiting" | "failed" | "limited" | "working" | "done" | "idle";

export interface SidebarThreadActivity {
  phase: SidebarThreadPhase;
  title?: string | undefined;
  eventAt: number;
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
  reopenedAt?: number | undefined;
  snoozed?: { at: number; until: number } | undefined;
}

const HOUR = 60 * 60 * 1000;
const RECENT = 72 * HOUR;

export function sidebarEventTime(iso: string | null | undefined): number {
  return (iso && Date.parse(iso)) || 0;
}

function needsUser(phase: SidebarThreadPhase): boolean {
  return phase === "waiting" || phase === "failed" || phase === "limited";
}

export function activeThreadSnooze(
  activity: SidebarThreadActivity,
  snoozed: SidebarThreadPreference["snoozed"],
  now: number,
): boolean {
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

export function sidebarThreadShelf(
  activity: SidebarThreadActivity,
  preference: SidebarThreadPreference,
  now: number,
): SidebarShelf {
  if (preference.pinned) return "pinned";
  if (activeThreadSnooze(activity, preference.snoozed, now)) return "snoozed";
  if (activeThreadSettle(activity, preference.settledAt)) return "settled";
  if (needsUser(activity.phase)) return "needs";
  if (activity.phase === "working") return "working";
  const recent = Math.max(activity.eventAt, preference.reopenedAt ?? 0) > now - RECENT;
  if (activity.unread || (activity.phase === "done" && recent) || (preference.reopenedAt && recent)) return "done";
  return "settled";
}

export function sidebarShelfSortTime(
  shelf: SidebarShelf,
  activity: SidebarThreadActivity,
  preference: SidebarThreadPreference,
): number {
  if (shelf === "working") return activity.startedAt ?? activity.eventAt;
  if (shelf === "snoozed") return -(preference.snoozed?.until ?? 0);
  if (shelf === "settled") return Math.max(activity.eventAt, preference.settledAt ?? 0);
  return Math.max(activity.eventAt, preference.reopenedAt ?? 0);
}

export function threadSnoozeUntil(preset: "hour" | "threeHours" | "tomorrow" | "monday", now: number): number {
  if (preset === "hour") return now + HOUR;
  if (preset === "threeHours") return now + 3 * HOUR;
  const wake = new Date(now);
  const days = preset === "tomorrow" ? 1 : (8 - wake.getDay()) % 7 || 7;
  wake.setDate(wake.getDate() + days);
  return wake.setHours(9, 0, 0, 0);
}
