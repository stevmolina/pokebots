// A restart into an update stops agent turns and background work that still run. Main writes this
// checkpoint just before such a restart, and the next start continues what it lists. A crash or an
// ordinary quit writes none, so its turns stay interrupted. The writes are synchronous because the
// process quits right after the first one.
//
// `version` stays 1: an older app after a rollback reads the file as its own mark and continues the
// cut turns. A mark from an older app has no `id` and no entries.

import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { isAgentProvider } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_RESUME_MAX_ATTEMPTS,
  type AgentResume,
  type CheckpointWork,
  type RestartEntry,
  type RestartThread,
  restartThreadKey,
} from "../backend/agent/restart-checkpoint";
import { isMissingFileError } from "../backend/file-errors";

export const AGENT_RESUME_FILE = "agent-resume.json";

/** An older checkpoint is from a restart that did not finish. The work is then no longer what the user waits for. */
const MAX_AGE_MS = 24 * 60 * 60_000;

interface Checkpoint {
  id: string;
  at: string;
  attempts: number;
  fresh: boolean;
  entries: RestartEntry[];
}

function save(path: string, checkpoint: Checkpoint): void {
  writeAtomically(path, JSON.stringify({ version: 1, ...checkpoint }));
}

function writeAtomically(path: string, text: string): void {
  const temporary = `${path}.tmp`;
  rmSync(temporary, { force: true });
  const file = openSync(temporary, "w", 0o600);
  try {
    writeSync(file, text);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(temporary, path);
}

function readText(path: string, log: (message: string) => void): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (!isMissingFileError(error)) log(`The agent resume checkpoint could not be read: ${String(error)}`);
    return null;
  }
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString);

function isWork(value: unknown): value is CheckpointWork {
  return (
    isDynamicRecord(value) &&
    (value.kind === "subagent" || value.kind === "command") &&
    isString(value.taskId) &&
    isString(value.title) &&
    (value.toolUseId === null || isString(value.toolUseId)) &&
    (value.turnId === null || isString(value.turnId))
  );
}

function isEntry(value: unknown): value is RestartEntry {
  return (
    isDynamicRecord(value) &&
    isString(value.id) &&
    isString(value.at) &&
    typeof value.attempts === "number" &&
    isString(value.agentId) &&
    isString(value.threadId) &&
    isString(value.provider) &&
    isAgentProvider(value.provider) &&
    (value.sessionId === null || isString(value.sessionId)) &&
    (value.turnId === null || isString(value.turnId)) &&
    isStringList(value.deliveryIds) &&
    Array.isArray(value.work) &&
    value.work.every(isWork)
  );
}

/** Null when the text is no checkpoint. A mark from an older app is one with no entries. */
function decode(text: string): Checkpoint | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isDynamicRecord(parsed) || parsed.version !== 1 || !isString(parsed.at)) return null;
  if (parsed.id === undefined) return { id: `v1-${parsed.at}`, at: parsed.at, attempts: 0, fresh: true, entries: [] };
  if (!isString(parsed.id) || typeof parsed.attempts !== "number" || !Array.isArray(parsed.entries)) return null;
  return {
    id: parsed.id,
    at: parsed.at,
    attempts: parsed.attempts,
    fresh: parsed.fresh === true,
    entries: parsed.entries.filter(isEntry),
  };
}

const isCurrent = (at: string, now: number) => now - new Date(at).getTime() <= MAX_AGE_MS;

/** The entries of a restart during a recovery join the ones that still wait, one for each chat. */
function mergeEntries(waiting: readonly RestartEntry[], added: readonly RestartEntry[]): RestartEntry[] {
  const entries = new Map(waiting.map((entry) => [restartThreadKey(entry), entry]));
  for (const entry of added) {
    const before = entries.get(restartThreadKey(entry));
    if (!before) {
      entries.set(restartThreadKey(entry), entry);
      continue;
    }
    const work = new Map([...before.work, ...entry.work].map((item) => [item.taskId, item]));
    entries.set(restartThreadKey(entry), {
      ...entry,
      attempts: before.attempts,
      deliveryIds: [...new Set([...before.deliveryIds, ...entry.deliveryIds])],
      work: [...work.values()],
      ...(before.background || entry.background ? { background: true as const } : {}),
    });
  }
  return [...entries.values()];
}

/** Writes the checkpoint. Call the result when the restart does not happen: it puts back what was there. */
export function writeAgentResume(path: string, threads: readonly RestartThread[] = [], now = new Date()): () => void {
  const previous = readText(path, () => {});
  const before = previous === null ? null : decode(previous);
  const id = crypto.randomUUID();
  const at = now.toISOString();
  save(path, {
    id,
    at,
    attempts: 0,
    fresh: true,
    entries: mergeEntries(
      before?.entries.filter((entry) => isCurrent(entry.at, now.getTime())) ?? [],
      threads.map((thread) => ({ ...thread, id: `${id}:${thread.threadId}`, at, attempts: 0 })),
    ),
  });
  return () => {
    if (previous === null) clearAgentResume(path);
    else writeAtomically(path, previous);
  };
}

export function clearAgentResume(path: string): void {
  rmSync(path, { force: true });
}

/**
 * Reads the checkpoint and counts this start. The file stays until each entry is settled, so a crash
 * during the recovery loses nothing. False when nothing continues.
 */
export function openAgentResume(path: string, log: (message: string) => void, now = Date.now()): AgentResume | false {
  const text = readText(path, log);
  if (text === null) return false;
  const stored = decode(text);
  const entries = stored?.entries.filter((entry) => isCurrent(entry.at, now)) ?? [];
  if (!stored || (!isCurrent(stored.at, now) && entries.length === 0)) {
    log(stored ? "The agent resume checkpoint is too old." : "The agent resume checkpoint is damaged.");
    try {
      clearAgentResume(path);
    } catch (error) {
      log(`The agent resume checkpoint could not be removed: ${String(error)}`);
    }
    return false;
  }
  const counted: Checkpoint = {
    ...stored,
    attempts: stored.attempts + 1,
    fresh: stored.fresh && isCurrent(stored.at, now),
    entries: entries.map((entry) => ({ ...entry, attempts: entry.attempts + 1 })),
  };
  try {
    save(path, counted);
  } catch (error) {
    // A start that is not counted could repeat with no end.
    log(`The agent resume checkpoint could not be updated: ${String(error)}`);
    return false;
  }
  // Read again for each change: a restart during the recovery adds entries to the file.
  const change = (update: (checkpoint: Checkpoint) => Checkpoint) => {
    try {
      const current = readText(path, log);
      const checkpoint = current === null ? null : decode(current);
      if (!checkpoint) return;
      const next = update(checkpoint);
      // A new checkpoint stays until a start has recovered it.
      if (next.entries.length === 0 && (!next.fresh || next.id === counted.id)) clearAgentResume(path);
      else save(path, next);
    } catch (error) {
      log(`The agent resume checkpoint could not be updated: ${String(error)}`);
    }
  };
  return {
    checkpointId: counted.id,
    at: counted.at,
    attempts: counted.attempts,
    fresh: counted.fresh,
    exhausted: counted.attempts > AGENT_RESUME_MAX_ATTEMPTS,
    entries: counted.entries,
    save: (next) =>
      change((checkpoint) =>
        checkpoint.id === counted.id ? { ...checkpoint, fresh: false, entries: [...next] } : checkpoint,
      ),
    settle: (ids) =>
      change((checkpoint) => ({
        ...checkpoint,
        entries: checkpoint.entries.filter((entry) => !ids.includes(entry.id)),
      })),
  };
}
