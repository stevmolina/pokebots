import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

// A separate, opt-in database. The exclusive lock also excludes a second listener on this root.
// One row is one atomic transition, including the transcript or frozen transfer package.
export class PeerStorage {
  readonly #db: DatabaseSync;
  constructor(root: string, machine: string) {
    this.#db = new DatabaseSync(join(root, "independent.db"));
    try {
      this.#db.exec(
        "PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
      );
      this.#db.prepare("INSERT OR IGNORE INTO records VALUES('machine',?)").run(JSON.stringify(machine));
      if (this.read("machine") !== machine) throw new Error("Machine identity changed");
    } catch (error) {
      this.close();
      throw error;
    }
  }
  read(key: string): unknown {
    const row = this.#db.prepare("SELECT value FROM records WHERE key=?").get(key);
    return row ? JSON.parse(z.string().parse(row.value)) : undefined;
  }
  write(key: string, value: unknown) {
    this.#db.prepare("INSERT OR REPLACE INTO records VALUES(?,?)").run(key, JSON.stringify(value));
  }
  // A staged snapshot cannot be listed or executed. The native store must have
  // committed its read-only marker before this single SQLite statement runs.
  activate(id: string) {
    this.#db.prepare("UPDATE records SET key=? WHERE key=?").run("thread:" + id, "stage:" + id);
  }
  // Only return origins that have an activated record. Keep native task IDs
  // local to the publishing server, including after a round trip.
  origins() {
    return this.#db
      .prepare(`SELECT source.value AS origin FROM records source
      JOIN records active ON active.key = 'thread:' || substr(source.key, 8)
      WHERE source.key LIKE 'source:%'`)
      .all()
      .map((row) => z.json().parse(JSON.parse(z.string().parse(row.origin))));
  }
  threads() {
    return this.#db
      .prepare("SELECT json_extract(value,'$.info') AS info FROM records WHERE key LIKE 'thread:%'")
      .all()
      .map((row) => z.json().parse(JSON.parse(z.string().parse(row.info))));
  }
  close() {
    this.#db.close();
  }
}
