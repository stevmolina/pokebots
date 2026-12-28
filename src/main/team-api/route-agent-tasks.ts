import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { TeamMemberSummary } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_CAPABILITY, AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import {
  ARTIFACT_REQUEST_CAPABILITY,
  ARTIFACT_REQUEST_ROUTE,
} from "@pokebots/contracts/team-protocol/artifact-request-v1";
import {
  MESSAGE_QUEUE_ONLY_CAPABILITY,
  MESSAGE_QUEUE_ONLY_ROUTE,
} from "@pokebots/contracts/team-protocol/message-queue-only-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { agentTasksSummary, agentTasksWireSnapshot } from "./agent-tasks-summary";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import {
  conversationSnapshotForCapabilities,
  memberSender,
  nullableString,
  readJson,
  requireAgentLevel,
  requireListedAgent,
  stringArray,
  stringField,
} from "./request-helpers";

/**
 * `agent-tasks-v1`: the tasks of one agent. A member who can send a message to the agent can use them,
 * so no role is checked, as for `POST /v1/agents/:id/messages`. The member is the sender of a start and
 * of a message. An agent that this peer cannot see (`hiddenAgentIds`) answers as a missing agent does.
 */
export async function routeAgentTasks(
  context: TeamApiRequestContext,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json, member } = context;
  if (method === "POST" && url.pathname === ARTIFACT_REQUEST_ROUTE) {
    if (!tasks || !capabilities.has(ARTIFACT_REQUEST_CAPABILITY)) return "unmatched";
    const body = await readJson(request);
    const agentId = stringField(body, "agentId");
    if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
    requireListedAgent(tasks, agentId);
    requireAgentLevel(context, agentId, "chat");
    return json(
      202,
      await runCauseEffect(
        tasks.sendMessage(
          {
            agentId,
            text: stringField(body, "text", true, INPUT_LIMITS.messageText),
            attachmentDraftIds: stringArray(body, "attachmentDraftIds"),
            replyToMessageId: nullableString(body, "replyToMessageId"),
            ...(isString(body.taskId) ? { taskId: body.taskId } : {}),
            ...clientMessageId(body),
            createArtifact: true,
          },
          memberSender(member),
          isString(body.timezone) ? body.timezone : undefined,
        ),
      ),
    );
  }
  if (method === "POST" && url.pathname === MESSAGE_QUEUE_ONLY_ROUTE) {
    if (!tasks || !capabilities.has(MESSAGE_QUEUE_ONLY_CAPABILITY)) return "unmatched";
    const body = await readJson(request);
    const agentId = stringField(body, "agentId");
    if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
    requireListedAgent(tasks, agentId);
    requireAgentLevel(context, agentId, "chat");
    return json(
      202,
      await runCauseEffect(
        tasks.sendMessage(
          {
            agentId,
            text: stringField(body, "text", true, INPUT_LIMITS.messageText),
            attachmentDraftIds: stringArray(body, "attachmentDraftIds"),
            replyToMessageId: nullableString(body, "replyToMessageId"),
            ...(isString(body.taskId) ? { taskId: body.taskId } : {}),
            ...clientMessageId(body),
            ...(body.createArtifact === true ? { createArtifact: true } : {}),
            queueOnly: true,
          },
          memberSender(member),
          isString(body.timezone) ? body.timezone : undefined,
        ),
      ),
    );
  }
  if (method === "POST" && url.pathname === AGENT_TASKS_SUMMARY_ROUTES.summary) {
    if (!tasks || !capabilities.has(AGENT_TASKS_SUMMARY_CAPABILITY)) return "unmatched";
    const body = await readJson(request);
    const agentId = stringField(body, "agentId");
    if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
    requireListedAgent(tasks, agentId);
    return json(200, agentTasksSummary(context, tasks, tasks.listTasks(agentId), hiddenAgentIds));
  }
  if (method !== "POST" || !Object.values(AGENT_TASKS_ROUTES).some((path) => path === url.pathname)) return "unmatched";
  if (!tasks || !capabilities.has(AGENT_TASKS_CAPABILITY))
    throw new HttpError(400, sourceText("error.backend.threadRemoteUnsupported"));
  const body = await readJson(request);
  const agentId = stringField(body, "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  if (url.pathname === AGENT_TASKS_ROUTES.list) return json(200, agentTasksWireSnapshot(tasks.listTasks(agentId)));
  if (url.pathname !== AGENT_TASKS_ROUTES.read) requireAgentLevel(context, agentId, "chat");
  if (url.pathname === AGENT_TASKS_ROUTES.start) return json(200, await startTask(tasks, agentId, body, member));
  const taskId = stringField(body, "taskId");
  switch (url.pathname) {
    case AGENT_TASKS_ROUTES.read:
      return json(200, conversationSnapshotForCapabilities(tasks.readTask(agentId, taskId), capabilities));
    case AGENT_TASKS_ROUTES.send:
      return json(
        202,
        await runCauseEffect(
          tasks.sendMessage(
            {
              agentId,
              taskId,
              text: stringField(body, "text", false, INPUT_LIMITS.messageText),
              ...clientMessageId(body),
            },
            memberSender(member),
          ),
        ),
      );
    case AGENT_TASKS_ROUTES.stop:
      await runCauseEffect(tasks.stopTask({ agentId, taskId }));
      return json(200, {});
    case AGENT_TASKS_ROUTES.close:
      await runCauseEffect(tasks.closeTask({ agentId, taskId }));
      return json(200, {});
    case AGENT_TASKS_ROUTES.reopen:
      await runCauseEffect(tasks.reopenTask({ agentId, taskId }));
      return json(200, {});
  }
  return "unmatched";
}

function startTask(tasks: TeamApiAgentTasks, agentId: string, body: DynamicRecord, member: TeamMemberSummary) {
  return runCauseEffect(
    tasks.startTask(
      { agentId, text: stringField(body, "text", false, INPUT_LIMITS.messageText), ...clientMessageId(body) },
      memberSender(member),
    ),
  );
}

/** The frozen codec has already checked that it is an identifier. */
function clientMessageId(body: DynamicRecord): { clientMessageId?: string } {
  return isString(body.clientMessageId) ? { clientMessageId: body.clientMessageId } : {};
}
