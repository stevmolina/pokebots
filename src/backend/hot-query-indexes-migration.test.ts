// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migratePokebotsDatabase } from "./pokebots-database-schema";

// Failure modes: an upgrade loses or changes projection rows; a partial migration leaves half the
// indexes after a failure; a retry fails on an index that a failed run left; a newer or incomplete
// history is changed; hot queries still fall back to full table scans or temp B-tree sorts.
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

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

function seedProjectionRows(db: DatabaseSync): void {
  db.exec(`
    INSERT INTO projection_threads
      (thread_id, agent_id, title, active_turn_id, created_at, updated_at, last_event_sequence)
    VALUES
      ('thread-1', 'agent-1', 'Chief', 'turn-running', '2026-10-01T10:00:00.000Z', '2026-10-01T10:05:00.000Z', 10),
      ('thread-2', 'agent-2', 'Research', NULL, '2026-10-01T10:00:00.000Z', '2026-10-01T10:02:00.000Z', 11);

    INSERT INTO projection_provider_sessions
      (id, thread_id, provider, external_session_id, model, effort, state, created_at, updated_at, resume_cursor, last_event_sequence)
    VALUES
      ('sess-1', 'thread-1', 'codex', 'ext-1', 'gpt-5', 'medium', 'active', '2026-10-01T10:00:00.000Z', '2026-10-01T10:01:00.000Z', NULL, 2),
      ('sess-2', 'thread-1', 'codex', 'ext-2', 'gpt-5', 'medium', 'inactive', '2026-10-01T09:00:00.000Z', '2026-10-01T09:30:00.000Z', NULL, 1);

    INSERT INTO projection_turns
      (turn_id, thread_id, provider_session_id, status, started_at, completed_at, last_event_sequence)
    VALUES
      ('turn-done', 'thread-1', 'sess-2', 'completed', '2026-10-01T09:00:00.000Z', '2026-10-01T09:05:00.000Z', 3),
      ('turn-running', 'thread-1', 'sess-1', 'running', '2026-10-01T10:00:00.000Z', NULL, 4);

    INSERT INTO projection_thread_activities
      (activity_id, thread_id, turn_id, activity_type, payload_json, created_at, last_event_sequence)
    VALUES
      ('act-1', 'thread-1', 'turn-done', 'turn.completed', '{"turnId":"turn-done"}', '2026-10-01T09:05:00.000Z', 3),
      ('act-2', 'thread-1', 'turn-running', 'conversation.snapshot-updated', '{}', '2026-10-01T10:00:00.000Z', 4);

    INSERT INTO projection_thread_reads
      (thread_id, member_id, through_message_id, updated_at)
    VALUES
      ('thread-1', 'member-1', 'msg-1', '2026-10-01T10:01:00.000Z'),
      ('thread-2', 'member-2', NULL, '2026-10-01T10:02:00.000Z');

    INSERT INTO projection_thread_summaries
      (summary_id, thread_id, through_message_id, summary_text, estimated_tokens, created_at, last_event_sequence)
    VALUES
      ('sum-1', 'thread-1', 'msg-1', 'Summary text', 42, '2026-10-01T09:50:00.000Z', 5);

    INSERT INTO projection_mailbox_messages
      (message_id, sender_kind, sender_agent_id, text, reply_to_message_id, created_at, message_json, last_event_sequence)
    VALUES
      ('mail-1', 'agent', 'agent-1', 'Hello', NULL, '2026-10-01T10:00:00.000Z', '{"id":"mail-1"}', 6);

    INSERT INTO projection_deliveries
      (delivery_id, message_id, recipient_agent_id, status, turn_id, error, created_at, delivery_json, last_event_sequence)
    VALUES
      ('del-1', 'mail-1', 'agent-2', 'completed', 'turn-done', NULL, '2026-10-01T10:00:01.000Z', '{"id":"del-1"}', 7);
  `);
}

function contents(db: DatabaseSync) {
  return {
    threads: db.prepare("SELECT * FROM projection_threads ORDER BY thread_id").all(),
    sessions: db.prepare("SELECT * FROM projection_provider_sessions ORDER BY id").all(),
    turns: db.prepare("SELECT * FROM projection_turns ORDER BY turn_id").all(),
    activities: db.prepare("SELECT * FROM projection_thread_activities ORDER BY activity_id").all(),
    reads: db.prepare("SELECT * FROM projection_thread_reads ORDER BY thread_id, member_id").all(),
    summaries: db.prepare("SELECT * FROM projection_thread_summaries ORDER BY summary_id").all(),
    mailboxMessages: db.prepare("SELECT * FROM projection_mailbox_messages ORDER BY message_id").all(),
    deliveries: db.prepare("SELECT * FROM projection_deliveries ORDER BY delivery_id").all(),
  };
}

function indexColumns(db: DatabaseSync, indexName: string): unknown[] {
  return db
    .prepare(`SELECT name FROM pragma_index_info('${indexName}') ORDER BY seqno`)
    .all()
    .map((column) => column.name);
}

const EXPECTED_INDEXES: Record<string, readonly string[]> = {
  thread_activities_thread_sequence: ["thread_id", "last_event_sequence"],
  turns_thread: ["thread_id", "status"],
  turns_running: ["thread_id", "turn_id"],
  turns_provider_session: ["provider_session_id"],
  deliveries_order: ["created_at", "delivery_id"],
  deliveries_message: ["message_id"],
  deliveries_recipient: ["recipient_agent_id"],
  mailbox_messages_order: ["created_at", "message_id"],
  threads_agent: ["agent_id", "thread_id"],
  thread_reads_member: ["member_id", "thread_id"],
  thread_summaries_thread_created: ["thread_id", "created_at"],
  provider_sessions_thread_active: ["thread_id", "created_at", "last_event_sequence"],
};

function explainDetails(db: DatabaseSync, sql: string): string[] {
  return db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all()
    .map((row) => String(row.detail));
}

function expectHealthy(db: DatabaseSync): void {
  expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 72 });
  expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
}

describe("hot query indexes migration", () => {
  it.each([14, 67])("upgrades v%i, preserves all projection rows, and creates every index", (version) => {
    const db = databaseAt(version);
    seedProjectionRows(db);
    const before = contents(db);

    migratePokebotsDatabase(db);

    expect(contents(db)).toEqual(before);
    for (const [name, columns] of Object.entries(EXPECTED_INDEXES)) {
      expect(indexColumns(db, name), `columns for ${name}`).toEqual(columns);
    }
    expectHealthy(db);
  });

  it("replaces full table scans and temp B-tree sorts with index plans on hot queries", () => {
    const db = databaseAt(67);
    seedProjectionRows(db);

    const cases: Array<{ name: string; sql: string; beforePattern: RegExp; afterPattern: RegExp }> = [
      {
        name: "prune thread activities",
        sql: "DELETE FROM projection_thread_activities WHERE thread_id = 'thread-1' AND last_event_sequence IN (SELECT sequence FROM orchestration_events WHERE aggregate_type = 'thread' AND aggregate_id = 'thread-1' AND sequence < 100)",
        beforePattern: /SCAN projection_thread_activities/,
        afterPattern: /SEARCH projection_thread_activities USING (?:COVERING )?INDEX thread_activities_thread_sequence/,
      },
      {
        name: "delete thread activities by thread",
        sql: "DELETE FROM projection_thread_activities WHERE thread_id = 'thread-1'",
        beforePattern: /SCAN projection_thread_activities/,
        afterPattern: /SEARCH projection_thread_activities USING (?:COVERING )?INDEX thread_activities_thread_sequence/,
      },
      {
        name: "turns by thread",
        sql: "SELECT turn_id, provider_session_id FROM projection_turns WHERE thread_id = 'thread-1'",
        beforePattern: /SCAN projection_turns/,
        afterPattern: /SEARCH projection_turns USING INDEX turns_thread/,
      },
      {
        name: "running turns by thread",
        sql: "UPDATE projection_turns SET status = 'interrupted' WHERE thread_id = 'thread-1' AND status = 'running'",
        beforePattern: /SCAN projection_turns/,
        afterPattern: /SEARCH projection_turns USING INDEX turns_thread/,
      },
      {
        name: "all running turns",
        sql: "SELECT thread_id, turn_id FROM projection_turns WHERE status = 'running'",
        beforePattern: /^SCAN projection_turns$/,
        afterPattern: /USING COVERING INDEX turns_running/,
      },
      {
        name: "turns by provider session",
        sql: "SELECT turn_id FROM projection_turns WHERE provider_session_id = 'sess-1'",
        beforePattern: /SCAN projection_turns/,
        afterPattern: /SEARCH projection_turns USING INDEX turns_provider_session/,
      },
      {
        name: "deliveries ordered",
        sql: "SELECT delivery_json FROM projection_deliveries ORDER BY created_at, delivery_id",
        beforePattern: /USE TEMP B-TREE FOR ORDER BY/,
        afterPattern: /SCAN projection_deliveries USING INDEX deliveries_order/,
      },
      {
        name: "deliveries by message",
        sql: "DELETE FROM projection_deliveries WHERE message_id = 'mail-1'",
        beforePattern: /SCAN projection_deliveries/,
        afterPattern: /SEARCH projection_deliveries USING (?:COVERING )?INDEX deliveries_message/,
      },
      {
        name: "deliveries by recipient",
        sql: "DELETE FROM projection_deliveries WHERE recipient_agent_id = 'agent-2'",
        beforePattern: /SCAN projection_deliveries/,
        afterPattern: /SEARCH projection_deliveries USING (?:COVERING )?INDEX deliveries_recipient/,
      },
      {
        name: "mailbox messages ordered",
        sql: "SELECT message_json FROM projection_mailbox_messages ORDER BY created_at, message_id",
        beforePattern: /USE TEMP B-TREE FOR ORDER BY/,
        afterPattern: /SCAN projection_mailbox_messages USING INDEX mailbox_messages_order/,
      },
      {
        name: "threads by agent",
        sql: "SELECT thread_id, agent_id, title FROM projection_threads WHERE thread_id NOT IN (SELECT thread_id FROM projection_channel_contexts) AND agent_id = 'agent-1' ORDER BY thread_id",
        beforePattern: /SCAN projection_threads/,
        afterPattern: /SEARCH projection_threads USING INDEX threads_agent/,
      },
      {
        name: "thread reads by member",
        sql: "SELECT thread_id, through_message_id FROM projection_thread_reads WHERE member_id = 'member-1'",
        beforePattern: /SCAN projection_thread_reads/,
        afterPattern: /SEARCH projection_thread_reads USING INDEX thread_reads_member/,
      },
      {
        name: "latest thread summary",
        sql: "SELECT summary_id FROM projection_thread_summaries WHERE thread_id = 'thread-1' ORDER BY created_at DESC LIMIT 1",
        beforePattern: /USE TEMP B-TREE FOR ORDER BY/,
        afterPattern: /SEARCH projection_thread_summaries USING INDEX thread_summaries_thread_created/,
      },
      {
        name: "active provider session latest",
        sql: "SELECT id FROM projection_provider_sessions WHERE thread_id = 'thread-1' AND state = 'active' ORDER BY created_at DESC, last_event_sequence DESC LIMIT 1",
        beforePattern: /USE TEMP B-TREE FOR ORDER BY/,
        afterPattern: /SEARCH projection_provider_sessions USING INDEX provider_sessions_thread_active/,
      },
    ];

    for (const entry of cases) {
      expect(explainDetails(db, entry.sql).join(" | "), `v67 plan for ${entry.name}`).toMatch(entry.beforePattern);
    }

    migratePokebotsDatabase(db);

    for (const entry of cases) {
      const plan = explainDetails(db, entry.sql).join(" | ");
      expect(plan, `v68 plan for ${entry.name}`).toMatch(entry.afterPattern);
      expect(plan, `v68 plan for ${entry.name} avoids temp B-tree`).not.toMatch(/USE TEMP B-TREE/);
    }
  });

  it("rolls back all indexes and the marker after a failure, then retries", () => {
    const db = databaseAt(67);
    seedProjectionRows(db);
    const before = contents(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version = 68
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 68 failed");
    for (const name of Object.keys(EXPECTED_INDEXES)) {
      expect(indexColumns(db, name)).toEqual([]);
    }
    expect(contents(db)).toEqual(before);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version = 68").all()).toEqual([]);

    db.exec("DROP TRIGGER fail_marker");
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(before);
    for (const [name, columns] of Object.entries(EXPECTED_INDEXES)) {
      expect(indexColumns(db, name)).toEqual(columns);
    }
    expectHealthy(db);
  });

  it("rolls back when an index name is taken, then retries", () => {
    const db = databaseAt(67);
    seedProjectionRows(db);
    const before = contents(db);
    db.exec("CREATE TABLE thread_activities_thread_sequence (conflict TEXT)");
    expect(() => migratePokebotsDatabase(db)).toThrow("migration to version 68 failed");
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version = 68").all()).toEqual([]);
    expect(contents(db)).toEqual(before);

    db.exec("DROP TABLE thread_activities_thread_sequence");
    migratePokebotsDatabase(db);
    expect(contents(db)).toEqual(before);
    expect(indexColumns(db, "thread_activities_thread_sequence")).toEqual(
      EXPECTED_INDEXES.thread_activities_thread_sequence,
    );
    expectHealthy(db);
  });

  it("rejects newer and incomplete migration histories before adding indexes", () => {
    const db = databaseAt(67);
    seedProjectionRows(db);
    const before = contents(db);
    db.exec("INSERT INTO schema_migrations VALUES(73, 'now')");
    expect(() => migratePokebotsDatabase(db)).toThrow("newer than this application supports");
    db.exec("DELETE FROM schema_migrations WHERE version = 73; DELETE FROM schema_migrations WHERE version = 20");
    expect(() => migratePokebotsDatabase(db)).toThrow("missing version 20");
    expect(contents(db)).toEqual(before);
    expect(indexColumns(db, "thread_activities_thread_sequence")).toEqual([]);
  });
});
