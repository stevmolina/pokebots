import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isHeldTargetError, type VersionedJsonFile } from "./atomic-json-file";

/** The waits before each new rename while Windows holds the target file (see `atomic-json-file.ts`). */
const HELD_TARGET_WAITS_MS: readonly number[] = [10, 50, 100];

/**
 * Replaces `path` with `value` before it returns, readable only by the user. Use it only when the caller
 * must not continue before the change survives a power loss; other stores use `writeJsonFileAtomically`.
 */
export function writeJsonFileDurablySync<Content extends VersionedJsonFile | Record<string, string>>(
  path: string,
  value: Content,
): void {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const descriptor = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(descriptor, JSON.stringify(value));
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameHeld(temporary, path);
  } catch (cause) {
    rmSync(temporary, { force: true });
    throw cause;
  }
  // Windows cannot open a directory for a flush.
  if (process.platform === "win32") return;
  const directory = openSync(dirname(path), "r");
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

function renameHeld(from: string, to: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (cause) {
      const wait = HELD_TARGET_WAITS_MS[attempt];
      if (wait === undefined || !isHeldTargetError(cause)) throw cause;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}
