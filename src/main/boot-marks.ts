/**
 * The times of each part of a start, for the install record of a server update
 * (`docker/vps-update/openbot-vps-update`, `docker/instances/openbot-instance`).
 *
 * The file is one line of JSON with integers only: the start of the process as epoch milliseconds, and
 * each mark as milliseconds after it. It has no user data. The update script reads it from the
 * container after an install, so the format is a contract between the app and the script. At the next
 * start the file moves to the previous file, which then also has the time of the first agent list.
 */

import { renameSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const BOOT_MARKS_FILE = "pokebots-boot-marks.json";
export const PREVIOUS_BOOT_MARKS_FILE = "pokebots-boot-marks.previous.json";

/** The name in the file, and the `performance` mark that it comes from. */
const MARKS = [
  ["ready", "openbot:when-ready"],
  ["database", "openbot:services.store"],
  ["browser", "openbot:services.browser"],
  ["services", "openbot:services-built"],
  ["online", "openbot:online"],
  ["firstAgentList", "openbot:first-agent-list"],
] as const;

export type BootEvent = "online" | "first-agent-list";

let target: { path: string; log: (line: string) => void } | null = null;
let writes: Promise<void> = Promise.resolve();

/** Call it once, only in the process that holds the single-instance lock. */
export function configureBootMarks(userDataPath: string, log: (line: string) => void): void {
  target = { path: join(userDataPath, BOOT_MARKS_FILE), log };
  try {
    renameSync(target.path, join(dirname(target.path), PREVIOUS_BOOT_MARKS_FILE));
  } catch {
    // The first start with marks has no file.
  }
}

/** Records the first time of an event, and writes the file. Later calls do nothing. */
export function markBoot(event: BootEvent): void {
  if (!target || performance.getEntriesByName(`openbot:${event}`, "mark").length > 0) return;
  performance.mark(`openbot:${event}`);
  const line = bootMarksLine();
  if (event === "online") target.log(`Boot marks: ${line}`);
  writeBootMarks();
}

function bootMarksLine(): string {
  const marks: Record<string, number> = { processStartedAt: Math.round(performance.timeOrigin) };
  for (const [key, name] of MARKS) {
    const entry = performance.getEntriesByName(name, "mark")[0];
    if (entry) marks[key] = Math.round(entry.startTime);
  }
  return JSON.stringify(marks);
}

/** Never blocks and never fails: the marks are a measurement only. */
export function writeBootMarks(): void {
  if (!target) return;
  const { path } = target;
  const line = bootMarksLine();
  writes = writes
    .then(async () => {
      await writeFile(`${path}.new`, `${line}\n`, { mode: 0o600 });
      await rename(`${path}.new`, path);
    })
    .catch(() => undefined);
}
