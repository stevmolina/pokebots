import type { AppFormat, MobileTranslate } from "@pokebots/i18n/mobile";

/** A short span of time, as the desktop list writes it: now, minutes, hours, or days. */
export function elapsedText(ms: number, t: MobileTranslate, format: AppFormat): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return t("mobile.agent.list.elapsed.now");
  if (minutes < 60) return t("mobile.agent.list.elapsed.minutes", { value: format.number(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("mobile.agent.list.elapsed.hours", { value: format.number(hours) });
  return t("mobile.agent.list.elapsed.days", { value: format.number(Math.floor(hours / 24)) });
}
