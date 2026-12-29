// A restart into an update stops agent turns and background work that still run. Main writes this
// checkpoint just before such a restart, and the next start continues what it lists. An ordinary quit
// writes none, so its turns stay interrupted. The writes are synchronous because the process quits right
// after the first one.
//
// A crash or a kill gives no time to write. So `RunningWorkFile` writes the same list while the app runs,
// to another file, and an ordinary quit deletes that file. When the next start finds it, the app did not
// quit, and `openAgentResumeAfterStop` makes the list a checkpoint.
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
export const AGENT_RUNNING_FILE = "agent-running.json";

/** An older checkpoint is from a restart that did not finish. The work is then no longer what the user waits for. */
const MAX_AGE_MS = 24 * 60 * 60_000;

interface Checkpoint {
  id: string;
  at: string;
  attempts: number;
  fresh: boolean;
  crashed?: true;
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

function isThread(value: unknown): value is RestartThread {
  return (
    isDynamicRecord(value) &&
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

function isEntry(value: unknown): value is RestartEntry {
  return (
    isDynamicRecord(value) &&
    isString(value.id) &&
    isString(value.at) &&
    typeof value.attempts === "number" &&
    isThread(value)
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
    ...(parsed.crashed === true ? { crashed: true as const } : {}),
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
      attempts: Math.max(before.attempts, entry.attempts),
      deliveryIds: [...new Set([...before.deliveryIds, ...entry.deliveryIds])],
      work: [...work.values()],
      ...(before.background || entry.background ? { background: true as const } : {}),
    });
  }
  return [...entries.values()];
}

/**
 * Writes the checkpoint. Call the result when the restart does not happen: it puts back what was there.
 * `crash`: the previous app did not quit. `attempts` counts how often a crash already continued each chat.
 */
export function writeAgentResume(
  path: string,
  threads: readonly RestartThread[] = [],
  now = new Date(),
  crash?: { attempts: ReadonlyMap<string, number> },
): () => void {
  const previous = readText(path, () => {});
  const before = previous === null ? null : decode(previous);
  const id = crypto.randomUUID();
  const at = now.toISOString();
  save(path, {
    id,
    at,
    attempts: 0,
    fresh: true,
    ...(crash ? { crashed: true as const } : {}),
    entries: mergeEntries(
      before?.entries.filter((entry) => isCurrent(entry.at, now.getTime())) ?? [],
      threads.map((thread) => ({
        ...thread,
        id: `${id}:${thread.threadId}`,
        at,
        attempts: crash?.attempts.get(restartThreadKey(thread)) ?? 0,
        ...(crash ? { crashed: true as const } : {}),
      })),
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
    ...(counted.crashed ? { crashed: true as const } : {}),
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

/** How often a crash continued one chat, and since when. */
interface CrashCount {
  key: string;
  count: number;
  since: string;
}

interface RunningWork {
  at: string;
  threads: RestartThread[];
  counts: CrashCount[];
}

const isCrashCount = (value: unknown): value is CrashCount =>
  isDynamicRecord(value) && isString(value.key) && typeof value.count === "number" && isString(value.since);

function decodeRunningWork(text: string): RunningWork | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isDynamicRecord(parsed) || parsed.version !== 1 || !isString(parsed.at)) return null;
  if (!Array.isArray(parsed.threads) || !Array.isArray(parsed.counts)) return null;
  return {
    at: parsed.at,
    threads: parsed.threads.filter(isThread),
    counts: parsed.counts.filter(isCrashCount),
  };
}

/**
 * The checkpoint of the last stop. After a crash or a kill, it is what `RunningWorkFile` wrote last. A chat
 * that a crash cuts again and again continues at most `AGENT_RESUME_MAX_ATTEMPTS` times in a day.
 */
export function openAgentResumeAfterStop(
  resumePath: string,
  running: RunningWorkFile,
  log: (message: string) => void,
  now = Date.now(),
): AgentResume | false {
  const work = running.takeCrash(log, now);
  if (work && isCurrent(work.at, now)) {
    try {
      const attempts = new Map(work.counts.map(({ key, count }) => [key, count]));
      writeAgentResume(resumePath, work.threads, new Date(work.at), { attempts });
      log(`The app did not quit the last time: ${work.threads.length} chats had work.`);
    } catch (error) {
      log(`The work of the last run could not become a checkpoint: ${String(error)}`);
    }
  }
  // From here a crash finds the checkpoint above, and this file with no work of the last run.
  running.begin();
  const resume = openAgentResume(resumePath, log, now);
  if (resume === false || !resume.crashed) return resume;
  return {
    ...resume,
    save: (entries) => {
      resume.save(entries);
      running.count(entries, now);
    },
  };
}

/** Keeps what the agents run now in a file, so the next start knows it also after a crash. */
export class RunningWorkFile {
  readonly #path: string;
  readonly #log: (message: string) => void;
  readonly #everyMs: number;
  #counts: CrashCount[] = [];
  #snapshot: (() => readonly RestartThread[]) | null = null;
  #timer: NodeJS.Timeout | null = null;
  #written: string | null = null;
  /** This run has begun or quit, so the file says nothing about the last run. */
  #begun = false;
  #quit = false;

  constructor(path: string, log: (message: string) => void, everyMs = 1_000) {
    this.#path = path;
    this.#log = log;
    this.#everyMs = everyMs;
  }

  /** What the previous app ran, when it did not quit. The file stays until `begin` replaces it. */
  takeCrash(log: (message: string) => void, now: number): RunningWork | null {
    // A start that failed is tried again in the same process.
    if (this.#begun) return null;
    const text = readText(this.#path, log);
    if (text === null) return null;
    const work = decodeRunningWork(text);
    if (!work) log("The list of running work is damaged.");
    this.#counts = work?.counts.filter(({ since }) => isCurrent(since, now)) ?? [];
    return work && { ...work, counts: this.#counts };
  }

  /** Counts one more continuation of each of these chats. */
  count(entries: readonly RestartEntry[], now: number): void {
    for (const entry of entries) {
      const key = restartThreadKey(entry);
      const known = this.#counts.find((count) => count.key === key);
      if (known) known.count = Math.max(known.count + 1, entry.attempts);
      else this.#counts.push({ key, count: entry.attempts, since: new Date(now).toISOString() });
    }
  }

  /** The app starts. The database knows the turns that begin before `start`. */
  begin(): void {
    this.#begun = true;
    this.#snapshot = () => [];
    this.write();
  }

  /** Writes now, and then each time that the work changes. */
  start(snapshot: () => readonly RestartThread[]): void {
    if (this.#quit) return;
    this.#snapshot = snapshot;
    this.write();
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = setInterval(() => this.write(), this.#everyMs);
    this.#timer.unref();
  }

  write(): void {
    if (!this.#snapshot || this.#quit) return;
    try {
      const work = { threads: this.#snapshot(), counts: this.#counts };
      const text = JSON.stringify(work);
      if (text === this.#written) return;
      writeAtomically(this.#path, JSON.stringify({ version: 1, at: new Date().toISOString(), ...work }));
      this.#written = text;
    } catch (error) {
      this.#log(`The list of running work could not be written: ${String(error)}`);
    }
  }

  /** The app quits: the turns that it stops from here do not continue, unless it is for an update. */
  quit(): void {
    this.#quit = true;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#snapshot = null;
    try {
      rmSync(this.#path, { force: true });
    } catch (error) {
      this.#log(`The list of running work could not be removed: ${String(error)}`);
    }
  }
}
