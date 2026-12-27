import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const recordSchema = z.object({ version: z.string(), installedAt: z.number().nullable() });

/**
 * When this host last started a new version, for the time between two automatic installs. An install
 * restarts the app, so the next start reads that the version changed. This covers each way to install:
 * the app, a Host Manager and a command on the server. Null before the first change that this file saw.
 */
export function recordUpdateInstall(
  path: string,
  version: string,
  log: (message: string) => void,
  now: number = Date.now(),
): number | null {
  let previous: z.infer<typeof recordSchema> | null = null;
  try {
    previous = recordSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    // No file yet, or a damaged one: the time of the last install is not known.
  }
  if (previous?.version === version) return previous.installedAt;
  const installedAt = previous ? now : null;
  try {
    writeFileSync(path, JSON.stringify({ version, installedAt }), { mode: 0o600 });
  } catch (error) {
    log(`Could not record the installed version: ${error instanceof Error ? error.message : String(error)}`);
  }
  return installedAt;
}
