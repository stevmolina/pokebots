import { cachedStatement } from "../database/statement-cache";
import type { OpenBotDatabase } from "../openbot-database";

/**
 * Where a session runs its agent process. A session is the agent's own chat or one side thread.
 * The runner is stored in the nullable `run_on` column of `projection_agents` (the own chat) and of
 * `projection_agent_threads` (a side thread), added by migration 67. Null means the home server.
 */

/** A stored value that is not a non-empty string reads as null: the session then runs at home. */
function runnerOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** The runner of one session, or null for the home. `threadId` null = the agent's own chat. */
export function sessionRunOn(database: OpenBotDatabase, agentId: string, threadId: string | null): string | null {
  const row =
    threadId === null
      ? cachedStatement(database.connection, "SELECT run_on FROM projection_agents WHERE agent_id = ?").get(agentId)
      : cachedStatement(database.connection, "SELECT run_on FROM projection_agent_threads WHERE thread_id = ?").get(
          threadId,
        );
  return runnerOrNull(row?.run_on);
}

/** Sets the runner of one side thread (by its public thread id). null = home. */
export function setThreadRunOn(database: OpenBotDatabase, threadId: string, runOn: string | null): void {
  cachedStatement(database.connection, "UPDATE projection_agent_threads SET run_on = ? WHERE thread_id = ?").run(
    runOn,
    threadId,
  );
}

/** Sets the runner of the agent's own chat. null = home. */
export function setChatRunOn(database: OpenBotDatabase, agentId: string, runOn: string | null): void {
  cachedStatement(database.connection, "UPDATE projection_agents SET run_on = ? WHERE agent_id = ?").run(
    runOn,
    agentId,
  );
}

/** Every side thread of the agent that has a runner, with its public thread id. */
export function listThreadRunOn(
  database: OpenBotDatabase,
  agentId: string,
): Array<{ threadId: string; runOn: string }> {
  const rows = cachedStatement(
    database.connection,
    "SELECT thread_id, run_on FROM projection_agent_threads WHERE agent_id = ? AND run_on IS NOT NULL ORDER BY created_at, thread_id",
  ).all(agentId);
  const result: Array<{ threadId: string; runOn: string }> = [];
  for (const row of rows) {
    const runOn = runnerOrNull(row.run_on);
    if (runOn !== null && typeof row.thread_id === "string") result.push({ threadId: row.thread_id, runOn });
  }
  return result;
}

/** Every session that names this runner, so a runner that is forgotten can be cleared. */
export function clearRunOn(database: OpenBotDatabase, runOn: string): void {
  cachedStatement(database.connection, "UPDATE projection_agent_threads SET run_on = NULL WHERE run_on = ?").run(runOn);
  cachedStatement(database.connection, "UPDATE projection_agents SET run_on = NULL WHERE run_on = ?").run(runOn);
}
