import type { AppFormat, AppTranslate } from "@pokebots/i18n";
import { sidebarElapsedTime } from "@pokebots/ui/features/sidebar/sidebar-filtering";
import type { SessionChat } from "./session-chats";

const DAY_MS = 86_400_000;

/**
 * The short time of a chat row: "now", "2m" or "3h" for the last day, and the date for an older chat.
 * A new chat shows nothing.
 */
export function sessionRowTime(chat: SessionChat, now: number, t: AppTranslate, format: AppFormat): string {
  if (chat.session.kind === "draft" || chat.changedAt <= 0) return "";
  if (now - chat.changedAt < DAY_MS) return sidebarElapsedTime(chat.session.updatedAt, now, t, format);
  return format.date(new Date(chat.changedAt), { month: "short", day: "numeric" });
}
