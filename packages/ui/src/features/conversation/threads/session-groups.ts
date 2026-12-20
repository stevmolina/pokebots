import type { AppFormat, AppTranslate } from "@pokebots/i18n";
import { sidebarElapsedTime } from "@pokebots/ui/features/sidebar/sidebar-filtering";
import type { SessionChat } from "./session-chats";

/** The chats of one day. */
export interface SessionDayGroup {
  /** Local midnight of the day, in milliseconds. Null for chats with no time, which come last. */
  day: number | null;
  chats: SessionChat[];
}

const DAY_MS = 86_400_000;

/** Local midnight, `days` days before the day of `time`. The date does the sum, so a clock change keeps the day. */
function midnight(time: number, days = 0): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days).getTime();
}

/**
 * Puts chats that are in order under their days. Days start at local midnight. A new chat that has no
 * message yet, and a time in the future, count as today.
 */
export function groupSessionsByDay(chats: readonly SessionChat[], now: number): SessionDayGroup[] {
  const today = midnight(now);
  const groups = new Map<number | null, SessionChat[]>();
  for (const chat of chats) {
    const day =
      chat.session.kind === "draft" ? today : chat.changedAt > 0 ? Math.min(midnight(chat.changedAt), today) : null;
    const group = groups.get(day);
    if (group) group.push(chat);
    else groups.set(day, [chat]);
  }
  return [...groups].map(([day, items]) => ({ day, chats: items }));
}

/** The heading of a day: "Today", "Yesterday", or the date, with the year when it is another year. "Earlier" has no date. */
export function sessionDayLabel(day: number | null, now: number, t: AppTranslate, format: AppFormat): string {
  if (day === null) return t("conversation.sessions.group.earlier");
  if (day === midnight(now)) return t("conversation.sessions.group.today");
  if (day === midnight(now, 1)) return t("conversation.sessions.group.yesterday");
  const date = new Date(day);
  if (date.getFullYear() === new Date(now).getFullYear())
    return format.date(date, { weekday: "long", month: "short", day: "numeric" });
  return format.date(date, { month: "short", day: "numeric", year: "numeric" });
}

/**
 * The short time of a chat row: "now", "2m" or "3h" for the last day. An older chat shows its time of day
 * under the heading of its day, and its date where no heading names the day. A new chat shows nothing.
 */
export function sessionRowTime(
  chat: SessionChat,
  now: number,
  underDay: boolean,
  t: AppTranslate,
  format: AppFormat,
): string {
  if (chat.session.kind === "draft" || chat.changedAt <= 0) return "";
  if (now - chat.changedAt < DAY_MS) return sidebarElapsedTime(chat.session.updatedAt, now, t, format);
  const date = new Date(chat.changedAt);
  return underDay
    ? format.date(date, { hour: "numeric", minute: "2-digit" })
    : format.date(date, { month: "short", day: "numeric" });
}
