import { type AgentTasksSnapshot, agentAccessRank } from "@pokebots/contracts/ipc";
import { AGENT_THREAD_HOME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-home-v1";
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
 * from a joined server. Internal work of a chat that is gone, or that this member cannot open, shows in the
 * own chat of its agent (`agent-thread-home-v1`). For a client without that capability it is left out, so the
 * member still finds the thread in the chat list, as `agent-thread-purpose-v1` freezes it.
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
  return json(200, {
    agentId,
    threads: threadPurposes(context, tasks, tasks.listTasks(agentId), hiddenAgentIds),
  });
}

/** The threads with a recorded purpose, and the parent chats that this member can use. */
export function threadPurposes(
  context: TeamApiRequestContext,
  tasks: Pick<TeamApiAgentTasks, "listAgents" | "orphanTaskIds">,
  { agentId, tasks: threads }: Pick<AgentTasksSnapshot, "agentId" | "tasks">,
  hiddenAgentIds: ReadonlySet<string>,
): AgentThreadPurposeEntry[] {
  const { capabilities } = context;
  const orphans = tasks.orphanTaskIds(agentId);
  const homed = capabilities.has(AGENT_THREAD_HOME_CAPABILITY);
  const home = {
    parentAgentId: agentId,
    parentTaskId: null,
    parentThreadId: tasks.listAgents().find((agent) => agent.id === agentId)?.threadId ?? agentId,
    parentTitle: null,
  };
  return threads
    .flatMap(({ id, purpose, parent }): AgentThreadPurposeEntry[] => {
      if (!purpose) return [];
      const shown =
        parent &&
        !orphans.has(id) &&
        !hiddenAgentIds.has(parent.parentAgentId) &&
        agentAccessRank(context.agentLevel(parent.parentAgentId)) >= agentAccessRank("chat")
          ? parent
          : null;
      if (purpose !== "internal" || shown) return [{ taskId: id, purpose, parent: shown }];
      return homed ? [{ taskId: id, purpose, parent: home }] : [];
    })
    .slice(0, AGENT_THREAD_PURPOSE_LIMIT);
}
