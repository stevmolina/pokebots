import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ConnectionLogRecordInput } from "@pokebots/contracts/ipc";

const MAX_BYTES = 1024 * 1024;
let queue: Promise<void> = Promise.resolve();

/** Append one record as NDJSON under `<userData>/logs/remote/`, rotating at 1 MB to one old copy. */
export function appendConnectionLog(userData: string, record: ConnectionLogRecordInput): Promise<void> {
  const directory = join(userData, "logs", "remote");
  const path = join(directory, "connections.ndjson");
  const line = `${JSON.stringify(record)}\n`;
  queue = queue
    .then(async () => {
      await mkdir(directory, { recursive: true });
      try {
        if ((await stat(path)).size >= MAX_BYTES) await rename(path, `${path}.1`);
      } catch {
        // No file yet, or rotation failed: the append below still runs.
      }
      await appendFile(path, line, { encoding: "utf8", mode: 0o600 });
    })
    .catch(() => undefined);
  return queue;
}
