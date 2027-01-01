import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "./database/sqlite-transaction";
import type { PokebotsDatabase } from "./pokebots-database";

/** Stable, unambiguous identity for one item from one source of one routine. */
function heartbeatSourceItemKey(routineId: string, sourceId: string, itemId: string): string {
  return `heartbeat-item:${createHash("sha256")
    .update(JSON.stringify([routineId, sourceId, itemId]))
    .digest("hex")}`;
}

/** Owns durable source cursors and item admission. The caller owns the admitted work. */
export class HeartbeatSourceStore {
  constructor(private readonly database: PokebotsDatabase) {}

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

  /** Returns unacknowledged work in source order. Use each key for idempotent queue delivery. */
  pending(routineId: string, sourceId: string): { itemId: string; key: string }[] {
    const rows = this.database.connection
      .prepare(`SELECT event.command_id, json_extract(event.payload_json, '$.itemId') AS item_id
        FROM orchestration_events AS event
        WHERE event.aggregate_type = 'heartbeat-source' AND event.aggregate_id = ?
          AND event.event_type = 'heartbeat.item-admitted'
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_events AS receipt
            WHERE receipt.aggregate_type = 'heartbeat-item' AND receipt.aggregate_id = event.command_id
              AND receipt.event_type = 'heartbeat.item-delivered'
          )
        ORDER BY event.sequence`)
      .all(JSON.stringify([routineId, sourceId]));
    return rows.flatMap((row) =>
      typeof row.item_id === "string" && typeof row.command_id === "string"
        ? [{ itemId: row.item_id, key: row.command_id }]
        : [],
    );
  }

  acknowledge(key: string): void {
    this.database.dispatch(
      `heartbeat-delivered:${key}`,
      [{ aggregateType: "heartbeat-item", aggregateId: key, eventType: "heartbeat.item-delivered", payload: {} }],
      () => true,
    );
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
              aggregateType: "heartbeat-source",
              aggregateId: JSON.stringify([input.routineId, input.sourceId]),
              eventType: "heartbeat.item-admitted",
              payload: { itemId },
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
