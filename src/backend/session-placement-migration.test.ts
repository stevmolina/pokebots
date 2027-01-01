// @vitest-environment node
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migratePokebotsDatabase } from "./pokebots-database-schema";

// Failure modes: the upgrade changes or loses a row of any table; an old session reads as a session on a
// runner; a failed upgrade leaves a column or the marker; a retry adds a column twice; a newer or
// incomplete history is accepted; a stored runner is lost by a later start. Every released schema that
// has `projection_agent_threads` (versions 47 to 66) is a source here.
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const SOURCES = Array.from({ length: 20 }, (_, index) => 47 + index);

function databaseAt(version: number): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec(`CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TEMP TRIGGER stop_at_version BEFORE INSERT ON schema_migrations WHEN new.version > ${version}
    BEGIN SELECT RAISE(ABORT, 'fixture stop'); END;`);
  expect(() => migratePokebotsDatabase(db)).toThrow(`migration to version ${version + 1} failed`);
  db.exec("DROP TRIGGER stop_at_version");
  return db;
}

/** Two agents with their own chat, an open thread and an archived thread, in the version 47 columns. */
function seed(db: DatabaseSync): void {
  const agent = db.prepare("INSERT INTO projection_agents VALUES (?, ?, ?, ?, ?, ?, ?)");
  agent.run(
    "chief",
    "openbot-thread-chief",
    "gpt-5",
    "2026-10-01T07:00:00.000Z",
    0,
    '{"id":"chief","name":"Chief 界"}',
    3,
  );
  agent.run("scout", null, "gpt-5", null, 1, '{"id":"scout"}', 5);
  const conversation = db.prepare("INSERT INTO projection_threads VALUES (?, 'chief', ?, NULL, ?, ?, 1)");
  conversation.run("openbot-thread-chief", 'Chief 界"\\', "2026-10-01T07:00:00.000Z", "2026-10-01T07:00:00.000Z");
  conversation.run("openbot-thread-open", "Billing export", "2026-10-01T08:00:00.000Z", "2026-10-01T08:00:00.000Z");
  conversation.run("openbot-thread-closed", "Release notes", "2026-10-01T09:00:00.000Z", "2026-10-01T09:00:00.000Z");
  db.exec(`INSERT INTO projection_agent_threads
    (thread_id, agent_id, legacy_task_id, origin, title, title_source, outcome, error, created_at, updated_at,
     archived_at, last_event_sequence)
    VALUES ('openbot-thread-open', 'chief', NULL, 'user', 'Billing export 界"\\', 'user', NULL, NULL,
        '2026-10-01T08:00:00.000Z', '2026-10-02T08:00:00.000Z', NULL, 4),
      ('openbot-thread-closed', 'chief', 'agent-task-closed', 'agent', 'Release notes', 'agent', 'failed',
        'Provider said no', '2026-10-01T09:00:00.000Z', '2026-10-02T09:00:00.000Z', '2026-10-03T09:00:00.000Z', 7)`);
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

const PLACED_TABLES = ["projection_agent_threads", "projection_agents"];

/** Each table of the source keeps its rows. Each old session gets a null runner: it runs at home. */
function expectRowsKept(before: Contents, after: Contents): void {
  for (const [table, rows] of Object.entries(before)) {
    if (!PLACED_TABLES.includes(table)) {
      expect(after[table], table).toEqual(rows);
      continue;
    }
    expect(after[table], table).toEqual(
      rows.map((row) => ({
        // Columns that migrations 48, 54 and 66 add to threads, null for a source that is older than they are.
        ...(table === "projection_agent_threads"
          ? {
              branch_source_thread_id: null,
              branch_source_message_id: null,
              branch_through_message_id: null,
              routine_id: null,
              provider: null,
              model: null,
              reasoning_effort: null,
              pending_runtime: null,
              purpose: null,
              parent_agent_id: null,
              parent_thread_id: null,
              provider_account_id: null,
            }
          : {}),
        ...row,
        run_on: null,
      })),
    );
  }
}

function columns(db: DatabaseSync, table: string): string[] {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => String(column.name));
}

function expectColumnsAdded(db: DatabaseSync): void {
  for (const table of PLACED_TABLES) expect(columns(db, table), table).toContain("run_on");
}

function expectHealthy(db: DatabaseSync): void {
  expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 72 });
  expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
}

describe("session placement migration", () => {
  for (const source of SOURCES) {
    it(`keeps every row from released schema ${source}, and no old session has a runner`, () => {
      const db = databaseAt(source);
      seed(db);
      const before = contents(db);
      migratePokebotsDatabase(db);
      expectRowsKept(before, contents(db));
      expectColumnsAdded(db);
      expectHealthy(db);
    });
  }

  it("makes the columns on a new database, with no row", () => {
    const db = new DatabaseSync(":memory:");
    databases.push(db);
    migratePokebotsDatabase(db);
    expectColumnsAdded(db);
    expect(db.prepare("SELECT COUNT(*) AS count FROM projection_agent_threads").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM projection_agents").get()).toEqual({ count: 0 });
    expectHealthy(db);
  });

  it("changes nothing when the start runs again", () => {
    const db = databaseAt(66);
    seed(db);
    migratePokebotsDatabase(db);
    const after = contents(db);
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(after);
    expectColumnsAdded(db);
    expectHealthy(db);
  });

  it("rolls back the columns and the marker after a late failure, then retries", () => {
    const db = databaseAt(66);
    seed(db);
    const before = contents(db);
    const columnsBefore = PLACED_TABLES.map((table) => columns(db, table));
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version=67
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 67 failed");
    expect(contents(db)).toEqual(before);
    expect(PLACED_TABLES.map((table) => columns(db, table))).toEqual(columnsBefore);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version=67").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expectRowsKept(before, contents(db));
    expectHealthy(db);
  });

  it("rolls back the first column when the second one fails", () => {
    const db = databaseAt(66);
    seed(db);
    // The second ALTER fails, because `projection_agents` is a view and a view takes no column.
    db.exec("DROP TABLE projection_agents");
    db.exec("CREATE VIEW projection_agents AS SELECT 1 AS agent_id");
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 67 failed");
    expect(columns(db, "projection_agent_threads")).not.toContain("run_on");
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version=67").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  });

  it("keeps a column and its value that a development build added before the marker", () => {
    const db = databaseAt(66);
    seed(db);
    for (const table of PLACED_TABLES) db.exec(`ALTER TABLE ${table} ADD COLUMN run_on TEXT`);
    db.exec("UPDATE projection_agent_threads SET run_on='vps-1' WHERE thread_id='openbot-thread-open'");
    db.exec("UPDATE projection_agents SET run_on='vps-2' WHERE agent_id='chief'");
    migratePokebotsDatabase(db);
    expectColumnsAdded(db);
    expect(columns(db, "projection_agents").filter((name) => name === "run_on")).toEqual(["run_on"]);
    expect(db.prepare("SELECT thread_id, run_on FROM projection_agent_threads ORDER BY thread_id").all()).toEqual([
      { thread_id: "openbot-thread-closed", run_on: null },
      { thread_id: "openbot-thread-open", run_on: "vps-1" },
    ]);
    expect(db.prepare("SELECT agent_id, run_on FROM projection_agents ORDER BY agent_id").all()).toEqual([
      { agent_id: "chief", run_on: "vps-2" },
      { agent_id: "scout", run_on: null },
    ]);
    expectHealthy(db);
  });

  it("rejects newer and incomplete migration histories before it adds the columns", () => {
    const db = databaseAt(66);
    seed(db);
    const before = contents(db);
    const columnsBefore = PLACED_TABLES.map((table) => columns(db, table));
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    db.exec("DELETE FROM schema_migrations WHERE version=73; DELETE FROM schema_migrations WHERE version=47");
    expect(() => migratePokebotsDatabase(db)).toThrow("missing version 47");
    expect(contents(db)).toEqual(before);
    expect(PLACED_TABLES.map((table) => columns(db, table))).toEqual(columnsBefore);
  });

  it("refuses to open a version 67 database in an older application", () => {
    const db = databaseAt(66);
    seed(db);
    migratePokebotsDatabase(db);
    const after = contents(db);
    // An application one release older knows versions up to 66 at most: version 67 is newer than it supports.
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    expect(contents(db)).toEqual(after);
  });

  it("stores a runner for one session and leaves the others at home", () => {
    const db = databaseAt(66);
    seed(db);
    migratePokebotsDatabase(db);
    db.prepare("UPDATE projection_agent_threads SET run_on='vps-1' WHERE thread_id=?").run("openbot-thread-open");
    db.prepare("UPDATE projection_agents SET run_on='vps-1' WHERE agent_id=?").run("scout");
    expect(db.prepare("SELECT thread_id, run_on FROM projection_agent_threads ORDER BY thread_id").all()).toEqual([
      { thread_id: "openbot-thread-closed", run_on: null },
      { thread_id: "openbot-thread-open", run_on: "vps-1" },
    ]);
    expect(db.prepare("SELECT agent_id, run_on FROM projection_agents ORDER BY agent_id").all()).toEqual([
      { agent_id: "chief", run_on: null },
      { agent_id: "scout", run_on: "vps-1" },
    ]);
    expectHealthy(db);
  });
});
