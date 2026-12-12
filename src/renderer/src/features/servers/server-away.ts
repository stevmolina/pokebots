import { isHostDisconnect } from "@pokebots/team-client/planned-restart-window";
import { errorReference } from "@pokebots/user-errors";

/**
 * Whether a failed background read only means that the server is away. An error that the server
 * sent while it was connected has another reference and still shows.
 */
export function isServerAwayError(error: unknown): boolean {
  return isHostDisconnect(errorReference(error));
}
