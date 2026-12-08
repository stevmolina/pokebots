import type { DatabaseSync } from "node:sqlite";
import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

// Migration 66. The runtime a side thread picked for itself, added with no default: no rebuild, no data
// change, and every existing thread gets null, which is a thread that uses its agent's runtime, as it did.
const V66_AGENT_THREAD_RUNTIME_COLUMNS_SQL = ["provider TEXT", "model TEXT", "reasoning_effort TEXT"] as const;

// Migration 66 lets a side thread run on its own provider, model and reasoning effort.
function addAgentThreadRuntime(db: DatabaseSync): void {
  // A development profile that ran this version before it shipped has the columns already.
  const columns = db.prepare("PRAGMA table_info(projection_agent_threads)").all();
  for (const column of V66_AGENT_THREAD_RUNTIME_COLUMNS_SQL) {
    const name = column.slice(0, column.indexOf(" "));
    if (columns.some((existing) => isDynamicRecord(existing) && existing.name === name)) continue;
    db.exec(`ALTER TABLE projection_agent_threads ADD COLUMN ${column}`);
  }
}

export const migration: OpenBotMigration = {
  version: 66,
  name: "agent-thread-runtime",
  // Adds three columns with no default: no rebuild, so no foreign-key pause and no vacuum. Every existing
  // thread gets null, which is a thread that follows its agent's provider, model and effort, as before.
  up: addAgentThreadRuntime,
};
