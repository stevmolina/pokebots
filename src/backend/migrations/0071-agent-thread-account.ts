import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

export const migration: OpenBotMigration = {
  version: 71,
  name: "agent-thread-account",
  up(db) {
    // No table rewrite. An existing thread has no account of its own, so it runs on the account it ran on.
    const columns = db.prepare("PRAGMA table_info(projection_agent_threads)").all();
    if (columns.some((column) => isDynamicRecord(column) && column.name === "provider_account_id")) return;
    db.exec("ALTER TABLE projection_agent_threads ADD COLUMN provider_account_id TEXT");
  },
};
