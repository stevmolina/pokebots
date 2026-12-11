import { type AgentSummary, type AgentTaskRuntime, isAgentTaskRuntime } from "@pokebots/contracts/ipc";
import { sessionRunOn } from "../agent-threads/session-placement";
import { cachedStatement } from "../database/statement-cache";
import type { OpenBotDatabase } from "../openbot-database";

/**
 * The provider, model and effort that a side thread picked for itself, or null when the thread follows
 * its agent. Read from `projection_agent_threads` (migration 66). A stored value that no longer decodes,
 * such as a provider that this build does not know, reads as null: the thread then follows its agent
 * and the person can pick again.
 */
export function threadRuntime(database: OpenBotDatabase, threadId: string | null): AgentTaskRuntime | null {
  if (threadId === null) return null;
  const row = cachedStatement(
    database.connection,
    "SELECT provider, model, reasoning_effort FROM projection_agent_threads WHERE thread_id = ?",
  ).get(threadId);
  if (!row || row.provider === null || row.provider === undefined) return null;
  const runtime = { provider: row.provider, model: row.model, reasoningEffort: row.reasoning_effort };
  return isAgentTaskRuntime(runtime) ? runtime : null;
}

/**
 * The agent as one of its side threads runs: the thread's own provider, model and effort over the
 * agent's. Everything else is the agent's: its identity, workspace, memories and access.
 *
 * Fast mode, the provider account, a queued runtime change and a usage-limit return belong to the
 * agent's own runtime. A thread on another provider drops the fast tier and the account, as a provider
 * change of the agent does; a thread on another model of the same provider keeps both.
 */
export function agentWithThreadRuntime<Agent extends AgentSummary>(
  agent: Agent,
  runtime: AgentTaskRuntime | null,
): Agent {
  if (runtime === null) return agent;
  // The dropped fields are optional and read `undefined` as absent, so they are set to `undefined`.
  const dropped =
    runtime.provider === agent.provider
      ? {}
      : { fastMode: undefined, ultrafast: undefined, providerAccountId: undefined };
  return {
    ...agent,
    provider: runtime.provider,
    model: runtime.model,
    reasoningEffort: runtime.reasoningEffort,
    pendingRuntime: undefined,
    ...dropped,
  };
}

/**
 * Where a session of an agent runs, laid over the agent for the turn paths (`agent-thread-placement-v1`).
 * `runOn` is the runner id; `session` names the session and its process on the runner: the public thread
 * of a side thread, or `chat:<agentId>` for the agent's own chat. An agent without it runs on this server.
 */
export interface SessionRunnerPlacement {
  readonly runOn: string;
  readonly session: string;
}

/** The session name of the agent's own chat, whose public thread can still be unknown before its first turn. */
export function ownChatSession(agentId: string): string {
  return `chat:${agentId}`;
}

/** The runner placement that `agentForThread` laid over this agent, or null for this server. */
export function sessionPlacementOf(agent: AgentSummary): SessionRunnerPlacement | null {
  if (!("sessionRunner" in agent)) return null;
  const placement = agent.sessionRunner;
  return typeof placement === "object" &&
    placement !== null &&
    "runOn" in placement &&
    typeof placement.runOn === "string" &&
    "session" in placement &&
    typeof placement.session === "string"
    ? { runOn: placement.runOn, session: placement.session }
    : null;
}

/**
 * The agent as the session `threadId` runs it: a side thread's own provider, model and effort, and the
 * runner of that session. The agent itself for a thread that follows it on this server. `threadId` is the
 * public thread: the agent's own `threadId` names its own chat, and null names no session (a channel or a
 * messaging conversation), which always runs here.
 */
export function agentForThread<Agent extends AgentSummary>(
  database: OpenBotDatabase,
  agent: Agent,
  threadId: string | null,
): Agent {
  const withRuntime = agentWithThreadRuntime(agent, threadRuntime(database, threadId));
  if (threadId === null) return withRuntime;
  const ownChat = threadId === agent.threadId;
  const runOn = sessionRunOn(database, agent.id, ownChat ? null : threadId);
  if (runOn === null) return withRuntime;
  const sessionRunner: SessionRunnerPlacement = { runOn, session: ownChat ? ownChatSession(agent.id) : threadId };
  return { ...withRuntime, sessionRunner };
}

/** The agent as its own chat runs it: on the runner of its own chat, or on this server. */
export function agentForOwnChat<Agent extends AgentSummary>(database: OpenBotDatabase, agent: Agent): Agent {
  const runOn = sessionRunOn(database, agent.id, null);
  if (runOn === null) return agent;
  const sessionRunner: SessionRunnerPlacement = { runOn, session: ownChatSession(agent.id) };
  return { ...agent, sessionRunner };
}
