// Frozen optional agent-steer-waits-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: a member reads, for the agents
// that this member can send a message to, which steered messages of a person the running turn did not read yet: the
// agent, the side thread or null, the delivery, the turn and the time since when it waits. No message
// text. `GET /v1/agent-steer-waits` answers `{ waits, now }`; `now` is the clock of the host. The host
// sends `steer-waits-changed`, with no other field, to each connection that advertises the capability
// when a wait appears or ends; the client reads again. A member who can send a message to an agent can
// also end the running step of the turn so that the agent reads the waiting message now, as that member
// can stop the turn: `POST /v1/agent-steer-waits/send-now` with the agent, the delivery and the turn in
// the body. It answers `{}`, also when the agent read the message meanwhile, and then stops nothing. A
// hidden agent, or an agent that the peer cannot see, is not found (404). Widening any of it needs a
// second capability string.

import type { AgentSteerWaits } from "../ipc-steer-waits";
import { isAgentSteerWaits } from "../ipc-steer-waits";
import { isDynamicRecord } from "../runtime-values";
import { adminRoute, empty, fields, identifier, list, nullable, type OptionalRouteCodec, string } from "./admin-wire";

export const AGENT_STEER_WAITS_CAPABILITY = "agent-steer-waits-v1";

export const AGENT_STEER_WAITS_ROUTES = {
  read: "/v1/agent-steer-waits",
  sendNow: "/v1/agent-steer-waits/send-now",
} as const;

/** The most waits in one answer. It fits one WebRTC frame. */
export const AGENT_STEER_WAITS_LIMIT = 500;

const wait = fields({
  agentId: identifier,
  taskId: nullable(identifier),
  deliveryId: identifier,
  turnId: identifier,
  since: string(160),
});

export const AGENT_STEER_WAITS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_STEER_WAITS_ROUTES.read,
    adminRoute(empty, fields({ waits: list(wait, AGENT_STEER_WAITS_LIMIT), now: string(160) })),
  ],
  [
    AGENT_STEER_WAITS_ROUTES.sendNow,
    adminRoute(fields({ agentId: identifier, deliveryId: identifier, expectedTurnId: identifier }), empty),
  ],
]);

export function decodeAgentSteerWaitsResponse(value: unknown): AgentSteerWaits {
  if (!isAgentSteerWaits(value)) throw new Error("Invalid agent steer waits.");
  return { waits: value.waits, now: value.now };
}

export type SteerWaitsEvent = { type: "steer-waits-changed" };

/** The event in `input`, or null for another event. */
export function steerWaitsEvent(input: unknown): SteerWaitsEvent | null {
  return isDynamicRecord(input) && input.type === "steer-waits-changed" ? { type: "steer-waits-changed" } : null;
}
