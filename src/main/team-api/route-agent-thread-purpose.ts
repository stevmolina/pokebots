import { agentAccessRank } from "@pokebots/contracts/ipc";
import {
  AGENT_THREAD_PURPOSE_CAPABILITY,
  AGENT_THREAD_PURPOSE_LIMIT,
  AGENT_THREAD_PURPOSE_ROUTES,
  type AgentThreadPurposeEntry,
} from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import { sourceText } from "@pokebots/i18n/source";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAgentLevel, requireListedAgent, stringField } from "./request-helpers";

/**
 * What an agent made each side thread for, and the action that makes internal work a chat of its own,
 * from a joined server. Internal work of a chat that this member cannot open is left out, so the member
 * still finds the thread in the chat list. Frozen by `agent-thread-purpose-v1`.
 */
export async function routeAgentThreadPurpose(
  context: TeamApiRequestContext,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || !Object.values(AGENT_THREAD_PURPOSE_ROUTES).some((path) => path === url.pathname))
    return "unmatched";
  if (!tasks || !capabilities.has(AGENT_THREAD_PURPOSE_CAPABILITY))
    throw new HttpError(400, sourceText("error.backend.threadRemoteUnsupported"));
  // `readJson` has already run the body through the agent-thread-purpose wire codec.
  const body = await readJson(request);
  const agentId = stringField(body, "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  requireAgentLevel(context, agentId, "chat");
  if (url.pathname === AGENT_THREAD_PURPOSE_ROUTES.promote) {
    const taskId = stringField(body, "taskId");
    if (!tasks.listTasks(agentId).tasks.some((task) => task.id === taskId))
      throw new HttpError(404, sourceText("error.backend.threadNotFound"));
    tasks.promoteTask({ agentId, taskId });
    return json(200, {});
  }
  const threads = tasks
    .listTasks(agentId)
    .tasks.flatMap(({ id, purpose, parent }): AgentThreadPurposeEntry[] => {
      if (!purpose) return [];
      const shown =
        parent &&
        !hiddenAgentIds.has(parent.parentAgentId) &&
        agentAccessRank(context.agentLevel(parent.parentAgentId)) >= agentAccessRank("chat")
          ? parent
          : null;
      return purpose === "internal" && !shown ? [] : [{ taskId: id, purpose, parent: shown }];
    })
    .slice(0, AGENT_THREAD_PURPOSE_LIMIT);
  return json(200, { agentId, threads });
}
