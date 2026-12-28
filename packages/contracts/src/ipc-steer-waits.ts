// The steered messages that a provider did not read yet. Claude reads a steer only between two steps, so
// a long command holds it. The host reads the waits from its running turns, and they are not part of the
// stored message: a wait ends with the turn, also when the app stops. `agent-steer-waits-v1` carries them
// to a joined client.
import { isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { isDynamicRecord } from "./runtime-values";

export interface AgentSteerWait {
  agentId: string;
  /** The side thread, or null for the agent's own chat. */
  taskId: string | null;
  /** The steered message, whose row in the chat has the same id. */
  deliveryId: string;
  /** The running turn that did not read the message yet. */
  turnId: string;
  /** Since when the message waits, as an ISO time. */
  since: string;
}

export interface AgentSteerWaits {
  waits: AgentSteerWait[];
  /** The clock of the host at the read, so a client with another clock shows the status at the right time. */
  now: string;
}

/** Ends the running step of a turn so that the agent reads this waiting message now. */
export interface SendSteerNowInput {
  agentId: string;
  deliveryId: string;
  expectedTurnId: string;
}

/** How long a steered message waits before the chat says so. Most messages are read before this. */
export const STEER_WAIT_SHOWN_AFTER_MS = 2_000;

export function isAgentSteerWait(value: unknown): value is AgentSteerWait {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.agentId) &&
    (value.taskId === null || isIdentifier(value.taskId)) &&
    isIdentifier(value.deliveryId) &&
    isIdentifier(value.turnId) &&
    isBoundedString(value.since, 160)
  );
}

export function isAgentSteerWaits(value: unknown): value is AgentSteerWaits {
  return (
    isDynamicRecord(value) &&
    Array.isArray(value.waits) &&
    value.waits.every(isAgentSteerWait) &&
    isBoundedString(value.now, 160)
  );
}

/** The waits of one chat: the agent's own chat when `taskId` is null. */
export function chatSteerWaits(
  waits: readonly AgentSteerWait[] | undefined,
  agentId: string,
  taskId: string | null = null,
): AgentSteerWait[] {
  return waits?.filter((wait) => wait.agentId === agentId && wait.taskId === taskId) ?? [];
}

/** The waits with `since` on the clock of this device. */
export function localSteerWaits(read: AgentSteerWaits, now = Date.now()): AgentSteerWait[] {
  const skew = now - Date.parse(read.now);
  if (!Number.isFinite(skew)) return read.waits;
  return read.waits.map((wait) => {
    const since = Date.parse(wait.since) + skew;
    return Number.isFinite(since) ? { ...wait, since: new Date(since).toISOString() } : wait;
  });
}
