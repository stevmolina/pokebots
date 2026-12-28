// Frozen optional agent-tasks-summaries-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member reads the
// side-thread lists of many agents in one POST. It gives nothing that the member cannot already read one
// agent at a time: each entry has the fields of `agent-tasks-summary-v1`, and also `purposes`
// (`agent-thread-purpose-v1`) and `pendingRuntimes` (`agent-thread-pending-runtime-v1`). Each field keeps
// the bounds, the visibility rules and the wire projection of its own route. `purposes` and
// `pendingRuntimes` are absent for an agent that the member cannot send a message to, and for a client that
// does not advertise the capability of that field. A host that grants this also grants
// `agent-tasks-summary-v1`.
//
// `POST /v1/agent-tasks/summaries` takes `agentIds` to read only those agents, in that order, or no
// `agentIds` to read each visible agent, in the order of the agent ids. An agent that this peer cannot see,
// or that does not exist, is left out with no error. The host ends a page by its size. `nextCursor` is then
// the last agent that the page covered: the client sends it as `cursor` for the agents after it. With
// `agentIds`, the cursor must be one of them, and the list can be another one on each page. No
// `nextCursor` means that the page covered all agents. `omitted` names the agents whose entry does not fit
// in one WebRTC frame, or that the host could not read; the client reads them on the released routes. An answer is the state of each agent
// at the time of its page. Widening any of it needs a second capability string.
import type { AgentTaskReadState, AgentTaskRuntime, AgentTasksSnapshot } from "../ipc-agent-tasks";
import { isDynamicRecord, isString } from "../runtime-values";
import { type AdminDecoder, adminRoute, fields, identifier, list, type OptionalRouteCodec } from "./admin-wire";
import {
  AGENT_TASKS_SUMMARY_CODECS,
  AGENT_TASKS_SUMMARY_ROUTES,
  type AgentTasksSummary,
  isAgentTasksSummary,
  mergeAgentTasksSummary,
} from "./agent-tasks-summary-v1";
import {
  AGENT_THREAD_PENDING_RUNTIME_CODECS,
  AGENT_THREAD_PENDING_RUNTIME_ROUTES,
  withPendingThreadRuntimes,
} from "./agent-thread-pending-runtime-v1";
import {
  AGENT_THREAD_PURPOSE_CODECS,
  AGENT_THREAD_PURPOSE_ROUTES,
  type AgentThreadPurposeEntry,
  withAgentThreadPurposes,
} from "./agent-thread-purpose-v1";

export const AGENT_TASKS_SUMMARIES_CAPABILITY = "agent-tasks-summaries-v1";
export const AGENT_TASKS_SUMMARIES_ROUTES = { list: "/v1/agent-tasks/summaries" } as const;

/** The most agents that one request names and one page carries. */
export const AGENT_TASKS_SUMMARIES_LIMIT = 1_000;

function responseCodec(codecs: ReadonlyMap<string, OptionalRouteCodec>, path: string): AdminDecoder {
  const codec = codecs.get(path);
  if (!codec) throw new Error(`Missing optional route codec for ${path}.`);
  return (value) => codec.response(200, value);
}

const summary = responseCodec(AGENT_TASKS_SUMMARY_CODECS, AGENT_TASKS_SUMMARY_ROUTES.summary);
const purposes = responseCodec(AGENT_THREAD_PURPOSE_CODECS, AGENT_THREAD_PURPOSE_ROUTES.list);
const pendingRuntimes = responseCodec(AGENT_THREAD_PENDING_RUNTIME_CODECS, AGENT_THREAD_PENDING_RUNTIME_ROUTES.list);

const listRequest: AdminDecoder = (input) => {
  if (!isDynamicRecord(input) || Object.keys(input).some((key) => key !== "agentIds" && key !== "cursor"))
    throw new Error("Invalid agent tasks summaries request.");
  return fields({}, { agentIds: list(identifier, AGENT_TASKS_SUMMARIES_LIMIT), cursor: identifier })(input);
};

/** The wire projection of one entry. The host also runs it on each entry alone, before it fills the page. */
export const agentTasksSummariesEntry: AdminDecoder = (input) => {
  const base = summary(input);
  if (!isDynamicRecord(input) || !isDynamicRecord(base) || !isDynamicRecord(base.snapshot))
    throw new Error("Invalid agent tasks summary.");
  const agentId = identifier(input.agentId);
  if (base.snapshot.agentId !== agentId) throw new Error("Invalid agent tasks summary.");
  const threads = (decode: AdminDecoder, value: unknown) => {
    const decoded = decode({ agentId, threads: value });
    if (!isDynamicRecord(decoded) || decoded.threads === undefined) throw new Error("Invalid agent tasks summary.");
    return decoded.threads;
  };
  return {
    agentId,
    ...base,
    ...(input.purposes === undefined ? {} : { purposes: threads(purposes, input.purposes) }),
    ...(input.pendingRuntimes === undefined
      ? {}
      : { pendingRuntimes: threads(pendingRuntimes, input.pendingRuntimes) }),
  };
};

export const AGENT_TASKS_SUMMARIES_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_TASKS_SUMMARIES_ROUTES.list,
    adminRoute(
      listRequest,
      fields(
        {
          agents: list(agentTasksSummariesEntry, AGENT_TASKS_SUMMARIES_LIMIT),
          omitted: list(identifier, AGENT_TASKS_SUMMARIES_LIMIT),
        },
        { nextCursor: identifier },
      ),
    ),
  ],
]);

export interface AgentTasksSummariesRequest {
  agentIds?: string[];
  cursor?: string;
}

export interface AgentTasksSummariesEntry extends AgentTasksSummary {
  agentId: string;
  purposes?: AgentThreadPurposeEntry[];
  pendingRuntimes?: { taskId: string; pendingRuntime: AgentTaskRuntime | null }[];
}

export interface AgentTasksSummaries {
  agents: AgentTasksSummariesEntry[];
  omitted: string[];
  nextCursor?: string;
}

function isEntry(value: unknown): value is AgentTasksSummariesEntry {
  return isDynamicRecord(value) && isAgentTasksSummary(value) && value.snapshot.agentId === value.agentId;
}

/**
 * One page. An entry that this build cannot read goes to `omitted`: the client then reads that agent on its
 * own, so it cannot take the lists of the other agents with it.
 */
export function decodeAgentTasksSummaries(value: unknown): AgentTasksSummaries {
  if (
    !isDynamicRecord(value) ||
    !Array.isArray(value.agents) ||
    !Array.isArray(value.omitted) ||
    !value.omitted.every(isString) ||
    !(value.nextCursor === undefined || isString(value.nextCursor))
  )
    throw new Error("Invalid agent tasks summaries.");
  const agents: AgentTasksSummariesEntry[] = [];
  const omitted = [...value.omitted];
  for (const item of value.agents) {
    if (isEntry(item)) agents.push(item);
    else if (isDynamicRecord(item) && isString(item.agentId)) omitted.push(item.agentId);
    else throw new Error("Invalid agent tasks summaries.");
  }
  return { agents, omitted, ...(value.nextCursor === undefined ? {} : { nextCursor: value.nextCursor }) };
}

/** The list of one agent, as the separate routes give it after the same merges, and the member's read marks. */
export function mergeAgentTasksSummariesEntry(entry: AgentTasksSummariesEntry): {
  snapshot: AgentTasksSnapshot;
  reads: AgentTaskReadState[];
} {
  const { agentId } = entry;
  const { snapshot: listed, reads } = mergeAgentTasksSummary(entry);
  // Only a thread that an agent started has a purpose, as for a read of the purposes alone.
  const purposed =
    entry.purposes && listed.tasks.some((task) => task.origin === "agent")
      ? withAgentThreadPurposes(listed, { agentId, threads: entry.purposes })
      : listed;
  const snapshot = entry.pendingRuntimes
    ? withPendingThreadRuntimes(purposed, { agentId, threads: entry.pendingRuntimes })
    : purposed;
  return { snapshot, reads };
}
