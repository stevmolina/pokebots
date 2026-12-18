import type { OpenBotMigration } from "./migration";

// Migration 68 adds missing secondary indexes on hot projection tables so frequent conversation
// writes, mailbox loads, thread lookups, read-state adoption, summary lookups, and foreign-key
// cascades use index searches instead of full table scans or temp B-tree sorts. Only creates
// indexes with IF NOT EXISTS, so no foreign-key pause and no vacuum.
export const V68_HOT_QUERY_INDEXES_SQL = `
  CREATE INDEX IF NOT EXISTS thread_activities_thread_sequence
    ON projection_thread_activities(thread_id, last_event_sequence);
  CREATE INDEX IF NOT EXISTS turns_thread
    ON projection_turns(thread_id, status);
  CREATE INDEX IF NOT EXISTS turns_running
    ON projection_turns(thread_id, turn_id) WHERE status = 'running';
  CREATE INDEX IF NOT EXISTS turns_provider_session
    ON projection_turns(provider_session_id) WHERE provider_session_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS deliveries_order
    ON projection_deliveries(created_at, delivery_id);
  CREATE INDEX IF NOT EXISTS deliveries_message
    ON projection_deliveries(message_id);
  CREATE INDEX IF NOT EXISTS deliveries_recipient
    ON projection_deliveries(recipient_agent_id);
  CREATE INDEX IF NOT EXISTS mailbox_messages_order
    ON projection_mailbox_messages(created_at, message_id);
  CREATE INDEX IF NOT EXISTS threads_agent
    ON projection_threads(agent_id, thread_id);
  CREATE INDEX IF NOT EXISTS thread_reads_member
    ON projection_thread_reads(member_id, thread_id);
  CREATE INDEX IF NOT EXISTS thread_summaries_thread_created
    ON projection_thread_summaries(thread_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS provider_sessions_thread_active
    ON projection_provider_sessions(thread_id, created_at DESC, last_event_sequence DESC)
    WHERE state = 'active';
`;

export const migration: OpenBotMigration = {
  version: 68,
  name: "hot-query-indexes",
  // Only creates indexes, so no foreign-key pause and no vacuum.
  up: (db) => db.exec(V68_HOT_QUERY_INDEXES_SQL),
};
