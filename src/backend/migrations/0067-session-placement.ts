import type { DatabaseSync } from "node:sqlite";
import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

// Migration 67. The machine that runs a session, added with no default: no rebuild, no data change, and
// every existing session gets null, which is a session that runs on the home server, as it did.
const V67_SESSION_PLACEMENT_TABLES = ["projection_agent_threads", "projection_agents"] as const;

// Migration 67 lets one session run its agent process on another machine (a runner).
function addSessionPlacement(db: DatabaseSync): void {
  for (const table of V67_SESSION_PLACEMENT_TABLES) {
    // A development profile that ran this version before it shipped has the column already.
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (columns.some((existing) => isDynamicRecord(existing) && existing.name === "run_on")) continue;
    db.exec(`ALTER TABLE ${table} ADD COLUMN run_on TEXT`);
  }
}

export const migration: OpenBotMigration = {
  version: 67,
  name: "session-placement",
  // Adds one column with no default to each of two tables: no rebuild, so no foreign-key pause and no
  // vacuum. Every existing session gets null, which is a session on the home server, as before.
  up: addSessionPlacement,
};
