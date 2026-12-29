/**
 * The private files of one broker: the folder, the lock that permits one broker per folder, the
 * socket and the endpoint file with the token. A file that another user can write here would give
 * that user the agents, so each folder is checked for its owner and mode before use.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** `sun_path` holds 104 bytes on macOS, with the final zero. */
const SOCKET_PATH_LIMIT_BYTES = 103;

export interface RunnerFiles {
  readonly socketPath: string;
  readonly token: string;
  /** Writes `runner.json`, which tells a host where the socket is. Call it when the socket listens. */
  publish(details: { pid: number; build: string; protocol: number; startedAt?: number }): void;
  /** Closes the socket to other users. */
  protectSocket(): void;
  remove(): void;
}

function requirePrivateDir(dir: string): void {
  const stats = lstatSync(dir);
  if (!stats.isDirectory() || stats.uid !== process.getuid?.()) {
    throw new Error(`The runner folder is not a folder of this user: ${dir}`);
  }
  if ((stats.mode & 0o077) === 0) return;
  chmodSync(dir, 0o700);
}

/** Null when another broker holds the lock. The operating system frees it when the process ends. */
function lock(dir: string, name: string): DatabaseSync | null {
  const path = join(dir, `${name}.lock`);
  const database = new DatabaseSync(path);
  try {
    database.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
  } catch {
    database.close();
    return null;
  }
  chmodSync(path, 0o600);
  return database;
}

/** Compares a token in the same time for each wrong value. */
export function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** `name` names the files, for a second broker such as the team WebRTC bridge process. */
export function openRunnerFiles(dir: string, name = "runner"): RunnerFiles | null {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  requirePrivateDir(dir);
  const held = lock(dir, name);
  if (!held) return null;

  let socketDir: string | null = null;
  let socketPath = join(dir, `${name}.sock`);
  if (Buffer.byteLength(socketPath) > SOCKET_PATH_LIMIT_BYTES) {
    // A new folder with a random name: no other user can make it first.
    socketDir = mkdtempSync(`/tmp/pokebots-${name}-`);
    requirePrivateDir(socketDir);
    socketPath = join(socketDir, `${name}.sock`);
  }
  // The lock shows that no broker listens on a socket that is still there.
  rmSync(socketPath, { force: true });

  const endpoint = join(dir, `${name}.json`);
  // So the file always names the holder of the lock, or a broker that ended.
  rmSync(endpoint, { force: true });
  const token = randomBytes(32).toString("hex");
  return {
    socketPath,
    token,
    publish(details) {
      const next = `${endpoint}.tmp`;
      rmSync(next, { force: true });
      writeFileSync(next, JSON.stringify({ ...details, socket: socketPath, token }), { mode: 0o600, flag: "wx" });
      renameSync(next, endpoint);
    },
    protectSocket() {
      chmodSync(socketPath, 0o600);
    },
    remove() {
      rmSync(endpoint, { force: true });
      rmSync(socketPath, { force: true });
      if (socketDir) rmSync(socketDir, { recursive: true, force: true });
      held.close();
    },
  };
}
