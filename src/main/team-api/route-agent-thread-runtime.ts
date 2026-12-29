import { isAgentProvider } from "@pokebots/contracts/agent-providers";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  type AgentTaskRuntime,
  type AgentTasksSnapshot,
  isAgentModel,
  isAgentTaskRuntime,
  isReasoningEffort,
  type UpdateAgentTaskRuntimeInput,
} from "@pokebots/contracts/ipc";
import { isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_THREAD_PENDING_RUNTIME_CAPABILITY,
  AGENT_THREAD_PENDING_RUNTIME_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import {
  AGENT_THREAD_RUNTIME_CAPABILITY,
  AGENT_THREAD_RUNTIME_LIMIT,
  AGENT_THREAD_RUNTIME_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { sourceText } from "@pokebots/i18n/source";
import { redactText } from "@pokebots/logging";
import { AgentSettingsRefused } from "../../backend/agent/agent-settings-refused";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import {
  memberSender,
  readJson,
  requireAgentLevel,
  requireListedAgent,
  stringArray,
  stringField,
} from "./request-helpers";

/**
 * `agent-thread-runtime-v1`: the provider, model and effort of one side thread, apart from its agent.
 * The same member who can send to the agent can use it, with the agent level of a task change. An agent
 * that this peer cannot see (`hiddenAgentIds`) answers as a missing agent does.
 *
 * - `list` names each thread that has its own choice. A thread that follows its agent is not named.
 * - `update` sets or clears the choice of one thread. A thread with a running turn answers 409, and
 *   so does a model that this host cannot offer.
 * - `start` starts a thread on its own choice, so its first turn already runs on it.
 *
 * The frozen codec has already checked the ids and the bounds.
 */
export async function routeAgentThreadRuntime(
  context: TeamApiRequestContext,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, member, json } = context;
  const queued = Object.values(AGENT_THREAD_PENDING_RUNTIME_ROUTES).some((path) => path === url.pathname);
  if (
    method !== "POST" ||
    (!queued && !Object.values(AGENT_THREAD_RUNTIME_ROUTES).some((path) => path === url.pathname))
  )
    return "unmatched";
  if (!tasks || !capabilities.has(queued ? AGENT_THREAD_PENDING_RUNTIME_CAPABILITY : AGENT_THREAD_RUNTIME_CAPABILITY))
    throw new HttpError(400, sourceText("error.backend.threadRemoteUnsupported"));
  const body = await readJson(request);
  const agentId = stringField(body, "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  requireAgentLevel(context, agentId, "chat");
  if (url.pathname === AGENT_THREAD_PENDING_RUNTIME_ROUTES.list) {
    return json(200, { agentId, threads: pendingThreadRuntimes(tasks.listTasks(agentId)) });
  }
  if (url.pathname === AGENT_THREAD_RUNTIME_ROUTES.list) {
    const threads = tasks
      .listTasks(agentId)
      .tasks.flatMap((task) => (task.runtime ? [{ taskId: task.id, ...task.runtime }] : []))
      .slice(0, AGENT_THREAD_RUNTIME_LIMIT);
    return json(200, { agentId, threads });
  }
  if (url.pathname === AGENT_THREAD_RUNTIME_ROUTES.start) {
    const runtime = {
      provider: body.provider,
      model: body.model,
      reasoningEffort: body.reasoningEffort,
    };
    // A provider that this build does not know cannot run a thread.
    if (!isAgentTaskRuntime(runtime)) throw new HttpError(400, sourceText("error.team.providersUnsupported"));
    const input = {
      agentId,
      text: stringField(body, "text", true, INPUT_LIMITS.messageText),
      attachmentDraftIds: stringArray(body, "attachmentDraftIds"),
      ...(isString(body.clientMessageId) ? { clientMessageId: body.clientMessageId } : {}),
      runtime: runtime satisfies AgentTaskRuntime,
    };
    return json(200, await settleThreadRuntime(() => runCauseEffect(tasks.startTask(input, memberSender(member)))));
  }
  const change: UpdateAgentTaskRuntimeInput = { agentId, taskId: stringField(body, "taskId") };
  if (queued && body.cancelPending === true) change.cancelPending = true;
  else if (body.inherit === true) change.inherit = true;
  else {
    // A choice names the fields that change. A value that this build does not know is refused.
    if (body.provider !== undefined) {
      if (!isAgentProvider(body.provider)) throw new HttpError(400, sourceText("error.team.providersUnsupported"));
      change.provider = body.provider;
    }
    if (body.model !== undefined) {
      if (!isAgentModel(body.model)) throw new HttpError(400, sourceText("error.team.providersUnsupported"));
      change.model = body.model;
    }
    if (body.reasoningEffort !== undefined) {
      if (!isReasoningEffort(body.reasoningEffort))
        throw new HttpError(400, sourceText("error.team.providersUnsupported"));
      change.reasoningEffort = body.reasoningEffort;
    }
  }
  await settleThreadRuntime(() =>
    runCauseEffect(queued ? tasks.updateTaskRuntime(change, true) : tasks.updateTaskRuntime(change)),
  );
  return json(200, {});
}

/** The threads with a model change that waits. */
export function pendingThreadRuntimes({ tasks }: Pick<AgentTasksSnapshot, "tasks">) {
  return tasks
    .flatMap((task) =>
      task.pendingRuntime === undefined ? [] : [{ taskId: task.id, pendingRuntime: task.pendingRuntime }],
    )
    .slice(0, AGENT_THREAD_RUNTIME_LIMIT);
}

/** A refused choice or a running turn is a conflict. Another failure stays an internal error. */
export async function settleThreadRuntime<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AgentSettingsRefused) throw new HttpError(409, redactText(error.message));
    if (error instanceof Error && error.message === sourceText("error.backend.threadStillRunning"))
      throw new HttpError(409, error.message);
    throw error;
  }
}
