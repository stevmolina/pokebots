/**
 * The open waits of every agent. Rows are written directly, not through `database.dispatch`: a wait
 * holds a copy of the user's request, and the event log is never deleted from. A closed or cancelled
 * wait is deleted. It owns no events: the runtime says when something changed.
 */

import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AgentWait } from "@pokebots/contracts/ipc";
import type { DynamicRecord } from "@pokebots/contracts/runtime-values";
import { sourceText } from "@pokebots/i18n/source";
import {
  databaseRow,
  databaseRows,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "../database/database-rows";
import { withTransaction } from "../database/sqlite-transaction";
import type { PokebotsDatabase } from "../pokebots-database";

/** A refusal the agent reads: the text is already a sentence for it. */
export class AgentWaitError extends Error {}

/** The agent already has the most open waits it may have. */
export class AgentWaitLimitError extends AgentWaitError {}

export interface AgentWaitStoreOptions {
  database: PokebotsDatabase;
  createId?: () => string;
  now?: () => Date;
}

export interface OpenAgentWaitInput {
  agentId: string;
  requestMessageId: string;
  requestText: string;
  note: string;
  routineId: string | null;
  job?: AgentWaitJob | null;
}

/** One process of this computer that a wait follows. */
export interface AgentWaitJob {
  pid: number;
  /** When it started, as `readProcess` gives it. A reused pid has another one. */
  startedAt: string;
  logPath: string | null;
}

/**
 * What the agent already knows about the job of a wait. `stalled`: it runs, and its log does not grow.
 * `ended`: it ended. `woken`: a script or webhook run woke the wait, which can be the end of the job.
 */
type AgentWaitFinding = "stalled" | "ended" | "woken";

/** An open wait with the state that the host keeps to check it. Only the host sees it. */
export interface AgentWaitCheck {
  wait: AgentWait;
  job: AgentWaitJob | null;
  logSize: number | null;
  /** When the host first saw that the job ended. */
  endedAt: string | null;
  finding: AgentWaitFinding | null;
  /** Null for a wait from before the check-ins. */
  nextCheckAt: string | null;
  checkedAt: string | null;
  /** A wake that the host decided and did not queue yet. */
  checkKey: string | null;
}

export type AgentWaitCheckState = Pick<
  AgentWaitCheck,
  "logSize" | "endedAt" | "finding" | "nextCheckAt" | "checkedAt" | "checkKey"
>;

export class AgentWaitStore {
  readonly #database: PokebotsDatabase;
  readonly #createId: () => string;
  readonly #now: () => Date;

  constructor(options: AgentWaitStoreOptions) {
    this.#database = options.database;
    this.#createId = options.createId ?? (() => crypto.randomUUID());
    this.#now = options.now ?? (() => new Date());
  }

  list(agentId: string): AgentWait[] {
    return databaseRows(
      this.#database.connection
        .prepare("SELECT * FROM agent_waits WHERE agent_id = ? ORDER BY created_at, wait_id")
        .all(agentId),
    ).map(toWait);
  }

  /** The open waits of every agent. */
  listAll(): AgentWait[] {
    return databaseRows(
      this.#database.connection.prepare("SELECT * FROM agent_waits ORDER BY created_at, wait_id").all(),
    ).map(toWait);
  }

  get(agentId: string, waitId: string): AgentWait | null {
    const row = databaseRow(
      this.#database.connection
        .prepare("SELECT * FROM agent_waits WHERE agent_id = ? AND wait_id = ?")
        .get(agentId, waitId),
    );
    return row ? toWait(row) : null;
  }

  /** One statement, so two tool calls at once cannot both pass the limit. */
  open(input: OpenAgentWaitInput): AgentWait {
    const waitId = this.#createId();
    const inserted = this.#database.connection
      .prepare(
        `INSERT INTO agent_waits (wait_id, agent_id, request_delivery_id, request_text, note, routine_id, created_at,
           job_pid, job_started_at, job_log_path)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE (SELECT COUNT(*) FROM agent_waits WHERE agent_id = ?) < ?`,
      )
      .run(
        waitId,
        input.agentId,
        input.requestMessageId,
        input.requestText,
        input.note,
        input.routineId,
        this.#now().toISOString(),
        input.job?.pid ?? null,
        input.job?.startedAt ?? null,
        input.job?.logPath ?? null,
        input.agentId,
        INPUT_LIMITS.agentWaits,
      );
    if (inserted.changes === 0)
      throw new AgentWaitLimitError(sourceText("error.backend.agentWaitLimit", { count: INPUT_LIMITS.agentWaits }));
    const wait = this.get(input.agentId, waitId);
    if (!wait) throw new Error("The new wait is missing.");
    return wait;
  }

  count(agentId: string): number {
    const row = databaseRow(
      this.#database.connection.prepare("SELECT COUNT(*) AS waits FROM agent_waits WHERE agent_id = ?").get(agentId),
    );
    return row ? requiredNumberColumn(row, "waits") : 0;
  }

  /** The number of open waits of each agent that has one. */
  countByAgent(): Map<string, number> {
    const rows = databaseRows(
      this.#database.connection.prepare("SELECT agent_id, COUNT(*) AS waits FROM agent_waits GROUP BY agent_id").all(),
    );
    return new Map(rows.map((row) => [requiredStringColumn(row, "agent_id"), requiredNumberColumn(row, "waits")]));
  }

  /** Closes or cancels a wait. False when it was not open. */
  delete(agentId: string, waitId: string): boolean {
    return (
      this.#database.connection
        .prepare("DELETE FROM agent_waits WHERE agent_id = ? AND wait_id = ?")
        .run(agentId, waitId).changes > 0
    );
  }

  /** The waits a run of this routine wakes, when no event names one wait. */
  forRoutineRun(agentId: string, routineId: string): AgentWait[] {
    return databaseRows(
      this.#database.connection
        .prepare(
          `SELECT * FROM agent_waits WHERE agent_id = ? AND (routine_id IS NULL OR routine_id = ?)
           ORDER BY created_at, wait_id`,
        )
        .all(agentId, routineId),
    ).map(toWait);
  }

  /** `byEvent`: a script or a webhook woke the waits, so the agent reads the news of their jobs in this run. */
  markWoken(agentId: string, waitIds: readonly string[], deliveryId: string, byEvent = false): void {
    if (waitIds.length === 0) return;
    const finding = byEvent
      ? ", job_finding = CASE WHEN job_pid IS NULL OR job_finding = 'ended' THEN job_finding ELSE 'woken' END"
      : "";
    this.#database.connection
      .prepare(
        `UPDATE agent_waits SET woken_at = ?, wake_delivery_id = ?${finding}
         WHERE agent_id = ? AND wait_id IN (${waitIds.map(() => "?").join(", ")})`,
      )
      .run(this.#now().toISOString(), deliveryId, agentId, ...waitIds);
  }

  /** The open waits of every agent, with what the host keeps to check them. */
  checks(): AgentWaitCheck[] {
    return databaseRows(
      this.#database.connection.prepare("SELECT * FROM agent_waits ORDER BY created_at, wait_id").all(),
    ).map(toCheck);
  }

  saveCheck(waitId: string, state: AgentWaitCheckState): void {
    this.#database.connection
      .prepare(
        `UPDATE agent_waits SET job_log_size = ?, job_ended_at = ?, job_finding = ?, next_check_at = ?,
           checked_at = ?, check_key = ? WHERE wait_id = ?`,
      )
      .run(state.logSize, state.endedAt, state.finding, state.nextCheckAt, state.checkedAt, state.checkKey, waitId);
  }

  /** The wait follows this process from now on, with nothing known about it. */
  followJob(waitId: string, job: AgentWaitJob): void {
    this.#database.connection
      .prepare(
        `UPDATE agent_waits SET job_pid = ?, job_started_at = ?, job_log_path = ?, job_log_size = NULL,
           job_ended_at = NULL, job_finding = NULL WHERE wait_id = ?`,
      )
      .run(job.pid, job.startedAt, job.logPath, waitId);
  }

  /** A check-in woke these waits. The equal times tell its wake apart from the wake of another run. */
  wokenByCheck(checks: readonly AgentWaitCheck[], deliveryId: string): void {
    const at = this.#now().toISOString();
    const update = this.#database.connection.prepare(
      "UPDATE agent_waits SET woken_at = ?, checked_at = ?, wake_delivery_id = ?, check_key = NULL WHERE wait_id = ?",
    );
    withTransaction(this.#database.connection, () => {
      for (const { wait } of checks) update.run(at, at, deliveryId, wait.id);
    });
  }

  /** The open waits that this delivery woke. A wait cancelled since then is not in the list. */
  wokenBy(deliveryId: string): AgentWait[] {
    return databaseRows(
      this.#database.connection
        .prepare("SELECT * FROM agent_waits WHERE wake_delivery_id = ? ORDER BY created_at, wait_id")
        .all(deliveryId),
    ).map(toWait);
  }
}

function toCheck(row: DynamicRecord): AgentWaitCheck {
  const startedAt = optionalStringColumn(row, "job_started_at");
  const finding = optionalStringColumn(row, "job_finding");
  return {
    wait: toWait(row),
    job:
      row.job_pid === null || startedAt === null
        ? null
        : { pid: requiredNumberColumn(row, "job_pid"), startedAt, logPath: optionalStringColumn(row, "job_log_path") },
    logSize: row.job_log_size === null ? null : requiredNumberColumn(row, "job_log_size"),
    endedAt: optionalStringColumn(row, "job_ended_at"),
    finding: finding === "stalled" || finding === "ended" || finding === "woken" ? finding : null,
    nextCheckAt: optionalStringColumn(row, "next_check_at"),
    checkedAt: optionalStringColumn(row, "checked_at"),
    checkKey: optionalStringColumn(row, "check_key"),
  };
}

function toWait(row: DynamicRecord): AgentWait {
  return {
    id: requiredStringColumn(row, "wait_id"),
    agentId: requiredStringColumn(row, "agent_id"),
    note: requiredStringColumn(row, "note"),
    requestMessageId: requiredStringColumn(row, "request_delivery_id"),
    requestText: requiredStringColumn(row, "request_text"),
    routineId: optionalStringColumn(row, "routine_id"),
    createdAt: requiredStringColumn(row, "created_at"),
    wokenAt: optionalStringColumn(row, "woken_at"),
    wakeDeliveryId: optionalStringColumn(row, "wake_delivery_id"),
  };
}
