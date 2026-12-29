/**
 * `POKEBOTS_TEAM_UDP_PORT_RANGE` for the hidden team WebRTC host window.
 * The text is a decimal range such as `20000-20031`: 16 to 128 ports, each from 1024 to 65535.
 * Anything else is rejected. Callers do not log the text.
 */

export const TEAM_UDP_PORT_RANGE_ENV = "POKEBOTS_TEAM_UDP_PORT_RANGE";

const LOWEST_PORT = 1024;
const HIGHEST_PORT = 65535;
const SHORTEST_SPAN = 16;
const LONGEST_SPAN = 128;
const RANGE_TEXT = /^([1-9][0-9]{0,4})-([1-9][0-9]{0,4})$/u;

export interface TeamUdpPortRange {
  readonly min: number;
  readonly max: number;
}

/** A usable inclusive range, or null when the setting is absent or not usable. */
export function readTeamUdpPortRange(value: string | undefined): TeamUdpPortRange | null {
  if (value === undefined || value.length === 0) return null;
  const match = RANGE_TEXT.exec(value);
  if (!match?.[1] || !match[2]) return null;
  const min = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isInteger(min) || !Number.isInteger(max)) return null;
  if (min < LOWEST_PORT || max > HIGHEST_PORT || max < min) return null;
  const count = max - min + 1;
  if (count < SHORTEST_SPAN || count > LONGEST_SPAN) return null;
  return { min, max };
}
