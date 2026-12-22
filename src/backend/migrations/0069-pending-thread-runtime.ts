import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

export const migration: OpenBotMigration = {
  version: 69,
  name: "pending-thread-runtime",
  up(db) {
    // No table rewrite. Existing threads have no pending change.
    const columns = db.prepare("PRAGMA table_info(projection_agent_threads)").all();
    if (columns.some((column) => isDynamicRecord(column) && column.name === "pending_runtime")) return;
    db.exec("ALTER TABLE projection_agent_threads ADD COLUMN pending_runtime TEXT");
  },
};
