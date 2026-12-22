import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 69,
  name: "pending-thread-runtime",
  up(db) {
    // No table rewrite. Existing threads have no pending change.
    db.exec("ALTER TABLE projection_agent_threads ADD COLUMN pending_runtime TEXT");
  },
};
