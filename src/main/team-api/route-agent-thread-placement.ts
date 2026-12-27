import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AUTO_MACHINE_ID,
  HOME_MACHINE_ID,
  isAgentTaskRuntime,
  isSafeIndependentServerUrl,
  type StartAgentTaskInput,
} from "@pokebots/contracts/ipc";
import { isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_AUTO_ROUTES,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
  AGENT_THREAD_PLACEMENT_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { INDEPENDENT_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/independent-threads-v1";
import {
  SESSION_RUNNER_V2_CAPABILITY,
  SESSION_RUNNER_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { sourceText } from "@pokebots/i18n/source";
import { redactText } from "@pokebots/logging";
import { AgentSettingsRefused } from "../../backend/agent/agent-settings-refused";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { SessionRunnerHost } from "../session-runner-host";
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

export type TeamApiSessionPlacements = Pick<
  TeamApiAgentTasks,
  "listAgents" | "listTasks" | "startTask" | "listSessionPlacements" | "updateSessionPlacement"
>;

/**
 * `agent-thread-placement-v1`: the machine that runs each session of an agent. The member needs the agent
 * level of a task change (`chat`). Choosing a runner needs more: the runner is this member's own, and the
 * member manages the agent and is the only enabled member (`SessionRunnerHost.machines`). Returning a
 * session to this server needs only the `chat` level.
 *
 * Members with session-runner-v2 can also read machine load and readiness.
 */
export async function routeAgentThreadPlacement(
  context: TeamApiRequestContext,
  tasks: TeamApiSessionPlacements | undefined,
  runners: Pick<SessionRunnerHost, "machines" | "independentServers"> | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, member, json } = context;
  const isPlacement =
    method === "POST" && Object.values(AGENT_THREAD_PLACEMENT_ROUTES).some((path) => path === url.pathname);
  const isMachinesV2 = method === "POST" && url.pathname === SESSION_RUNNER_V2_ROUTES.machinesV2;
  const auto = method === "POST" && Object.values(AGENT_THREAD_AUTO_ROUTES).some((path) => path === url.pathname);
  if (!isPlacement && !isMachinesV2 && !auto) return "unmatched";
  if (
    !tasks ||
    !runners ||
    !capabilities.has(AGENT_THREAD_PLACEMENT_CAPABILITY) ||
    (auto && !capabilities.has(AGENT_THREAD_AUTO_CAPABILITY)) ||
    (isMachinesV2 && !capabilities.has(SESSION_RUNNER_V2_CAPABILITY))
  )
    throw new HttpError(400, sourceText("error.backend.threadRemoteUnsupported"));
  const body = await readJson(request);
  const agentId = stringField(body, "agentId");
  if (hiddenAgentIds.has(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  requireAgentLevel(context, agentId, "chat");
  if (isMachinesV2) {
    const machines = runners.machines(member.id, agentId);
    // Independent servers are discovery only: named here, never in the runner picker, and only for
    // a peer with `independent-threads-v1`. Unsafe URLs are dropped.
    if (!capabilities.has(INDEPENDENT_THREADS_CAPABILITY)) return json(200, { agentId, machines });
    const named = runners.independentServers?.(member.id, agentId) ?? [];
    const independentServers = named.filter((entry) => isSafeIndependentServerUrl(entry.url));
    return json(200, { agentId, machines, independentServers });
  }
  if (url.pathname === AGENT_THREAD_PLACEMENT_ROUTES.machines) {
    const machines = runners
      .machines(member.id, agentId)
      .map(({ id, name, kind, online }) => ({ id, name, kind, online }));
    return json(200, { agentId, machines });
  }
  if (url.pathname === AGENT_THREAD_PLACEMENT_ROUTES.list || url.pathname === AGENT_THREAD_AUTO_ROUTES.list) {
    const { chat, threads, autoTaskIds = [] } = tasks.listSessionPlacements(agentId);
    return json(200, { agentId, chat, threads, ...(auto ? { autoTaskIds } : {}) });
  }
  const runOn = body.runOn === null ? null : stringField(body, "runOn");
  // A runner that this member may not choose for this agent is refused here, before anything moves.
  if (auto !== (runOn === AUTO_MACHINE_ID)) throw new HttpError(400, sourceText("error.agent.runnerUnknown"));
  if (!auto && runOn !== null && !runners.machines(member.id, agentId).some((machine) => machine.id === runOn))
    throw new HttpError(409, sourceText("error.agent.runnerNotAllowed"));
  if (runOn === HOME_MACHINE_ID) throw new HttpError(400, sourceText("error.agent.runnerUnknown"));
  if (auto || url.pathname === AGENT_THREAD_PLACEMENT_ROUTES.start) {
    const runtime =
      body.provider === undefined
        ? undefined
        : { provider: body.provider, model: body.model, reasoningEffort: body.reasoningEffort };
    if (runtime !== undefined && !isAgentTaskRuntime(runtime))
      throw new HttpError(400, sourceText("error.team.providersUnsupported"));
    const input: StartAgentTaskInput = {
      agentId,
      text: stringField(body, "text", true, INPUT_LIMITS.messageText),
      attachmentDraftIds: stringArray(body, "attachmentDraftIds"),
      ...(isString(body.clientMessageId) ? { clientMessageId: body.clientMessageId } : {}),
      ...(runtime ? { runtime } : {}),
      runOn,
    };
    return json(200, await settle(() => runCauseEffect(tasks.startTask(input, memberSender(member)))));
  }
  const taskId = body.taskId === null ? null : stringField(body, "taskId");
  return json(200, await settle(() => runCauseEffect(tasks.updateSessionPlacement({ agentId, taskId, runOn }))));
}

/** A refused move or a running turn is a conflict. Another failure stays an internal error. */
async function settle<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AgentSettingsRefused) {
      if (error.message === sourceText("error.agent.autoUnavailable"))
        throw new HttpError(409, error.message, "auto_unavailable");
      throw new HttpError(409, redactText(error.message));
    }
    if (error instanceof Error && error.message === sourceText("error.backend.threadStillRunning"))
      throw new HttpError(409, error.message);
    throw error;
  }
}
