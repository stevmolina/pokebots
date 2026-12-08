import { type AgentSummary, type AgentTaskRuntime, isAgentTaskRuntime } from "@pokebots/contracts/ipc";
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

/** The agent as the side thread `threadId` runs it. The agent itself for its own chat and a thread that follows it. */
export function agentForThread<Agent extends AgentSummary>(
  database: OpenBotDatabase,
  agent: Agent,
  threadId: string | null,
): Agent {
  return agentWithThreadRuntime(agent, threadRuntime(database, threadId));
}
