import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

const COLUMNS = ["purpose", "parent_agent_id", "parent_thread_id"];

export const migration: OpenBotMigration = {
  version: 70,
  name: "agent-thread-purpose",
  up(db) {
    // No table rewrite. An existing thread has no recorded purpose, so it stays a visible chat.
    const existing = new Set(
      db
        .prepare("PRAGMA table_info(projection_agent_threads)")
        .all()
        .flatMap((column) => (isDynamicRecord(column) ? [column.name] : [])),
    );
    for (const column of COLUMNS)
      if (!existing.has(column)) db.exec(`ALTER TABLE projection_agent_threads ADD COLUMN ${column} TEXT`);
  },
};
