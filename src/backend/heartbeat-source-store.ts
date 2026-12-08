import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "./database/sqlite-transaction";
import type { OpenBotDatabase } from "./openbot-database";

/** Stable, unambiguous identity for one item from one source of one routine. */
export function heartbeatSourceItemKey(routineId: string, sourceId: string, itemId: string): string {
  return `heartbeat-item:${createHash("sha256")
    .update(JSON.stringify([routineId, sourceId, itemId]))
    .digest("hex")}`;
}

/** Owns durable source cursors and item admission. The caller owns the admitted work. */
export class HeartbeatSourceStore {
  constructor(private readonly database: OpenBotDatabase) {}

  checkpoint(routineId: string, sourceId: string): string | null {
    const row = this.database.connection
      .prepare(`SELECT payload_json FROM orchestration_events
        WHERE aggregate_type = 'heartbeat-source' AND aggregate_id = ?
        ORDER BY sequence DESC LIMIT 1`)
      .get(JSON.stringify([routineId, sourceId]));
    if (!row || typeof row.payload_json !== "string") return null;
    const payload: { checkpoint: string | null } = JSON.parse(row.payload_json);
    return payload.checkpoint;
  }

  /** Atomically admit each new item, write its work, and advance the cursor. A stale page is rejected. */
  commitPage(input: {
    routineId: string;
    sourceId: string;
    expectedCheckpoint: string | null;
    checkpoint: string | null;
    itemIds: string[];
    admit: (db: DatabaseSync, itemId: string, key: string) => void;
  }): { committed: boolean; admitted: number } {
    return withTransaction(this.database.connection, () => {
      if (this.checkpoint(input.routineId, input.sourceId) !== input.expectedCheckpoint) {
        return { committed: false, admitted: 0 };
      }
      let admitted = 0;
      for (const itemId of input.itemIds) {
        const key = heartbeatSourceItemKey(input.routineId, input.sourceId, itemId);
        if (this.database.commandResult(key) !== undefined) continue;
        this.database.dispatch(
          key,
          [
            {
              aggregateType: "heartbeat-item",
              aggregateId: key,
              eventType: "heartbeat.item-admitted",
              payload: {},
            },
          ],
          (db) => {
            input.admit(db, itemId, key);
            return true;
          },
        );
        admitted++;
      }
      this.database.dispatch(
        `heartbeat-checkpoint:${randomUUID()}`,
        [
          {
            aggregateType: "heartbeat-source",
            aggregateId: JSON.stringify([input.routineId, input.sourceId]),
            eventType: "heartbeat.checkpoint-advanced",
            payload: { checkpoint: input.checkpoint },
          },
        ],
        () => true,
      );
      return { committed: true, admitted };
    });
  }
}
