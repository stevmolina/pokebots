// Frozen optional agent-queue-waits-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: a member reads, for the agents
// that this peer can see, which of their chats (own chat and side threads) has a message that waits for
// its turn: the agent, the thread, the delivery, `queued` or `starting`, a reason from a fixed list and
// the time the host accepted the message. No message text. `GET /v1/agent-queue-waits` answers
// `{ waits, now }`; `now` is the clock of the host. The host sends `queue-waits-changed`, with no other
// field, to each connection that advertises the capability when a wait appears, changes its state or
// reason, or ends; the client reads again. Widening any of it needs a second capability string.

import type { AgentQueueWait } from "../ipc-queue-waits";
import { AGENT_QUEUE_WAIT_REASONS, AGENT_QUEUE_WAIT_STATES, isAgentQueueWait } from "../ipc-queue-waits";
import { isDynamicRecord, isString } from "../runtime-values";
import {
  adminRoute,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const AGENT_QUEUE_WAITS_CAPABILITY = "agent-queue-waits-v1";

export const AGENT_QUEUE_WAITS_ROUTES = { read: "/v1/agent-queue-waits" } as const;

/** The most waits in one answer. It fits one WebRTC frame. */
export const AGENT_QUEUE_WAITS_LIMIT = 500;

const wait = fields({
  agentId: identifier,
  taskId: nullable(identifier),
  deliveryId: identifier,
  state: oneOf(...AGENT_QUEUE_WAIT_STATES),
  reason: nullable(oneOf(...AGENT_QUEUE_WAIT_REASONS)),
  since: string(160),
});

export const AGENT_QUEUE_WAITS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_QUEUE_WAITS_ROUTES.read,
    adminRoute(empty, fields({ waits: list(wait, AGENT_QUEUE_WAITS_LIMIT), now: string(160) })),
  ],
]);

export function decodeAgentQueueWaitsResponse(value: unknown): { waits: AgentQueueWait[]; now: string } {
  if (
    !isDynamicRecord(value) ||
    !Array.isArray(value.waits) ||
    !value.waits.every(isAgentQueueWait) ||
    !isString(value.now)
  )
    throw new Error("Invalid agent queue waits.");
  return { waits: value.waits, now: value.now };
}

export type QueueWaitsEvent = { type: "queue-waits-changed" };

/** The event in `input`, or null for another event. */
export function queueWaitsEvent(input: unknown): QueueWaitsEvent | null {
  return isDynamicRecord(input) && input.type === "queue-waits-changed" ? { type: "queue-waits-changed" } : null;
}
