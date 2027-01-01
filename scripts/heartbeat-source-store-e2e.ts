// Run: bun scripts/heartbeat-source-store-e2e.ts
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { HeartbeatSourceStore } from "../src/backend/heartbeat-source-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";

const root = mkdtempSync(join(tmpdir(), "heartbeat-source-"));
const output = resolve(import.meta.dirname, "../.openbot-build/heartbeat-source-store-e2e");
const database = new PokebotsDatabase(root);
try {
  await runCauseEffect(database.initialize());
  database.connection.exec("CREATE TABLE admitted_items (id TEXT PRIMARY KEY)");
  const store = new HeartbeatSourceStore(database);
  const page = (expectedCheckpoint: string | null, checkpoint: string, itemIds: string[], fail = false) =>
    store.commitPage({
      routineId: "routine",
      sourceId: "source",
      expectedCheckpoint,
      checkpoint,
      itemIds,
      admit: (db, id) => {
        db.prepare("INSERT INTO admitted_items VALUES (?)").run(id);
        if (fail) throw new Error("admission failed");
      },
    });
  assert.deepEqual(page(null, "one", ["a", "b"]), { committed: true, admitted: 2 });
  assert.deepEqual(page(null, "stale", ["c"]), { committed: false, admitted: 0 });
  assert.throws(() => page("one", "two", ["c"], true));
  assert.equal(store.checkpoint("routine", "source"), "one");
  database.close();
  await runCauseEffect(database.initialize());
  assert.equal(store.checkpoint("routine", "source"), "one");
  assert.deepEqual(page("one", "two", ["b", "c"]), { committed: true, admitted: 1 });
  assert.equal(database.connection.prepare("SELECT count(*) AS count FROM admitted_items").get()?.count, 3);
  const [first, ...remaining] = store.pending("routine", "source");
  assert.ok(first);
  assert.equal(first.itemId, "a");
  assert.deepEqual(
    remaining.map(({ itemId }) => itemId),
    ["b", "c"],
  );
  store.acknowledge(first.key);
  store.acknowledge(first.key);
  database.close();
  await runCauseEffect(database.initialize());
  assert.deepEqual(store.pending("routine", "source"), remaining);
  assert.deepEqual(store.pending("routine", "other-source"), []);
  mkdirSync(output, { recursive: true });
  writeFileSync(
    join(output, "report.json"),
    JSON.stringify(
      {
        passed: true,
        cases: [
          "restart",
          "duplicate",
          "stale page",
          "rollback",
          "pending work",
          "durable acknowledgment",
          "source isolation",
        ],
      },
      null,
      2,
    ),
  );
} finally {
  database.close();
  rmSync(root, { recursive: true, force: true });
}
