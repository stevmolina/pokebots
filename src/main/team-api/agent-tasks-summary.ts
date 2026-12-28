import { AGENT_TASK_LIMIT_MAX, type AgentTasksSnapshot, agentAccessRank } from "@pokebots/contracts/ipc";
import { AGENT_THREAD_BRANCHES_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_QUEUE_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-queue-v1";
import { AGENT_THREAD_REQUESTS_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import { AGENT_THREAD_RUNTIME_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import type { TeamApiAgentTasks } from "./dependencies";
import type { TeamApiRequestContext } from "./request-context";
import { markerExclusionsForCapabilities, WEBRTC_FRAME_BODY_BUDGET } from "./request-helpers";
import { threadLineage } from "./route-agent-thread-lineage";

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
 * The thread list of one agent with the lists beside it, as `agent-tasks-summary-v1` freezes it. The one-agent
 * route and `agent-tasks-summaries-v1` both send it, so both give a member the same threads. `full` is the
 * list of the agent for this member. The caller has checked that this peer sees the agent. A member below
 * the chat level gets only what `agent-tasks-v1` lists.
 */
export function agentTasksSummary(
  context: TeamApiRequestContext,
  tasks: Pick<TeamApiAgentTasks, "launchedTaskIds" | "orphanTaskIds" | "listTaskReads">,
  full: AgentTasksSnapshot,
  hiddenAgentIds: ReadonlySet<string>,
) {
  const { agentId } = full;
  const { capabilities, member } = context;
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
  const lineage = canChat ? threadLineage(context, tasks, full, hiddenAgentIds) : [];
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
  return { ...base, queues };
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
