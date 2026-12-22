/** When automatic updates install: from 4:00 in the time zone of this computer, for two hours. */
const DEFAULT_NIGHT_HOUR = 4;
const NIGHT_MS = 2 * 60 * 60_000;

export interface NightWindow {
  /** Whether it is night, and this app did not start tonight: a night brings one update at most. */
  isOpen(): boolean;
  /** The time until the next night starts. */
  msUntilNext(): number;
}

/** `OPENBOT_NIGHT_UPDATE_HOUR` moves the start, for a server whose clock is not that of its users. */
export function nightHourFrom(value: string | undefined): number {
  return value !== undefined && /^(1?\d|2[0-3])$/u.test(value.trim()) ? Number(value) : DEFAULT_NIGHT_HOUR;
}

export function createNightWindow({
  hour = DEFAULT_NIGHT_HOUR,
  now = Date.now,
}: {
  hour?: number;
  now?: () => number;
} = {}): NightWindow {
  const startedAt = now();
  const startOn = (dayOffset: number): number => {
    const date = new Date(now());
    date.setDate(date.getDate() + dayOffset);
    return date.setHours(hour, 0, 0, 0);
  };
  return {
    isOpen: () =>
      // A night that starts at 23:00 goes on after midnight.
      [startOn(-1), startOn(0)].some((start) => now() >= start && now() < start + NIGHT_MS && startedAt < start),
    msUntilNext: () => (startOn(0) > now() ? startOn(0) : startOn(1)) - now(),
  };
}
