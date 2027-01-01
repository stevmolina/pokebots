import { randomUUID } from "node:crypto";
import { cachedStatement } from "../database/statement-cache";
import type { PokebotsDatabase } from "../pokebots-database";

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
export function sessionRunOn(database: PokebotsDatabase, agentId: string, threadId: string | null): string | null {
  const row =
    threadId === null
      ? cachedStatement(database.connection, "SELECT run_on FROM projection_agents WHERE agent_id = ?").get(agentId)
      : cachedStatement(database.connection, "SELECT run_on FROM projection_agent_threads WHERE thread_id = ?").get(
          threadId,
        );
  return runnerOrNull(row?.run_on);
}

/** The events of a side thread that say how its machine was picked. The latest one counts. */
const PLACEMENT_EVENTS = {
  auto: "agent-thread.auto-placed",
  manual: "agent-thread.manually-placed",
  /** Auto, and no machine is chosen yet: the queue drain chooses when the first turn can start. */
  waiting: "agent-thread.auto-waiting",
  /**
   * The same for a new thread that named no machine. It differs in one case: when no machine can use Auto,
   * the thread starts at home, where the person or agent sees why it cannot run.
   */
  defaultWaiting: "agent-thread.default-auto-waiting",
} as const;

const PLACEMENT_EVENT_SQL = Object.values(PLACEMENT_EVENTS)
  .map((type) => `'${type}'`)
  .join(", ");

/** Whether each thread that was asked waits for Auto, so the drain reads the events once per thread. */
const waitingThreads = new WeakMap<PokebotsDatabase, Map<string, boolean>>();

function rememberWaiting(database: PokebotsDatabase, threadId: string, waiting: boolean): void {
  const known = waitingThreads.get(database) ?? new Map<string, boolean>();
  waitingThreads.set(database, known.set(threadId, waiting));
}

function placementEvent(threadId: string, eventType: string) {
  return {
    commandId: `agent-thread-placement:${threadId}:${randomUUID()}`,
    events: [{ aggregateType: "agent-thread" as const, aggregateId: threadId, eventType, payload: {} }],
  };
}

/**
 * Save the concrete pin and how it was picked together. The existing thread history is
 * indexed by aggregate and deleted with its thread. Old clients still see a normal pin.
 */
export function setThreadRunOn(database: PokebotsDatabase, threadId: string, runOn: string | null, auto = false): void {
  const { commandId, events } = placementEvent(threadId, auto ? PLACEMENT_EVENTS.auto : PLACEMENT_EVENTS.manual);
  database.dispatch(commandId, events, (db) => {
    cachedStatement(db, "UPDATE projection_agent_threads SET run_on = ? WHERE thread_id = ?").run(runOn, threadId);
  });
  rememberWaiting(database, threadId, false);
}

/** Records that Auto has not chosen the machine of this thread yet. Its `run_on` stays null. */
export function setThreadAutoWaiting(database: PokebotsDatabase, threadId: string): void {
  const { commandId, events } = placementEvent(threadId, PLACEMENT_EVENTS.waiting);
  database.dispatch(commandId, events, () => {});
  rememberWaiting(database, threadId, true);
}

/** Records that a new thread named no machine, so Auto chooses it. An explicit choice replaces this. */
export function setThreadDefaultAuto(database: PokebotsDatabase, threadId: string): void {
  const { commandId, events } = placementEvent(threadId, PLACEMENT_EVENTS.defaultWaiting);
  database.dispatch(commandId, events, () => {});
  rememberWaiting(database, threadId, true);
}

function latestPlacementEvent(database: PokebotsDatabase, threadId: string): string | undefined {
  const event = cachedStatement(
    database.connection,
    `SELECT event_type FROM orchestration_events
     WHERE aggregate_type = 'agent-thread' AND aggregate_id = ? AND event_type IN (${PLACEMENT_EVENT_SQL})
     ORDER BY sequence DESC LIMIT 1`,
  ).get(threadId)?.event_type;
  return typeof event === "string" ? event : undefined;
}

/** Whether the thread waits for Auto because nothing named a machine for it. */
export function threadAutoIsDefault(database: PokebotsDatabase, threadId: string): boolean {
  return latestPlacementEvent(database, threadId) === PLACEMENT_EVENTS.defaultWaiting;
}

/** Whether Auto still has to choose the machine of this thread. */
export function threadAwaitsAuto(database: PokebotsDatabase, threadId: string): boolean {
  const known = waitingThreads.get(database)?.get(threadId);
  if (known !== undefined) return known;
  const event = latestPlacementEvent(database, threadId);
  const waiting = event === PLACEMENT_EVENTS.waiting || event === PLACEMENT_EVENTS.defaultWaiting;
  rememberWaiting(database, threadId, waiting);
  return waiting;
}

/** The threads that show as Auto: chosen, or still waiting. Read only for the bounded list of visible threads. */
export function autoPlacedThreads(database: PokebotsDatabase, threadIds: readonly string[]): Set<string> {
  const rows = cachedStatement(
    database.connection,
    `
    SELECT value AS thread_id FROM json_each(?)
    WHERE (SELECT event_type FROM orchestration_events
           WHERE aggregate_type = 'agent-thread' AND aggregate_id = json_each.value
             AND event_type IN (${PLACEMENT_EVENT_SQL})
           ORDER BY sequence DESC LIMIT 1)
      IN ('${PLACEMENT_EVENTS.auto}', '${PLACEMENT_EVENTS.waiting}', '${PLACEMENT_EVENTS.defaultWaiting}')
  `,
  ).all(JSON.stringify(threadIds));
  return new Set(rows.flatMap((row) => (typeof row.thread_id === "string" ? [row.thread_id] : [])));
}

/** Sets the runner of the agent's own chat. null = home. */
export function chatUsesAuto(database: PokebotsDatabase, agentId: string): boolean {
  const choice = latestPlacementEvent(database, `chat:${agentId}`);
  return choice === PLACEMENT_EVENTS.auto || (choice === undefined && sessionRunOn(database, agentId, null) === null);
}

export function setChatRunOn(database: PokebotsDatabase, agentId: string, runOn: string | null, auto = false): void {
  const { commandId, events } = placementEvent(
    `chat:${agentId}`,
    auto ? PLACEMENT_EVENTS.auto : PLACEMENT_EVENTS.manual,
  );
  database.dispatch(commandId, events, (db) => {
    cachedStatement(db, "UPDATE projection_agents SET run_on = ? WHERE agent_id = ?").run(runOn, agentId);
  });
}

/** Every side thread of the agent that has a runner, with its public thread id. */
export function listThreadRunOn(
  database: PokebotsDatabase,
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
