import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

// What the host needs to check an open wait by itself (`agent-waits/wait-checkins.ts`).
//
// `job_pid` and `job_started_at` name one process: the start time tells a reused pid apart. `job_log_size`
// is the size of the log at the last check-in. `job_ended_at` is when the host first saw the job ended.
// `job_finding` is what the agent already knows about the job: `stalled`, `ended`, or `woken` when a script
// or webhook run woke the wait. `next_check_at` and `checked_at` are the next and the last check-in.
// `check_key` names a wake that the host decided and did not queue yet.
const COLUMNS = {
  job_pid: "INTEGER",
  job_started_at: "TEXT",
  job_log_path: "TEXT",
  job_log_size: "INTEGER",
  job_ended_at: "TEXT",
  job_finding: "TEXT",
  next_check_at: "TEXT",
  checked_at: "TEXT",
  check_key: "TEXT",
};

export const migration: OpenBotMigration = {
  version: 72,
  name: "agent-wait-checks",
  up(db) {
    // No table rewrite. An existing wait names no job, so the host only reminds its agent to check the event.
    const existing = new Set(
      db
        .prepare("PRAGMA table_info(agent_waits)")
        .all()
        .flatMap((column) => (isDynamicRecord(column) ? [column.name] : [])),
    );
    for (const [column, type] of Object.entries(COLUMNS))
      if (!existing.has(column)) db.exec(`ALTER TABLE agent_waits ADD COLUMN ${column} ${type}`);
  },
};
