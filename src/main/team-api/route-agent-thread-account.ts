import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { type AgentTaskRuntime, agentAccessRank, isAgentTaskRuntime } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_THREAD_ACCOUNT_AGENTS,
  AGENT_THREAD_ACCOUNT_CAPABILITY,
  AGENT_THREAD_ACCOUNT_LIMIT,
  AGENT_THREAD_ACCOUNT_ROUTES,
  type AgentThreadAccountEntry,
} from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import {
  memberSender,
  readJson,
  requireAdmin,
  requireAgentLevel,
  requireListedAgent,
  stringArray,
  stringField,
} from "./request-helpers";
import { settleThreadRuntime } from "./route-agent-thread-runtime";

/**
 * `agent-thread-account-v1`: the provider account of one side thread, apart from its agent. An account is a
 * sign-in of a person on this computer, so only an owner or admin sees or chooses one, as in
 * `provider-accounts-v1`. The released thread routes answer without the account, so another member can see
 * the model of the thread and not whose account runs it.
 */
export async function routeAgentThreadAccount(
  context: TeamApiRequestContext,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, member, json } = context;
  if (method !== "POST" || !Object.values(AGENT_THREAD_ACCOUNT_ROUTES).some((path) => path === url.pathname))
    return "unmatched";
  if (!tasks || !capabilities.has(AGENT_THREAD_ACCOUNT_CAPABILITY))
    throw new HttpError(400, sourceText("error.backend.threadRemoteUnsupported"));
  requireAdmin(member);
  // `readJson` has already run the body through the agent-thread-account wire codec.
  const body = await readJson(request);
  if (url.pathname === AGENT_THREAD_ACCOUNT_ROUTES.list) {
    const listed = new Set(tasks.listAgents().map((agent) => agent.id));
    const agentIds = [...new Set(stringArray(body, "agentIds", AGENT_THREAD_ACCOUNT_AGENTS))].filter(
      (agentId) =>
        listed.has(agentId) &&
        !hiddenAgentIds.has(agentId) &&
        agentAccessRank(context.agentLevel(agentId)) >= agentAccessRank("chat"),
    );
    const listOf = tasks.taskLists();
    const threads = agentIds.flatMap((agentId) => threadAccounts(agentId, listOf(agentId).tasks));
    return json(200, { threads: threads.slice(0, AGENT_THREAD_ACCOUNT_LIMIT) });
  }
  const agentId = stringField(body, "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  requireAgentLevel(context, agentId, "chat");
  if (url.pathname === AGENT_THREAD_ACCOUNT_ROUTES.start) {
    const input = {
      agentId,
      text: stringField(body, "text", true, INPUT_LIMITS.messageText),
      attachmentDraftIds: stringArray(body, "attachmentDraftIds"),
      ...(isString(body.clientMessageId) ? { clientMessageId: body.clientMessageId } : {}),
      runtime: requireRuntime({
        provider: body.provider,
        model: body.model,
        reasoningEffort: body.reasoningEffort,
        providerAccountId: body.providerAccountId,
      }),
    };
    return json(200, await settleThreadRuntime(() => runCauseEffect(tasks.startTask(input, memberSender(member)))));
  }
  // The effort is optional here. A valid one stands in for it, so one check covers the other fields.
  const { provider, model, reasoningEffort, providerAccountId } = requireRuntime({
    provider: body.provider,
    model: body.model,
    reasoningEffort: body.reasoningEffort ?? "medium",
    ...(body.providerAccountId === null ? {} : { providerAccountId: body.providerAccountId }),
  });
  const change = {
    agentId,
    taskId: stringField(body, "taskId"),
    provider,
    model,
    ...(body.reasoningEffort === undefined ? {} : { reasoningEffort }),
    providerAccountId: providerAccountId ?? null,
  };
  await settleThreadRuntime(() => runCauseEffect(tasks.updateTaskRuntime(change, true)));
  return json(200, {});
}

/** A provider, model or account that this build does not know cannot run a thread. */
function requireRuntime(runtime: DynamicRecord): AgentTaskRuntime {
  if (!isAgentTaskRuntime(runtime)) throw new HttpError(400, sourceText("error.team.providersUnsupported"));
  return runtime;
}

function threadAccounts(
  agentId: string,
  tasks: ReturnType<TeamApiAgentTasks["listTasks"]>["tasks"],
): AgentThreadAccountEntry[] {
  return tasks.flatMap((task) => {
    const accountId = task.runtime?.providerAccountId;
    const pendingAccountId = task.pendingRuntime?.providerAccountId;
    if (accountId === undefined && pendingAccountId === undefined) return [];
    return [
      {
        agentId,
        taskId: task.id,
        ...(accountId === undefined ? {} : { accountId }),
        ...(pendingAccountId === undefined ? {} : { pendingAccountId }),
      },
    ];
  });
}
