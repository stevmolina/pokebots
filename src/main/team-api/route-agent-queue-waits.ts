import {
  AGENT_QUEUE_WAITS_CAPABILITY,
  AGENT_QUEUE_WAITS_LIMIT,
  AGENT_QUEUE_WAITS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-queue-waits-v1";
import { sourceText } from "@pokebots/i18n/source";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";

/**
 * `agent-queue-waits-v1`: the chats with a message that waits for its turn, and why, for the agents
 * that this peer can see. A side thread that this peer cannot see is left out. The route changes nothing.
 */
export async function routeAgentQueueWaits(
  context: TeamApiRequestContext,
  agents: Pick<TeamApiAgents, "listQueueWaits">,
  hiddenAgentIds: ReadonlySet<string>,
  hiddenTask: (agentId: string, taskId: string) => boolean,
): Promise<RouteOutcome> {
  const { method, url, capabilities, json } = context;
  if (method !== "GET" || url.pathname !== AGENT_QUEUE_WAITS_ROUTES.read) return "unmatched";
  if (!capabilities.has(AGENT_QUEUE_WAITS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.queueWaitsUnsupported"));
  const waits = agents
    .listQueueWaits()
    .filter(
      ({ agentId, taskId }) =>
        !hiddenAgentIds.has(agentId) &&
        context.agentLevel(agentId) !== "none" &&
        (taskId === null || !hiddenTask(agentId, taskId)),
    )
    .slice(0, AGENT_QUEUE_WAITS_LIMIT);
  return json(200, { waits, now: new Date().toISOString() });
}
