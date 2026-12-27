// The messages that wait for their turn, for the agent's own chat and its side threads. The host
// reads them from its queue and its drain, so each client shows the same state and reason, also for a
// chat that it never opened. `agent-queue-waits-v1` carries them to a joined client.
import { isBoundedString, isIdentifier } from "./ipc-bounded-values";
import type { QueueSnapshot } from "./ipc-queue";
import { isBoolean, isDynamicRecord, isOneOf } from "./runtime-values";

export const AGENT_QUEUE_WAIT_STATES = ["queued", "starting"] as const;
export type AgentQueueWaitState = (typeof AGENT_QUEUE_WAIT_STATES)[number];

/** Why a queued message waits. */
export const AGENT_QUEUE_WAIT_REASONS = [
  "server-full",
  "low-memory",
  "agent-busy",
  "usage-limit",
  "sign-in",
  "provider-starting",
  "other",
] as const;
export type AgentQueueWaitReason = (typeof AGENT_QUEUE_WAIT_REASONS)[number];

export interface AgentQueueWait {
  agentId: string;
  /** The side thread, or null for the agent's own chat. */
  taskId: string | null;
  deliveryId: string;
  state: AgentQueueWaitState;
  /** Null while the message starts, and when the host does not know why it waits. */
  reason: AgentQueueWaitReason | null;
  /** When the host accepted the message, as an ISO time. */
  since: string;
}

export interface AgentQueueWaits {
  waits: AgentQueueWait[];
  /** The clock of the host at the read, so a client with another clock shows the right time. */
  now: string;
  /** The host sends `queue-waits-changed`. Without it, a client reads again when a queue changes. */
  live: boolean;
}

export function isAgentQueueWait(value: unknown): value is AgentQueueWait {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.agentId) &&
    (value.taskId === null || isIdentifier(value.taskId)) &&
    isIdentifier(value.deliveryId) &&
    isOneOf(AGENT_QUEUE_WAIT_STATES, value.state) &&
    (value.reason === null || isOneOf(AGENT_QUEUE_WAIT_REASONS, value.reason)) &&
    isBoundedString(value.since, 160)
  );
}

export function isAgentQueueWaits(value: unknown): value is AgentQueueWaits {
  return (
    isDynamicRecord(value) &&
    Array.isArray(value.waits) &&
    value.waits.every(isAgentQueueWait) &&
    isBoundedString(value.now, 160) &&
    isBoolean(value.live)
  );
}

/** The wait of one chat: the agent's own chat when `taskId` is null. */
export function chatQueueWait(
  waits: readonly AgentQueueWait[] | undefined,
  agentId: string,
  taskId: string | null = null,
): AgentQueueWait | undefined {
  return waits?.find((wait) => wait.agentId === agentId && wait.taskId === taskId);
}

/** The agents whose own chat has a message that waits for its turn or starts. */
export function agentsWaitingForTurn(waits: readonly AgentQueueWait[] | undefined): Set<string> {
  return new Set(waits?.flatMap((wait) => (wait.taskId === null ? [wait.agentId] : [])));
}

/** The waits with `since` on the clock of this device. */
export function localQueueWaits(read: Pick<AgentQueueWaits, "waits" | "now">, now = Date.now()): AgentQueueWait[] {
  const skew = now - Date.parse(read.now);
  if (!Number.isFinite(skew)) return read.waits;
  return read.waits.map((wait) => {
    const since = Date.parse(wait.since) + skew;
    return Number.isFinite(since) ? { ...wait, since: new Date(since).toISOString() } : wait;
  });
}

/**
 * The waits that the released queue data shows, for a host without `agent-queue-waits-v1`. It gives
 * no reason. Queue snapshots hold the agent's own chat only; a side thread has its own state.
 */
export function queueWaitsFromQueues(queues: readonly QueueSnapshot[]): AgentQueueWait[] {
  return queues.flatMap(({ agentId, deliveries }) => {
    if (deliveries.some((delivery) => delivery.status === "running")) return [];
    const starting = deliveries.filter((delivery) => delivery.status === "starting");
    const pool = starting.length ? starting : deliveries.filter((delivery) => delivery.status === "queued");
    const first = pool.find((delivery) => delivery.sender.kind === "user") ?? pool[0];
    if (!first) return [];
    const state: AgentQueueWaitState = starting.length ? "starting" : "queued";
    return [{ agentId, taskId: null, deliveryId: first.id, state, reason: null, since: first.createdAt }];
  });
}
