import { errorReference } from "@pokebots/user-errors";

/**
 * The references of a read that failed because the joined server is away: its connection closed
 * (also for a planned restart, `host-shutdown`), Signal cannot reach it, or the app could not connect.
 * The app connects again by itself, so such a read is "not loaded yet", not an error to show.
 */
const SERVER_AWAY_REFERENCES = new Set([
  "http/503/remote_disconnected",
  "signal/host_unavailable",
  "transport/connect_failed",
]);

/**
 * Whether a failed background read only means that the server is away. An error that the server
 * sent while it was connected has another reference and still shows.
 */
export function isServerAwayError(error: unknown): boolean {
  const reference = errorReference(error);
  if (!reference) return false;
  return SERVER_AWAY_REFERENCES.has(reference) || reference.startsWith("network/");
}
