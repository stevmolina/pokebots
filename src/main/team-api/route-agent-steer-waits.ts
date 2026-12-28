import { agentAccessRank } from "@pokebots/contracts/ipc";
import {
  AGENT_STEER_WAITS_CAPABILITY,
  AGENT_STEER_WAITS_LIMIT,
  AGENT_STEER_WAITS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-steer-waits-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAgentLevel, requireListedAgent, stringField } from "./request-helpers";

/**
 * `agent-steer-waits-v1`: the steered messages that the running turn did not read yet, for the agents
 * that this member can send a message to, and the action that ends the running step for one of them, as
 * that member can steer. A member who can only view the agent gets none, so no client shows that member
 * an action that then fails. A side thread that this peer cannot see is left out.
 */
export async function routeAgentSteerWaits(
  context: TeamApiRequestContext,
  agents: TeamApiAgents,
  hiddenAgentIds: ReadonlySet<string>,
  hiddenTask: (agentId: string, taskId: string) => boolean,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  const read = method === "GET" && url.pathname === AGENT_STEER_WAITS_ROUTES.read;
  const sendNow = method === "POST" && url.pathname === AGENT_STEER_WAITS_ROUTES.sendNow;
  if (!read && !sendNow) return "unmatched";
  if (!capabilities.has(AGENT_STEER_WAITS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.steerWaitsUnsupported"));
  if (read) {
    const waits = agents
      .listSteerWaits()
      .filter(
        ({ agentId, taskId }) =>
          !hiddenAgentIds.has(agentId) &&
          agentAccessRank(context.agentLevel(agentId)) >= agentAccessRank("chat") &&
          (taskId === null || !hiddenTask(agentId, taskId)),
      )
      .slice(0, AGENT_STEER_WAITS_LIMIT);
    return json(200, { waits, now: new Date().toISOString() });
  }
  // `readJson` has already run the body through the wire codec.
  const body = await readJson(request);
  const agentId = stringField(body, "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(agents, agentId);
  requireAgentLevel(context, agentId, "chat");
  const deliveryId = stringField(body, "deliveryId");
  const wait = agents.listSteerWaits().find((item) => item.agentId === agentId && item.deliveryId === deliveryId);
  if (wait && wait.taskId !== null && hiddenTask(agentId, wait.taskId))
    throw new HttpError(404, sourceText("error.team.agentNotFound"));
  await runCauseEffect(
    agents.sendSteerNow({ agentId, deliveryId, expectedTurnId: stringField(body, "expectedTurnId") }),
  );
  return json(200, {});
}
