import type { HostGitHubConnectorStatus, IntegrationStatus, MessagingConnection } from "@pokebots/contracts/ipc";
import type { MachineToolState } from "@pokebots/ui/features/settings/machine-setup";

/**
 * One messaging platform of a machine from its connections. A connection that is on its way up is
 * neither connected nor broken, so the read fails and the list says that it is not complete.
 */
export function messagingToolState(connections: readonly MessagingConnection[]): MachineToolState {
  // The bot left a Telegram chat that is `removed`, and Reconnect does not bring it back.
  const enabled = connections.filter((entry) => entry.enabled && entry.state !== "removed");
  if (enabled.some((entry) => BROKEN_STATES.has(entry.state))) return "reconnect";
  if (enabled.some((entry) => entry.state === "connected" || entry.state === "rate_limited")) return "connected";
  if (enabled.some((entry) => entry.state !== "paused")) throw new Error("The connection is not ready yet.");
  return "off";
}

const BROKEN_STATES: ReadonlySet<MessagingConnection["state"]> = new Set([
  "invalid_token",
  "missing_scope",
  "not_linked",
  "secret_storage_unavailable",
  "error",
]);

/** A sign-in that GitHub ended needs a new one. A device code that the user has not entered is not a connection. */
export function githubToolState(state: HostGitHubConnectorStatus["state"]): MachineToolState {
  if (state === "connected") return "connected";
  return state === "expired" ? "reconnect" : "off";
}

/** Cloud computers from the last tool calls of the machine. A failed last call says nothing sure. */
export function computerToolState(status: IntegrationStatus): MachineToolState {
  const computer = status.integrations.find((entry) => entry.integration === "computer");
  if (computer?.state === "error") throw new Error("The last cloud computer call failed.");
  return computer?.state === "connected" ? "connected" : "off";
}
