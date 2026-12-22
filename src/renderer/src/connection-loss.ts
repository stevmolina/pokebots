import { isHostDisconnect } from "@pokebots/team-client/planned-restart-window";

/**
 * Whether a request failed because the link to its server stopped, by its support reference. The host
 * did not answer it, so it can have done the work. A refusal of the host is not a connection loss.
 */
export function isConnectionLoss(reference: string | null | undefined): boolean {
  if (!reference) return false;
  return (
    isHostDisconnect(reference) || reference === "http/504/remote_timeout" || reference.includes("/connect_timeout_")
  );
}
