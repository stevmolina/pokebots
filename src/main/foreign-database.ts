// Reads the database of another install, such as the official OpenBot app's, and writes nothing
// beside it. A plain read-only open of a WAL database makes `-shm` and `-wal` files in its folder.

import { copyFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

/** Throws when the database cannot be read. */
export function readForeignDatabase<T>(path: string, read: (database: DatabaseSync) => T): T {
  if (!hasContent(`${path}-wal`)) {
    const url = pathToFileURL(path);
    // The file is complete without a log, so SQLite needs no lock and no side file.
    url.searchParams.set("immutable", "1");
    return readAndClose(new DatabaseSync(url, { readOnly: true }), read);
  }
  // The app runs, or stopped without a clean close: rows are in the log. Read a copy of both.
  const folder = mkdtempSync(join(tmpdir(), "pokebots-read-"));
  try {
    const copy = join(folder, "copy.db");
    copyFileSync(path, copy);
    copyFileSync(`${path}-wal`, `${copy}-wal`);
    return readAndClose(new DatabaseSync(copy), read);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function readAndClose<T>(database: DatabaseSync, read: (database: DatabaseSync) => T): T {
  try {
    return read(database);
  } finally {
    database.close();
  }
}

function hasContent(path: string): boolean {
  try {
    return statSync(path).size > 0;
  } catch {
    return false;
  }
}
