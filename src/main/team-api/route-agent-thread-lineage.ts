import { type AgentTasksSnapshot, agentAccessRank } from "@pokebots/contracts/ipc";
import {
  AGENT_THREAD_LINEAGE_CAPABILITY,
  AGENT_THREAD_LINEAGE_LIMIT,
  AGENT_THREAD_LINEAGE_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-lineage-v1";
import { sourceText } from "@pokebots/i18n/source";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAgentLevel, requireListedAgent, stringField } from "./request-helpers";

/**
 * The chat that started each worker of an agent, from a joined server. A parent chat of an agent that
 * this member cannot send a message to is left out, so its title does not reach them. Frozen by
 * `agent-thread-lineage-v1`.
 */
export async function routeAgentThreadLineage(
  context: TeamApiRequestContext,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || url.pathname !== AGENT_THREAD_LINEAGE_ROUTES.list) return "unmatched";
  if (!tasks || !capabilities.has(AGENT_THREAD_LINEAGE_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.threadRequestsUnsupported"));
  // `readJson` has already run the body through the agent-thread-lineage wire codec.
  const agentId = stringField(await readJson(request), "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  requireAgentLevel(context, agentId, "chat");
  return json(200, { agentId, parents: threadLineage(context, tasks, tasks.listTasks(agentId), hiddenAgentIds) });
}

/**
 * The workers with a parent chat that this member can use. Released clients show each entry as a worker,
 * so other threads that an agent made are left out: `agent-thread-purpose-v1` gives their links.
 */
export function threadLineage(
  context: TeamApiRequestContext,
  source: Pick<TeamApiAgentTasks, "launchedTaskIds" | "orphanTaskIds">,
  { agentId, tasks }: Pick<AgentTasksSnapshot, "agentId" | "tasks">,
  hiddenAgentIds: ReadonlySet<string>,
) {
  const launched = source.launchedTaskIds();
  // Such work shows in the own chat of its agent, and that chat did not start it.
  const orphans = source.orphanTaskIds(agentId);
  return tasks
    .flatMap(({ id, parent }) =>
      parent &&
      launched.has(id) &&
      !orphans.has(id) &&
      !hiddenAgentIds.has(parent.parentAgentId) &&
      agentAccessRank(context.agentLevel(parent.parentAgentId)) >= agentAccessRank("chat")
        ? [{ taskId: id, ...parent }]
        : [],
    )
    .slice(0, AGENT_THREAD_LINEAGE_LIMIT);
}
