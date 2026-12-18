import { agentAccessRank } from "@pokebots/contracts/ipc";
import { AGENT_WORKERS_CAPABILITY, AGENT_WORKERS_ROUTES } from "@pokebots/contracts/team-protocol/agent-workers-v1";
import { sourceText } from "@pokebots/i18n/source";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAgentLevel, requireListedAgent, stringField } from "./request-helpers";

export async function routeAgentWorkers(
  context: TeamApiRequestContext,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || url.pathname !== AGENT_WORKERS_ROUTES.list) return "unmatched";
  if (!tasks || !capabilities.has(AGENT_WORKERS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.threadRequestsUnsupported"));
  // `readJson` has already run the body through the agent-workers wire codec.
  const agentId = stringField(await readJson(request), "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  requireAgentLevel(context, agentId, "chat");
  const workers = tasks
    .listTasks(agentId)
    .tasks.flatMap((task) => {
      const w = task.worker;
      if (
        !w ||
        !task.activeTurnId ||
        hiddenAgentIds.has(w.parentAgentId) ||
        agentAccessRank(context.agentLevel(w.parentAgentId)) < agentAccessRank("chat")
      )
        return [];
      return [{ taskId: task.id, turnId: task.activeTurnId, ...w }];
    })
    .slice(0, 50);
  return json(200, { agentId, workers });
}
