// Frozen optional agent-tasks-summary-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member who can
// list the tasks of an agent can read the task list together with its branch links, awaited requests,
// thread runtimes, thread queues, active workers, thread lineage, and member read marks in one POST.
// Each field keeps the exact bounds, visibility rules, and wire projection of its separate route.
// A host that grants this also grants `agent-tasks-v1`. An agent that this peer cannot see is 404.
// Widening any of it needs a second capability string.
import {
  type AgentTask,
  type AgentTaskReadState,
  type AgentTasksSnapshot,
  isAgentTaskReadState,
  isAgentTasksSnapshot,
} from "../ipc-agent-tasks";
import { isDynamicRecord } from "../runtime-values";
import { type AdminDecoder, adminRoute, fields, identifier, type OptionalRouteCodec } from "./admin-wire";
import { withAgentTaskActivity } from "./agent-task-activity-v1";
import { AGENT_TASKS_CODECS, AGENT_TASKS_ROUTES } from "./agent-tasks-v1";
import {
  AGENT_THREAD_BRANCHES_CODECS,
  AGENT_THREAD_BRANCHES_ROUTES,
  type AgentThreadBranchLink,
  isAgentThreadBranchLinks,
  withAgentThreadBranches,
} from "./agent-thread-branches-v1";
import {
  AGENT_THREAD_LINEAGE_CODECS,
  AGENT_THREAD_LINEAGE_ROUTES,
  type AgentThreadLineageLink,
  isAgentThreadLineage,
  withAgentThreadLineage,
} from "./agent-thread-lineage-v1";
import {
  AGENT_THREAD_QUEUE_CODECS,
  AGENT_THREAD_QUEUE_ROUTES,
  type AgentThreadQueues,
  isAgentThreadQueues,
  withAgentThreadQueues,
} from "./agent-thread-queue-v1";
import { AGENT_THREAD_READS_CODECS, AGENT_THREAD_READS_ROUTES } from "./agent-thread-reads-v1";
import {
  AGENT_THREAD_REQUESTS_CODECS,
  AGENT_THREAD_REQUESTS_ROUTES,
  type AgentThreadRequests,
  isAgentThreadRequests,
  withAgentThreadRequests,
} from "./agent-thread-requests-v1";
import {
  AGENT_THREAD_RUNTIME_CODECS,
  AGENT_THREAD_RUNTIME_ROUTES,
  type AgentThreadRuntimes,
  isAgentThreadRuntimes,
  withAgentThreadRuntimes,
} from "./agent-thread-runtime-v1";
import { AGENT_WORKERS_CODECS, AGENT_WORKERS_ROUTES, isAgentWorkers, withAgentWorkers } from "./agent-workers-v1";

export const AGENT_TASKS_SUMMARY_CAPABILITY = "agent-tasks-summary-v1";
export const AGENT_TASKS_SUMMARY_ROUTES = {
  summary: "/v1/agent-tasks/summary",
} as const;

const exact =
  (names: string[], decode: AdminDecoder): AdminDecoder =>
  (input) => {
    if (!isDynamicRecord(input) || Object.keys(input).some((key) => !names.includes(key)))
      throw new Error("Invalid agent tasks summary request.");
    return decode(input);
  };

function requireCodec(map: ReadonlyMap<string, OptionalRouteCodec>, path: string): OptionalRouteCodec {
  const codec = map.get(path);
  if (!codec) throw new Error(`Missing optional route codec for ${path}.`);
  return codec;
}

const tasksCodec = requireCodec(AGENT_TASKS_CODECS, AGENT_TASKS_ROUTES.list);
const branchesCodec = requireCodec(AGENT_THREAD_BRANCHES_CODECS, AGENT_THREAD_BRANCHES_ROUTES.list);
const requestsCodec = requireCodec(AGENT_THREAD_REQUESTS_CODECS, AGENT_THREAD_REQUESTS_ROUTES.list);
const runtimesCodec = requireCodec(AGENT_THREAD_RUNTIME_CODECS, AGENT_THREAD_RUNTIME_ROUTES.list);
const queuesCodec = requireCodec(AGENT_THREAD_QUEUE_CODECS, AGENT_THREAD_QUEUE_ROUTES.list);
const workersCodec = requireCodec(AGENT_WORKERS_CODECS, AGENT_WORKERS_ROUTES.list);
const lineageCodec = requireCodec(AGENT_THREAD_LINEAGE_CODECS, AGENT_THREAD_LINEAGE_ROUTES.list);
const readsCodec = requireCodec(AGENT_THREAD_READS_CODECS, AGENT_THREAD_READS_ROUTES.list);

const summaryResponse: AdminDecoder = (input) => {
  if (!isDynamicRecord(input)) throw new Error("Invalid agent tasks summary.");
  const baseSnapshot = tasksCodec.response(200, input.snapshot);
  const snapshot = withAgentTaskActivity(AGENT_TASKS_ROUTES.list, baseSnapshot, input.snapshot);
  if (!isDynamicRecord(snapshot) || typeof snapshot.agentId !== "string")
    throw new Error("Invalid agent tasks summary.");
  const { agentId } = snapshot;
  const branches = branchesCodec.response(200, { branches: input.branches });
  const requests = requestsCodec.response(200, { agentId, threads: input.requests });
  const runtimes = runtimesCodec.response(200, { agentId, threads: input.runtimes });
  const queues = queuesCodec.response(200, { agentId, threads: input.queues });
  const workers = workersCodec.response(200, { agentId, workers: input.workers });
  const lineage = lineageCodec.response(200, { agentId, parents: input.lineage });
  const reads = readsCodec.response(200, { reads: input.reads });
  if (
    !isDynamicRecord(branches) ||
    branches.branches === undefined ||
    !isDynamicRecord(requests) ||
    requests.threads === undefined ||
    !isDynamicRecord(runtimes) ||
    runtimes.threads === undefined ||
    !isDynamicRecord(queues) ||
    queues.threads === undefined ||
    !isDynamicRecord(workers) ||
    workers.workers === undefined ||
    !isDynamicRecord(lineage) ||
    lineage.parents === undefined ||
    !isDynamicRecord(reads) ||
    reads.reads === undefined
  )
    throw new Error("Invalid agent tasks summary.");
  return {
    snapshot,
    branches: branches.branches,
    requests: requests.threads,
    runtimes: runtimes.threads,
    queues: queues.threads,
    workers: workers.workers,
    lineage: lineage.parents,
    reads: reads.reads,
  };
};

export const AGENT_TASKS_SUMMARY_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_TASKS_SUMMARY_ROUTES.summary,
    adminRoute(exact(["agentId"], fields({ agentId: identifier })), summaryResponse),
  ],
]);

export interface AgentTasksSummary {
  snapshot: AgentTasksSnapshot;
  branches: AgentThreadBranchLink[];
  requests: AgentThreadRequests["threads"];
  runtimes: AgentThreadRuntimes["threads"];
  queues: AgentThreadQueues["threads"];
  workers: Array<NonNullable<AgentTask["worker"]> & { taskId: string; turnId: string }>;
  lineage: AgentThreadLineageLink[];
  reads: AgentTaskReadState[];
}

export function isAgentTasksSummary(value: unknown): value is AgentTasksSummary {
  if (!isDynamicRecord(value) || !isAgentTasksSnapshot(value.snapshot)) return false;
  const { agentId } = value.snapshot;
  return (
    isAgentThreadBranchLinks({ branches: value.branches }) &&
    isAgentThreadRequests({ agentId, threads: value.requests }) &&
    isAgentThreadRuntimes({ agentId, threads: value.runtimes }) &&
    isAgentThreadQueues({ agentId, threads: value.queues }) &&
    isAgentWorkers({ agentId, workers: value.workers }) &&
    isAgentThreadLineage({ agentId, parents: value.lineage }) &&
    Array.isArray(value.reads) &&
    value.reads.every(isAgentTaskReadState)
  );
}

/** Applies all bundled thread metadata to `summary.snapshot` and returns both the snapshot and reads. */
export function mergeAgentTasksSummary(summary: AgentTasksSummary): {
  snapshot: AgentTasksSnapshot;
  reads: AgentTaskReadState[];
} {
  const { agentId } = summary.snapshot;
  let snapshot = withAgentThreadBranches(summary.snapshot, summary.branches);
  snapshot = withAgentWorkers(snapshot, { agentId, workers: summary.workers });
  snapshot = withAgentThreadLineage(snapshot, { agentId, parents: summary.lineage });
  snapshot = withAgentThreadRequests(snapshot, { agentId, threads: summary.requests });
  snapshot = withAgentThreadRuntimes(snapshot, { agentId, threads: summary.runtimes });
  snapshot = withAgentThreadQueues(snapshot, { agentId, threads: summary.queues });
  return { snapshot, reads: summary.reads };
}
