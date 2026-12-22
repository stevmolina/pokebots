// A restart into an update can stop agent turns that still run. Main writes this mark just before such a
// restart, and the next start then continues the turns that it finds cut off. A crash or an ordinary
// quit writes no mark, so its turns stay interrupted. The write is synchronous because the process
// quits right after it.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { isMissingFileError } from "../backend/file-errors";

export const AGENT_RESUME_FILE = "agent-resume.json";

/** An older mark is from a restart that did not finish. The work is then no longer what the user waits for. */
const MAX_AGE_MS = 24 * 60 * 60_000;

export function writeAgentResume(path: string, now = new Date()): void {
  writeFileSync(path, JSON.stringify({ version: 1, at: now.toISOString() }));
}

export function clearAgentResume(path: string): void {
  rmSync(path, { force: true });
}

/**
 * Reads the mark and removes the file, so one restart continues the turns once. A turn that stops the
 * server at each start then does not run again with no end.
 */
export function takeAgentResume(path: string, log: (message: string) => void, now = Date.now()): boolean {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (!isMissingFileError(error)) log(`The agent resume mark could not be read: ${String(error)}`);
    return false;
  }
  try {
    clearAgentResume(path);
  } catch (error) {
    // A mark that stays would continue the turns at each start.
    log(`The agent resume mark could not be removed: ${String(error)}`);
    return false;
  }
  try {
    const parsed = JSON.parse(text);
    if (!isDynamicRecord(parsed) || parsed.version !== 1 || !isString(parsed.at)) return false;
    const age = now - new Date(parsed.at).getTime();
    return age <= MAX_AGE_MS;
  } catch {
    return false;
  }
}
