import { isIndefiniteSnooze, type ThreadSnoozePreset } from "@pokebots/contracts/ipc";
import type { useText } from "../../text";

/** i18n keys for each snooze preset label, shared by sidebar menus and the conversation header. */
export const SNOOZE_PRESET_LABELS = {
  hour: "sidebar.snooze.hour",
  evening: "sidebar.snooze.evening",
  tomorrow: "sidebar.snooze.tomorrow",
  week: "sidebar.snooze.week",
  indefinite: "sidebar.snooze.indefinite",
} as const satisfies Record<ThreadSnoozePreset, string>;

/** Short remaining time for a snoozed chat (`59m`, `6h`, `2d`), or `∞` when snoozed indefinitely. */
export function snoozeRemainingLabel(until: number, now: number, text: ReturnType<typeof useText>): string {
  if (isIndefiniteSnooze(until)) return "∞";
  const { t, format } = text;
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  if (minutes < 60) return t("sidebar.lanes.minutes", { value: format.number(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("sidebar.lanes.hours", { value: format.number(hours) });
  return t("sidebar.dock.days", { value: format.number(Math.floor(hours / 24)) });
}

/** Accessible / tooltip description for a snoozed chat's remaining time. */
export function snoozeRemainingTitle(until: number, now: number, text: ReturnType<typeof useText>): string {
  if (isIndefiniteSnooze(until)) return text.t("sidebar.snooze.indefiniteStatus");
  return text.t("sidebar.snooze.forTime", { time: snoozeRemainingLabel(until, now, text) });
}
