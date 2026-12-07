/**
 * Whether the Pokebots account integrations of a host work now: Second Brain, Rooms and Agent
 * Computer. The host signs in to them with the Pokebots account, so a person does not sign in to each
 * one. The status gives a screen what to show: "Connected", "Sign in to Pokebots" or "Reconnect".
 *
 * - `connected`: the host can get an account token, and the last call did not fail.
 * - `signedOut`: nobody is signed in to a Pokebots account here. On a server, the owner has not
 *   connected since the server started.
 * - `error`: the last call failed. `reason` says why, `failedAt` says when.
 * - `unavailable`: this host's account service has no integrations.
 */

import { isBoundedString } from "./ipc-bounded-values";
import { isDynamicRecord } from "./runtime-values";

export const INTEGRATION_STATUS_STATES = ["connected", "signedOut", "error", "unavailable"] as const;
export type IntegrationStatusState = (typeof INTEGRATION_STATUS_STATES)[number];

/**
 * Why the last call failed. An open field: a newer host can send a reason that this build does not
 * know, which a screen shows as a general failure.
 * - `token`: the account service gave no token.
 * - `rejected`: the server refused the account token.
 * - `unreachable`: the server did not answer.
 * - `server`: the server answered with an error.
 */
export type IntegrationFailureReason = "token" | "rejected" | "unreachable" | "server" | (string & {});

export interface IntegrationStatusEntry {
  /** `brain`, `rooms` or `computer`. An open field, for the same reason as `reason`. */
  integration: string;
  state: IntegrationStatusState;
  reason?: IntegrationFailureReason;
  /** Milliseconds since the epoch of the last failure. */
  failedAt?: number;
}

export interface IntegrationStatus {
  integrations: IntegrationStatusEntry[];
}

const MAX_INTEGRATIONS = 16;

function isState(value: unknown): value is IntegrationStatusState {
  return INTEGRATION_STATUS_STATES.some((state) => state === value);
}

export function decodeIntegrationStatus(value: unknown): IntegrationStatus {
  if (
    !isDynamicRecord(value) ||
    !Array.isArray(value.integrations) ||
    value.integrations.length > MAX_INTEGRATIONS
  )
    throw new Error("Invalid integration status.");
  return {
    integrations: value.integrations.map((entry) => {
      if (
        !isDynamicRecord(entry) ||
        !isBoundedString(entry.integration, 32) ||
        !isState(entry.state) ||
        (entry.reason !== undefined && !isBoundedString(entry.reason, 32)) ||
        (entry.failedAt !== undefined &&
          (typeof entry.failedAt !== "number" || !Number.isSafeInteger(entry.failedAt) || entry.failedAt < 0))
      )
        throw new Error("Invalid integration status entry.");
      return {
        integration: entry.integration,
        state: entry.state,
        ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
        ...(entry.failedAt !== undefined ? { failedAt: entry.failedAt } : {}),
      };
    }),
  };
}
