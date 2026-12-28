import { agentAccessRank } from "@pokebots/contracts/ipc";
import { isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_TASKS_SUMMARIES_CAPABILITY,
  AGENT_TASKS_SUMMARIES_LIMIT,
  AGENT_TASKS_SUMMARIES_ROUTES,
  type AgentTasksSummaries,
  type AgentTasksSummariesEntry,
  agentTasksSummariesEntry,
} from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import { AGENT_THREAD_PENDING_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import { AGENT_THREAD_PURPOSE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import { sourceText } from "@pokebots/i18n/source";
import { agentTasksSummary } from "./agent-tasks-summary";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, stringArray, WEBRTC_FRAME_BODY_BUDGET } from "./request-helpers";
import { threadPurposes } from "./route-agent-thread-purpose";
import { pendingThreadRuntimes } from "./route-agent-thread-runtime";

/** The first page is small, so a slow link shows the first agents soon. */
const FIRST_PAGE_BYTES = 16 * 1024;
/** A chat read on the same channel waits behind one page at most. */
const PAGE_BYTES = 48 * 1024;

/**
 * `agent-tasks-summaries-v1`: the thread lists of the agents that this peer can see, in pages. A client with
 * many agents read each list on its own route to show the sidebar. The route changes nothing. An agent that
 * this peer cannot see is left out, as one that does not exist is.
 */
export async function routeAgentTasksSummaries(
  context: TeamApiRequestContext,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || url.pathname !== AGENT_TASKS_SUMMARIES_ROUTES.list) return "unmatched";
  if (!tasks || !capabilities.has(AGENT_TASKS_SUMMARIES_CAPABILITY))
    throw new HttpError(400, sourceText("error.backend.threadRemoteUnsupported"));
  // `readJson` has already run the body through the agent-tasks-summaries wire codec.
  const body = await readJson(request);
  const cursor = isString(body.cursor) ? body.cursor : null;
  const agents = tasks.listAgents();
  const listed = new Set(agents.map((agent) => agent.id));
  const named = body.agentIds === undefined ? null : stringArray(body, "agentIds", AGENT_TASKS_SUMMARIES_LIMIT);
  const agentIds = agentsAfter(named, [...listed], cursor).filter(
    (agentId) => listed.has(agentId) && !hiddenAgentIds.has(agentId),
  );
  // No wait from here on, so the lists that all agents share are read once.
  let launched: ReadonlySet<string> | undefined;
  const orphans = new Map<string, ReadonlySet<string>>();
  const shared = {
    listAgents: () => agents,
    launchedTaskIds: () => {
      launched ??= tasks.launchedTaskIds();
      return launched;
    },
    orphanTaskIds: (agentId: string) => {
      const known = orphans.get(agentId) ?? tasks.orphanTaskIds(agentId);
      orphans.set(agentId, known);
      return known;
    },
    listTaskReads: (...input: Parameters<TeamApiAgentTasks["listTaskReads"]>) => tasks.listTaskReads(...input),
  };
  const listOf = tasks.taskLists();
  return json(
    200,
    page(agentIds, cursor === null ? FIRST_PAGE_BYTES : PAGE_BYTES, (agentId): AgentTasksSummariesEntry => {
      const full = listOf(agentId);
      const canChat = agentAccessRank(context.agentLevel(agentId)) >= agentAccessRank("chat");
      return {
        agentId,
        ...agentTasksSummary(context, shared, full, hiddenAgentIds),
        ...(canChat && capabilities.has(AGENT_THREAD_PURPOSE_CAPABILITY)
          ? { purposes: threadPurposes(context, shared, full, hiddenAgentIds) }
          : {}),
        ...(canChat && capabilities.has(AGENT_THREAD_PENDING_RUNTIME_CAPABILITY)
          ? { pendingRuntimes: pendingThreadRuntimes(full) }
          : {}),
      };
    }),
  );
}

/**
 * The agents after the cursor, before the check of what the peer can see. So an agent that is added, removed
 * or hidden between two pages moves no other agent across the cursor.
 */
function agentsAfter(named: readonly string[] | null, all: readonly string[], cursor: string | null): string[] {
  if (named === null) return all.filter((agentId) => cursor === null || agentId > cursor).sort(byId);
  const unique = [...new Set(named)];
  if (cursor === null) return unique;
  const index = unique.indexOf(cursor);
  if (index < 0) throw new HttpError(400, "cursor is invalid.");
  return unique.slice(index + 1);
}

/** The entry of one agent and its bytes on the wire, or null when the host cannot read it or the wire contract refuses it. */
function readable(
  agentId: string,
  read: (agentId: string) => AgentTasksSummariesEntry,
): { entry: AgentTasksSummariesEntry; size: number } | null {
  try {
    const entry = read(agentId);
    // The wire contract drops fields that the entry repeats, such as the queue in each task.
    return { entry, size: Buffer.byteLength(JSON.stringify(agentTasksSummariesEntry(entry))) + 1 };
  } catch {
    return null;
  }
}

/** The order that `>` gives in `agentsAfter`. */
function byId(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * At least one agent, and then as many as fit in `target` bytes. An entry above one frame is omitted, and so
 * is one that fails, so the lists of the other agents still arrive. The client reads it on its own route,
 * which gives the error.
 */
function page(
  agentIds: readonly string[],
  target: number,
  read: (agentId: string) => AgentTasksSummariesEntry,
): AgentTasksSummaries {
  const agents: AgentTasksSummariesEntry[] = [];
  const omitted: string[] = [];
  let bytes = Buffer.byteLength(JSON.stringify({ agents, omitted, nextCursor: "" })) + 128;
  let last: string | undefined;
  for (const agentId of agentIds) {
    const found = readable(agentId, read);
    if (!found) {
      omitted.push(agentId);
      last = agentId;
      continue;
    }
    const { entry, size } = found;
    const first = agents.length === 0 && omitted.length === 0;
    if (bytes + size > (first ? WEBRTC_FRAME_BODY_BUDGET : target)) {
      if (!first && last !== undefined) return { agents, omitted, nextCursor: last };
      omitted.push(agentId);
    } else {
      bytes += size;
      agents.push(entry);
    }
    last = agentId;
  }
  return { agents, omitted };
}
