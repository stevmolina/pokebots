// @vitest-environment node
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migratePokebotsDatabase } from "./pokebots-database-schema";

// Failure modes: the upgrade changes or loses a row of any table; an old thread reads as a thread with its
// own runtime; a failed upgrade leaves a column or the marker; a retry adds a column twice; a newer or
// incomplete history is accepted; a stored runtime is lost by a later start. Every released schema that
// has `projection_agent_threads` (versions 47 to 65) is a source here.
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const SOURCES = Array.from({ length: 19 }, (_, index) => 47 + index);
const RUNTIME_COLUMNS = ["provider", "model", "reasoning_effort"];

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

/** The agent's own chat, an open thread and an archived thread, in the version 47 columns. */
function seed(db: DatabaseSync): void {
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

/** Each table of the source keeps its rows. Each old thread gets a null runtime: it follows its agent. */
function expectRowsKept(before: Contents, after: Contents): void {
  for (const [table, rows] of Object.entries(before)) {
    if (table !== "projection_agent_threads") {
      expect(after[table], table).toEqual(rows);
      continue;
    }
    expect(after[table]).toEqual(
      rows.map((row) => ({
        // Columns that migrations 48 and 54 add, null for a source that is older than they are.
        branch_source_thread_id: null,
        branch_source_message_id: null,
        branch_through_message_id: null,
        routine_id: null,
        ...row,
        provider: null,
        model: null,
        reasoning_effort: null,
        run_on: null,
        pending_runtime: null,
        purpose: null,
        parent_agent_id: null,
        parent_thread_id: null,
        provider_account_id: null,
      })),
    );
  }
}

function threadColumns(db: DatabaseSync): string[] {
  return db
    .prepare("PRAGMA table_info(projection_agent_threads)")
    .all()
    .map((column) => String(column.name));
}

function expectHealthy(db: DatabaseSync): void {
  expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 72 });
  expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
}

describe("agent thread runtime migration", () => {
  for (const source of SOURCES) {
    it(`keeps every row from released schema ${source}, and no old thread has a runtime of its own`, () => {
      const db = databaseAt(source);
      seed(db);
      const before = contents(db);
      migratePokebotsDatabase(db);
      expectRowsKept(before, contents(db));
      expect(threadColumns(db).filter((name) => RUNTIME_COLUMNS.includes(name))).toEqual(RUNTIME_COLUMNS);
      expectHealthy(db);
    });
  }

  it("makes the columns on a new database, with no row", () => {
    const db = new DatabaseSync(":memory:");
    databases.push(db);
    migratePokebotsDatabase(db);
    expect(threadColumns(db).filter((name) => RUNTIME_COLUMNS.includes(name))).toEqual(RUNTIME_COLUMNS);
    expect(db.prepare("SELECT COUNT(*) AS count FROM projection_agent_threads").get()).toEqual({ count: 0 });
    expectHealthy(db);
  });

  it("rolls back the columns and the marker after a late failure, then retries", () => {
    const db = databaseAt(65);
    seed(db);
    const before = contents(db);
    const columnsBefore = threadColumns(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version=66
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 66 failed");
    expect(contents(db)).toEqual(before);
    expect(threadColumns(db)).toEqual(columnsBefore);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version=66").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expectRowsKept(before, contents(db));
    expectHealthy(db);
  });

  it("keeps a column and its value that a development build added before the marker", () => {
    const db = databaseAt(65);
    seed(db);
    db.exec("ALTER TABLE projection_agent_threads ADD COLUMN provider TEXT");
    db.exec("ALTER TABLE projection_agent_threads ADD COLUMN model TEXT");
    db.exec(
      "UPDATE projection_agent_threads SET provider='codex', model='gpt-5' WHERE thread_id='openbot-thread-open'",
    );
    migratePokebotsDatabase(db);
    expect(
      threadColumns(db)
        .filter((name) => RUNTIME_COLUMNS.includes(name))
        .sort(),
    ).toEqual([...RUNTIME_COLUMNS].sort());
    expect(
      db
        .prepare("SELECT thread_id, provider, model, reasoning_effort FROM projection_agent_threads ORDER BY thread_id")
        .all(),
    ).toEqual([
      { thread_id: "openbot-thread-closed", provider: null, model: null, reasoning_effort: null },
      { thread_id: "openbot-thread-open", provider: "codex", model: "gpt-5", reasoning_effort: null },
    ]);
    expectHealthy(db);
  });

  it("rejects newer and incomplete migration histories before it adds the columns", () => {
    const db = databaseAt(65);
    seed(db);
    const before = contents(db);
    const columnsBefore = threadColumns(db);
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    db.exec("DELETE FROM schema_migrations WHERE version=73; DELETE FROM schema_migrations WHERE version=47");
    expect(() => migratePokebotsDatabase(db)).toThrow("missing version 47");
    expect(contents(db)).toEqual(before);
    expect(threadColumns(db)).toEqual(columnsBefore);
  });

  it("refuses to open a version 66 database in an older application", () => {
    const db = databaseAt(65);
    seed(db);
    migratePokebotsDatabase(db);
    const after = contents(db);
    // An application one release older knows versions up to 65 at most: version 66 is newer than it supports.
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    expect(contents(db)).toEqual(after);
  });

  it("stores a runtime for one thread and leaves the others on their agent", () => {
    const db = databaseAt(65);
    seed(db);
    migratePokebotsDatabase(db);
    db.prepare(
      "UPDATE projection_agent_threads SET provider='codex', model='gpt-5', reasoning_effort='high' WHERE thread_id=?",
    ).run("openbot-thread-open");
    expect(db.prepare("SELECT thread_id, provider FROM projection_agent_threads ORDER BY thread_id").all()).toEqual([
      { thread_id: "openbot-thread-closed", provider: null },
      { thread_id: "openbot-thread-open", provider: "codex" },
    ]);
    expectHealthy(db);
  });
});

describe("pending thread runtime migration", () => {
  it("preserves the current thread choices, and rolls back both the column and marker on failure", () => {
    const db = databaseAt(68);
    seed(db);
    db.exec(`UPDATE projection_agent_threads
      SET provider = 'codex', model = 'gpt-5', reasoning_effort = 'high'
      WHERE thread_id = 'openbot-thread-open'`);
    const before = contents(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version = 69
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 69 failed");
    expect(contents(db)).toEqual(before);
    expect(threadColumns(db)).not.toContain("pending_runtime");
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version = 69").get()).toBeUndefined();
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });

    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual({
      ...before,
      projection_agent_threads: before.projection_agent_threads?.map((row) => ({
        ...row,
        pending_runtime: null,
        purpose: null,
        parent_agent_id: null,
        parent_thread_id: null,
        provider_account_id: null,
      })),
    });
    db.prepare("UPDATE projection_agent_threads SET pending_runtime = ? WHERE thread_id = ?").run(
      "null",
      "openbot-thread-open",
    );
    const saved = contents(db);
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(saved);
    expectHealthy(db);
  });
});

describe("agent thread purpose migration", () => {
  const PURPOSE_COLUMNS = ["purpose", "parent_agent_id", "parent_thread_id"];
  const withoutPurpose = (rows: ReturnType<typeof contents>) => ({
    ...rows,
    projection_agent_threads: rows.projection_agent_threads?.map((row) => ({
      ...row,
      purpose: null,
      parent_agent_id: null,
      parent_thread_id: null,
      provider_account_id: null,
    })),
  });

  it("keeps every row, records no purpose, and rolls back the columns and the marker on failure", () => {
    const db = databaseAt(69);
    seed(db);
    const before = contents(db);
    const columnsBefore = threadColumns(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version = 70
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 70 failed");
    expect(contents(db)).toEqual(before);
    expect(threadColumns(db)).toEqual(columnsBefore);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version = 70").get()).toBeUndefined();
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });

    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(withoutPurpose(before));
    expectHealthy(db);
  });

  it("keeps a purpose that a development build stored before the marker", () => {
    const db = databaseAt(69);
    seed(db);
    db.exec("ALTER TABLE projection_agent_threads ADD COLUMN purpose TEXT");
    db.exec("UPDATE projection_agent_threads SET purpose = 'internal' WHERE thread_id = 'openbot-thread-open'");
    migratePokebotsDatabase(db);
    expect(threadColumns(db).filter((name) => PURPOSE_COLUMNS.includes(name))).toEqual(PURPOSE_COLUMNS);
    expect(db.prepare("SELECT thread_id, purpose FROM projection_agent_threads ORDER BY thread_id").all()).toEqual([
      { thread_id: "openbot-thread-closed", purpose: null },
      { thread_id: "openbot-thread-open", purpose: "internal" },
    ]);
    expectHealthy(db);
  });

  it("rejects newer and incomplete histories before it adds the columns", () => {
    const db = databaseAt(69);
    seed(db);
    const before = contents(db);
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    db.exec("DELETE FROM schema_migrations WHERE version=73; DELETE FROM schema_migrations WHERE version=47");
    expect(() => migratePokebotsDatabase(db)).toThrow("missing version 47");
    expect(contents(db)).toEqual(before);
    expect(threadColumns(db)).not.toContain("purpose");
  });
});

describe("agent thread account migration", () => {
  const withoutAccount = (rows: Contents): Contents => ({
    ...rows,
    projection_agent_threads: (rows.projection_agent_threads ?? []).map((row) => ({
      ...row,
      provider_account_id: null,
    })),
  });

  it("keeps every row, pins no old thread, and rolls back the column and the marker on failure", () => {
    const db = databaseAt(70);
    seed(db);
    // A thread with its own model and a waiting choice: both must read the same after the upgrade.
    db.exec(`UPDATE projection_agent_threads
      SET provider = 'claude', model = 'opus', reasoning_effort = 'high', pending_runtime = 'null'
      WHERE thread_id = 'openbot-thread-open'`);
    const before = contents(db);
    const columnsBefore = threadColumns(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version = 71
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 71 failed");
    expect(contents(db)).toEqual(before);
    expect(threadColumns(db)).toEqual(columnsBefore);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version = 71").get()).toBeUndefined();
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });

    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(withoutAccount(before));
    expectHealthy(db);
  });

  it("keeps an account that was stored before the marker, and a later start changes nothing", () => {
    const db = databaseAt(70);
    seed(db);
    db.exec("ALTER TABLE projection_agent_threads ADD COLUMN provider_account_id TEXT");
    db.exec(`UPDATE projection_agent_threads SET provider_account_id = 'a0123456789abcdef'
      WHERE thread_id = 'openbot-thread-open'`);
    const before = contents(db);
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(before);
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(before);
    expectHealthy(db);
  });

  it("rejects newer and incomplete histories before it adds the column", () => {
    const db = databaseAt(70);
    seed(db);
    const before = contents(db);
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    db.exec("DELETE FROM schema_migrations WHERE version=73; DELETE FROM schema_migrations WHERE version=47");
    expect(() => migratePokebotsDatabase(db)).toThrow("missing version 47");
    expect(contents(db)).toEqual(before);
    expect(threadColumns(db)).not.toContain("provider_account_id");
  });
});
