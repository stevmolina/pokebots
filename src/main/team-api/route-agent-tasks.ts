import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_TASK_LIMIT_MAX,
  type AgentTasksSnapshot,
  agentAccessRank,
  type TeamMemberSummary,
} from "@pokebots/contracts/ipc";
import { type DynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_CAPABILITY, AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_BRANCHES_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_LINEAGE_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-lineage-v1";
import { AGENT_THREAD_QUEUE_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-queue-v1";
import { AGENT_THREAD_REQUESTS_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import { AGENT_THREAD_RUNTIME_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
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
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import {
  conversationSnapshotForCapabilities,
  markerExclusionsForCapabilities,
  memberSender,
  nullableString,
  readJson,
  requireAgentLevel,
  requireListedAgent,
  stringArray,
  stringField,
  WEBRTC_FRAME_BODY_BUDGET,
} from "./request-helpers";

/**
 * The frozen `agent-tasks-v1` snapshot carries a limit of 1 to 4. A higher host default goes out as 4:
 * no client starts a turn from it. It carries no `runOn`: a client reads where each session runs from
 * `agent-thread-placement-v1`.
 */
export function agentTasksWireSnapshot(snapshot: AgentTasksSnapshot): AgentTasksSnapshot {
  const tasks = snapshot.tasks.map(({ runOn: _runOn, ...task }) => task);
  return { ...snapshot, tasks, limit: Math.min(snapshot.limit, AGENT_TASK_LIMIT_MAX) };
}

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
    const full = tasks.listTasks(agentId);
    const snapshot = agentTasksWireSnapshot(full);
    const branches = full.tasks
      .flatMap((task) => (task.branch ? [{ taskId: task.id, ...task.branch }] : []))
      .slice(0, AGENT_THREAD_BRANCHES_LIMIT);
    const canChat = agentAccessRank(context.agentLevel(agentId)) >= agentAccessRank("chat");
    const requests = canChat
      ? full.tasks
          .flatMap((task) =>
            task.awaitedReplies?.length
              ? [{ taskId: task.id, requests: task.awaitedReplies.slice(0, AGENT_THREAD_REQUESTS_LIMIT) }]
              : [],
          )
          .slice(0, AGENT_THREAD_REQUESTS_LIMIT)
      : [];
    const runtimes = canChat
      ? full.tasks
          .flatMap((task) => (task.runtime ? [{ taskId: task.id, ...task.runtime }] : []))
          .slice(0, AGENT_THREAD_RUNTIME_LIMIT)
      : [];
    const workers = canChat
      ? full.tasks
          .flatMap((task) => {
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
          .slice(0, 50)
      : [];
    const lineage = canChat
      ? full.tasks
          .flatMap(({ id, parent }) =>
            parent &&
            !hiddenAgentIds.has(parent.parentAgentId) &&
            agentAccessRank(context.agentLevel(parent.parentAgentId)) >= agentAccessRank("chat")
              ? [{ taskId: id, ...parent }]
              : [],
          )
          .slice(0, AGENT_THREAD_LINEAGE_LIMIT)
      : [];
    const reads = canChat ? tasks.listTaskReads(agentId, member.id, markerExclusionsForCapabilities(capabilities)) : [];
    const rawQueues = canChat
      ? full.tasks
          .flatMap((task) => (task.queue?.length ? [{ taskId: task.id, deliveries: task.queue }] : []))
          .slice(0, AGENT_THREAD_QUEUE_LIMIT)
          .map((thread) => ({
            taskId: thread.taskId,
            deliveries: thread.deliveries.slice(0, AGENT_THREAD_QUEUE_LIMIT).map((delivery) => ({
              ...delivery,
              attachments: delivery.attachments.map((attachment) => ({ ...attachment, previewUrl: null })),
            })),
          }))
      : [];
    const base = { snapshot, branches, requests, runtimes, queues: [], workers, lineage, reads };
    const baseBytes = Buffer.byteLength(JSON.stringify(base));
    const queues = fitQueuesInBudget(baseBytes, rawQueues);
    return json(200, { ...base, queues });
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

/** Keeps as many queued thread deliveries as fit within one WebRTC frame alongside the summary payload. */
function fitQueuesInBudget<Delivery>(
  baseBytes: number,
  threads: readonly { taskId: string; deliveries: Delivery[] }[],
): { taskId: string; deliveries: Delivery[] }[] {
  let bytes = baseBytes;
  const kept: { taskId: string; deliveries: Delivery[] }[] = [];
  for (const thread of threads) {
    bytes += Buffer.byteLength(JSON.stringify({ taskId: thread.taskId, deliveries: [] })) + 1;
    if (bytes > WEBRTC_FRAME_BODY_BUDGET) break;
    const deliveries: Delivery[] = [];
    for (const delivery of thread.deliveries) {
      const next = bytes + Buffer.byteLength(JSON.stringify(delivery)) + 1;
      if (next > WEBRTC_FRAME_BODY_BUDGET) break;
      bytes = next;
      deliveries.push(delivery);
    }
    kept.push({ taskId: thread.taskId, deliveries });
    if (deliveries.length < thread.deliveries.length) break;
  }
  return kept;
}
