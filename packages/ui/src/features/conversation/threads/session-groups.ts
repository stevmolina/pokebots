import type { AppFormat, AppTranslate } from "@pokebots/i18n";
import { sidebarElapsedTime } from "@pokebots/ui/features/sidebar/sidebar-filtering";
import type { ThreadItem } from "./thread-types";

export type SessionGroupId = "today" | "yesterday" | "earlier";

interface SessionGroup {
  id: SessionGroupId;
  items: ThreadItem[];
}

const DAY_MS = 86_400_000;

/** The time a session last changed, in ms. A value that does not parse counts as never. */
function changedAt(item: ThreadItem): number {
  const time = Date.parse(item.updatedAt);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** The day group of one time. Days start at local midnight. A time in the future counts as today. */
function groupOf(time: number, now: number): SessionGroupId {
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (time >= startOfToday) return "today";
  const startOfYesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime();
  return time >= startOfYesterday ? "yesterday" : "earlier";
}

/**
 * Puts sessions under Today, Yesterday and Earlier, newest first, and leaves out a group with no
 * session. A new session that has no message yet (`draft`) comes first, in Today.
 */
export function groupSessionsByDay(items: readonly ThreadItem[], now: number): SessionGroup[] {
  const ordered = items.toSorted(
    (left, right) =>
      Number(right.kind === "draft") - Number(left.kind === "draft") ||
      changedAt(right) - changedAt(left) ||
      left.id.localeCompare(right.id),
  );
  const groups: SessionGroup[] = [
    { id: "today", items: [] },
    { id: "yesterday", items: [] },
    { id: "earlier", items: [] },
  ];
  for (const item of ordered) {
    const id = item.kind === "draft" ? "today" : groupOf(changedAt(item), now);
    groups.find((group) => group.id === id)?.items.push(item);
  }
  return groups.filter((group) => group.items.length > 0);
}

/**
 * The short time of a session row: "now", "2m" or "3h" for the last day, then the weekday ("Mon") for
 * the rest of the week, then the date ("Dec 12"). A new session that has no message yet shows nothing.
 */
export function sessionRowTime(item: ThreadItem, now: number, t: AppTranslate, format: AppFormat): string {
  const time = changedAt(item);
  if (item.kind === "draft" || !Number.isFinite(time)) return "";
  if (now - time < DAY_MS) return sidebarElapsedTime(item.updatedAt, now, t, format);
  const date = new Date(time);
  if (now - time < 7 * DAY_MS) return format.date(date, { weekday: "short" });
  return format.date(date, { month: "short", day: "numeric" });
}
