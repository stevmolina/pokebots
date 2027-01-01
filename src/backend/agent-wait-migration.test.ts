// @vitest-environment node
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { CRM_TABLES_AFTER_MIGRATION } from "./crm/crm-schema";
import { THREAD_EVENT_COMPACTION_TABLES_AFTER_MIGRATION } from "./migrations/0065-thread-event-compaction";
import { migratePokebotsDatabase } from "./pokebots-database-schema";

// Failure modes: the upgrade changes or loses a row of any table; a failed upgrade leaves the table
// or its marker; a newer or incomplete history is accepted; a deleted routine deletes its waits
// or leaves a broken reference. These fixtures cover each.
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function databaseAt(version: number): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  migrateUpTo(db, version);
  return db;
}

function migrateUpTo(db: DatabaseSync, version: number): void {
  db.exec(`CREATE TEMP TRIGGER stop_at_version BEFORE INSERT ON schema_migrations WHEN new.version > ${version}
    BEGIN SELECT RAISE(ABORT, 'fixture stop'); END;`);
  expect(() => migratePokebotsDatabase(db)).toThrow(`migration to version ${version + 1} failed`);
  db.exec("DROP TRIGGER stop_at_version");
}

function seed(db: DatabaseSync): void {
  db.prepare(`INSERT INTO projection_agent_routines
    (routine_id, agent_id, name, instruction, active, timezone, created_at, updated_at, last_event_sequence)
    VALUES ('routine-1', 'chief', 'Nightly build', 'Check the build. 界"\\', 1, 'UTC', '2026-01-01', '2026-01-01', 1)`).run();
  db.prepare(`INSERT INTO projection_agent_memories
    (memory_id, agent_id, text, normalized_text, origin, source_turn_id, created_at, updated_at, last_event_sequence)
    VALUES ('memory-1', 'chief', 'The build runs at night.', 'the build runs at night.', 'manual', NULL,
      '2026-01-01', '2026-01-01', 2)`).run();
}

type Contents = Record<string, Record<string, SQLOutputValue>[]>;

/** Every row of every table, by table name. */
function contents(db: DatabaseSync): Contents {
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
       AND name <> 'schema_migrations' AND name NOT LIKE 'agent_memory_search%' ORDER BY name`,
    )
    .all()
    .map((row) => String(row.name));
  return Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM "${table}"`).all()]));
}

/** The source rows, and each agent memory has no site, as migration 60 adds it. */
function withNoMemorySite(before: Contents): Contents {
  return {
    ...before,
    projection_agent_memories: (before.projection_agent_memories ?? []).map((row) => ({ ...row, site: null })),
  };
}

/** Migration 57 gives each agent routine the chat as the place where it runs. */
function withChatRunPlace(tables: Contents): Contents {
  const routines = tables.projection_agent_routines;
  return routines
    ? { ...tables, projection_agent_routines: routines.map((row) => ({ ...row, run_in: "chat" })) }
    : tables;
}

function waitTables(db: DatabaseSync) {
  return db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'agent_waits%' ORDER BY name").all();
}

describe("agent wait migration", () => {
  it.each(Array.from({ length: 26 }, (_, index) => index + 8))(
    "preserves every row from released schema %i",
    (version) => {
      const db = databaseAt(version);
      seed(db);
      // The earlier migrations run first; the rows after them are what v34 must keep.
      if (version < 33) migrateUpTo(db, 33);
      const before = contents(db);
      migratePokebotsDatabase(db);
      expect(contents(db)).toEqual({
        ...withNoMemorySite(withChatRunPlace(before)),
        agent_waits: [],
        projection_messaging_memories: [],
        routine_result_deliveries: [],
        routine_result_destinations: [],

        projection_agent_threads: [],
        projection_messaging_allowed_roles: [],
        browser_profiles: [],
        workflow_edges: [],
        workflow_github_actions: [],
        workflow_github_deliveries: [],
        workflow_github_runs: [],
        workflow_nodes: [],
        workflow_output_deliveries: [],
        workflow_runs: [],
        workflow_steps: [],
        workflow_trigger_webhooks: [],
        workflow_triggers: [],
        workflow_versions: [],
        workflow_webhook_receipts: [],
        workflows: [],
        projection_messaging_allowed_senders: [],
        projection_deleted_thread_messages: [],
        browser_proxies: [],
        browser_profile_proxies: [],
        agent_usage_skill_loads: [],
        projection_messaging_pings: [],
        projection_messaging_history: [],
        ...CRM_TABLES_AFTER_MIGRATION,
        ...THREAD_EVENT_COMPACTION_TABLES_AFTER_MIGRATION,
        projection_pinned_thread_messages: [],
      });
      expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 72 });
      expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    },
  );

  it("rolls back the table and the marker after a late failure, then retries", () => {
    const db = databaseAtWithSeed(33);
    const before = contents(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version=34
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 34 failed");
    expect(contents(db)).toEqual(before);
    expect(waitTables(db)).toEqual([]);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version=34").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual({
      ...withNoMemorySite(withChatRunPlace(before)),
      agent_waits: [],
      projection_messaging_memories: [],
      routine_result_deliveries: [],
      routine_result_destinations: [],

      projection_agent_threads: [],
      projection_messaging_allowed_roles: [],
      browser_profiles: [],
      workflow_edges: [],
      workflow_github_actions: [],
      workflow_github_deliveries: [],
      workflow_github_runs: [],
      workflow_nodes: [],
      workflow_output_deliveries: [],
      workflow_runs: [],
      workflow_steps: [],
      workflow_trigger_webhooks: [],
      workflow_triggers: [],
      workflow_versions: [],
      workflow_webhook_receipts: [],
      workflows: [],
      projection_messaging_allowed_senders: [],
      projection_deleted_thread_messages: [],
      browser_proxies: [],
      browser_profile_proxies: [],
      agent_usage_skill_loads: [],
      projection_messaging_pings: [],
      projection_messaging_history: [],
      ...CRM_TABLES_AFTER_MIGRATION,
      ...THREAD_EVENT_COMPACTION_TABLES_AFTER_MIGRATION,
      projection_pinned_thread_messages: [],
    });
  });

  it("rejects newer and incomplete migration histories before it creates the table", () => {
    const db = databaseAtWithSeed(33);
    const before = contents(db);
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    db.exec("DELETE FROM schema_migrations WHERE version=73; DELETE FROM schema_migrations WHERE version=20");
    expect(() => migratePokebotsDatabase(db)).toThrow("missing version 20");
    expect(contents(db)).toEqual(before);
    expect(waitTables(db)).toEqual([]);
  });

  it("keeps a wait when its routine is deleted, and leaves it to any routine run", () => {
    const db = databaseAtWithSeed(33);
    migratePokebotsDatabase(db);
    db.prepare(`INSERT INTO agent_waits
      (wait_id, agent_id, request_delivery_id, request_text, note, routine_id, created_at)
      VALUES ('wait-1', 'chief', 'delivery-1', 'Ship it.', 'Build', 'routine-1', '2026-01-02')`).run();
    db.prepare("DELETE FROM projection_agent_routines WHERE routine_id='routine-1'").run();
    expect(db.prepare("SELECT wait_id, routine_id FROM agent_waits").all()).toEqual([
      { wait_id: "wait-1", routine_id: null },
    ]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});

function databaseAtWithSeed(version: number): DatabaseSync {
  const db = databaseAt(version);
  seed(db);
  return db;
}

// Failure modes of version 72: an open wait is lost or changed; an old wait counts as checked or as a wait
// with a job; a failed upgrade leaves a column or the marker; a retry or a second start changes a row.
describe("agent wait check migration", () => {
  const CHECK_COLUMNS = {
    job_pid: null,
    job_started_at: null,
    job_log_path: null,
    job_log_size: null,
    job_ended_at: null,
    job_finding: null,
    next_check_at: null,
    checked_at: null,
    check_key: null,
  };

  function databaseWithWaits(version: number): DatabaseSync {
    const db = databaseAtWithSeed(version);
    const insert = db.prepare(`INSERT INTO agent_waits (wait_id, agent_id, request_delivery_id, request_text, note,
      routine_id, created_at, woken_at, wake_delivery_id) VALUES (?, 'chief', ?, ?, ?, ?, '2026-12-29', ?, ?)`);
    insert.run("wait-new", "delivery-1", 'Ship it. 界"\\', "The build", "routine-1", null, null);
    insert.run("wait-woken", "delivery-2", "Watch the CI.", "CI", null, "2026-12-30", "delivery-3");
    return db;
  }

  const withChecks = (tables: Contents): Contents => ({
    ...tables,
    agent_waits: (tables.agent_waits ?? []).map((row) => ({ ...row, ...CHECK_COLUMNS })),
  });

  const columns = (db: DatabaseSync) =>
    db
      .prepare("PRAGMA table_info(agent_waits)")
      .all()
      .map((column) => String(column.name));

  // `agent_waits` has the same columns in each schema from 34 to 71.
  it.each(Array.from({ length: 38 }, (_, index) => index + 34))("keeps each open wait of schema %i", (version) => {
    const db = databaseWithWaits(version);
    if (version < 71) migrateUpTo(db, 71);
    const before = contents(db);
    expect(before.agent_waits).toHaveLength(2);
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(withChecks(before));
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  });

  it("rolls back the columns and the marker after a late failure, then retries, and a later start changes nothing", () => {
    const db = databaseWithWaits(71);
    const before = contents(db);
    const columnsBefore = columns(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version=72
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 72 failed");
    expect(contents(db)).toEqual(before);
    expect(columns(db)).toEqual(columnsBefore);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version=72").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(withChecks(before));
    db.prepare("UPDATE agent_waits SET job_pid=7, job_started_at='boot:1' WHERE wait_id='wait-new'").run();
    const upgraded = contents(db);
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(upgraded);
  });

  it("rejects newer and incomplete histories before it adds the columns", () => {
    const db = databaseWithWaits(71);
    const before = contents(db);
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    db.exec("DELETE FROM schema_migrations WHERE version=73; DELETE FROM schema_migrations WHERE version=47");
    expect(() => migratePokebotsDatabase(db)).toThrow("missing version 47");
    expect(contents(db)).toEqual(before);
    expect(columns(db)).not.toContain("job_pid");
  });
});
