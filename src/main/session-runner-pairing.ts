// The home side of runner pairing: one-time codes, runner tokens, revoke, dial-out.
//
// Whoever holds the home data dir is admin: the home CLI issues codes and revokes runners by
// opening the same store dir the server uses, with no HTTP admin route. Only hashes reach the
// disk; the code and the token are shown once each. A code is consumed atomically (tmp file
// plus rename wins once), expires after 15 minutes, and binds the trust that the issue call
// named. Trust never changes after: revoke the runner and pair it again.
//
// No Electron import: scripts and tests load this file.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, open, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import type { SessionRunnerCallEvent } from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  RUNNER_TOKEN_PREFIX,
  type RunnerMachineKind,
  type RunnerTrust,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";

const logger = createPokebotsLogger("session-runner-pairing");

/** The default name of the store dir under the home data dir. */
export const RUNNER_PAIRING_DIR_NAME = "session-runners";
/** How long an issued code stays consumable. */
const RUNNER_PAIRING_CODE_TTL_MS = 15 * 60_000;
const PAIR_ATTEMPT_WINDOW_MS = 10 * 60_000;
/** The code alphabet: no 0/O, 1/I/L, so a code read over the phone still parses. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type RunnerPairingErrorCode = "invalid" | "expired" | "consumed" | "duplicate" | "invalid-runner" | "limited";

export class RunnerPairingError extends Error {
  readonly code: RunnerPairingErrorCode;
  constructor(code: RunnerPairingErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface PairedRunner {
  readonly runnerId: string;
  readonly name: string;
  readonly kind: RunnerMachineKind;
  readonly trust: RunnerTrust;
  readonly memberId: string;
  readonly createdAt: number;
}

interface StoredCode {
  readonly codeHash: string;
  readonly trust: RunnerTrust;
  readonly createdAt: number;
  readonly expiresAt: number;
}

interface StoredRunner extends PairedRunner {
  readonly tokenHash: string;
}

interface StoreFile {
  readonly version: 1;
  readonly codes: StoredCode[];
  readonly runners: StoredRunner[];
  readonly revoked: { readonly runnerId: string; readonly revokedAt: number }[];
}

const EMPTY_VERSION: StoreFile["version"] = 1;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function safeEqualHex(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function makeCode(): string {
  const bytes = randomBytes(8);
  let code = "";
  for (const byte of bytes) code += CODE_ALPHABET[byte === undefined ? 0 : byte % CODE_ALPHABET.length];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function makeToken(): string {
  return `${RUNNER_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

function isKind(value: unknown): value is RunnerMachineKind {
  return value === "server" || value === "desktop";
}

function isTrust(value: unknown): value is RunnerTrust {
  return value === "strict" || value === "owner-server";
}

function isValidRunnerId(value: unknown): value is string {
  if (!isString(value)) return false;
  if (value.length === 0 || value.length > 128) return false;
  if (value.toLowerCase() === "home") return false;
  if (value.includes("/") || value.includes("\\") || value.includes(":") || value.includes("..")) return false;
  if (/\s/.test(value)) return false;
  return /^[A-Za-z0-9_-]+$/.test(value);
}

function isValidMemberId(value: unknown): value is string {
  return isValidRunnerId(value);
}

function freshEmptyFile(): StoreFile {
  return { version: EMPTY_VERSION, codes: [], runners: [], revoked: [] };
}

/** Serializes read-modify-write across processes. Contention fails closed. */
async function withPairingLock<T>(dir: string, work: () => Promise<T>): Promise<T> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lockPath = join(dir, "pairing.lock");
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    try {
      handle = await open(lockPath, "wx", 0o600);
    } catch {
      throw new RunnerPairingError("limited", "The pairing store is busy. Try again.");
    }
    return await work();
  } finally {
    if (handle) {
      await handle.close().catch(() => undefined);
      await unlink(lockPath);
    }
  }
}

/** In-process queue so two stores in one process serialize instead of contending. */
let pairingQueue: Promise<void> = Promise.resolve();

async function withSerializedPairing<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const previous = pairingQueue;
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  pairingQueue = current;
  await previous;
  try {
    return await withPairingLock(dir, work);
  } finally {
    release();
  }
}

function readStoreFile(path: string): StoreFile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isDynamicRecord(error) && error.code === "ENOENT") return freshEmptyFile();
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new RunnerPairingError("invalid", "The pairing store is corrupt.");
  }
  if (!isDynamicRecord(raw)) throw new RunnerPairingError("invalid", "The pairing store is corrupt.");
  const file = raw;
  const codes: StoredCode[] = Array.isArray(file.codes)
    ? file.codes.flatMap((entry): StoredCode[] => {
        if (!isDynamicRecord(entry)) return [];
        const code = entry;
        if (!isString(code.codeHash) || !isTrust(code.trust)) return [];
        if (typeof code.createdAt !== "number" || typeof code.expiresAt !== "number") return [];
        return [{ codeHash: code.codeHash, trust: code.trust, createdAt: code.createdAt, expiresAt: code.expiresAt }];
      })
    : [];
  const runners: StoredRunner[] = Array.isArray(file.runners)
    ? file.runners.flatMap((entry): StoredRunner[] => {
        if (!isDynamicRecord(entry)) return [];
        const runner = entry;
        if (
          !isValidRunnerId(runner.runnerId) ||
          !isString(runner.tokenHash) ||
          !isString(runner.name) ||
          !isKind(runner.kind) ||
          !isTrust(runner.trust) ||
          !isValidMemberId(runner.memberId) ||
          typeof runner.createdAt !== "number"
        )
          return [];
        return [
          {
            runnerId: runner.runnerId,
            tokenHash: runner.tokenHash,
            name: runner.name,
            kind: runner.kind,
            trust: runner.trust,
            memberId: runner.memberId,
            createdAt: runner.createdAt,
          },
        ];
      })
    : [];
  const revoked = Array.isArray(file.revoked)
    ? file.revoked.flatMap((entry): { runnerId: string; revokedAt: number }[] => {
        if (!isDynamicRecord(entry)) return [];
        const record = entry;
        if (!isString(record.runnerId) || typeof record.revokedAt !== "number") return [];
        return [{ runnerId: record.runnerId, revokedAt: record.revokedAt }];
      })
    : [];
  if (
    file.version !== 1 ||
    !Array.isArray(file.codes) ||
    !Array.isArray(file.runners) ||
    !Array.isArray(file.revoked) ||
    codes.length !== file.codes.length ||
    runners.length !== file.runners.length ||
    revoked.length !== file.revoked.length
  )
    throw new RunnerPairingError("invalid", "The pairing store is corrupt.");
  return { version: 1, codes, runners, revoked };
}

/**
 * The pairing store: one-time codes, token hashes, and the revoke list. Open it from the dir,
 * so the home CLI works on the same files with the server stopped. Every read goes to the
 * disk, so revoke and re-pair take effect on the next call without a restart.
 */
export class RunnerPairingStore {
  readonly #dir: string;
  readonly #path: string;
  readonly #now: () => number;
  /** Wrong codes overall, so codes cannot be guessed one after another. Bounded single counter. */
  #failed = { count: 0, firstAt: 0 };
  /** Past this many wrong codes overall, every consume answers `limited` for a while. */
  static readonly GLOBAL_ATTEMPT_LIMIT = 20;

  constructor(dir: string, now: () => number = Date.now) {
    this.#dir = dir;
    this.#path = join(dir, "pairing.json");
    this.#now = now;
  }

  get dir(): string {
    return this.#dir;
  }

  /** Issues a one-time code. The plaintext is returned once; only its hash is kept. */
  async issuePairingCode(options: { trust?: RunnerTrust; ttlMs?: number } = {}): Promise<string> {
    const trust = options.trust ?? "strict";
    if (!isTrust(trust)) throw new RunnerPairingError("invalid-runner", "Unknown runner trust.");
    const now = this.#now();
    const code = makeCode();
    await withSerializedPairing(this.#dir, async (): Promise<void> => {
      const file = this.#read();
      const kept = file.codes.filter((entry) => entry.expiresAt > now);
      kept.push({
        codeHash: sha256Hex(code),
        trust,
        createdAt: now,
        expiresAt: now + (options.ttlMs ?? RUNNER_PAIRING_CODE_TTL_MS),
      });
      await this.#write({ ...file, codes: kept });
    });
    return code;
  }

  /**
   * Trades a code for a token, consuming the code. Issue, consume and revoke serialize on a
   * private lock file (`wx` create, fail closed on contention), so a CLI and the home cannot
   * double-consume one code. The second of two racing consumes finds no code left.
   */
  async consumePairingCode(input: {
    code: string;
    runnerId: string;
    name: string;
    kind: RunnerMachineKind;
    memberId: string;
  }): Promise<{ token: string; runnerId: string }> {
    const { runnerId, memberId } = input;
    if (!isValidRunnerId(runnerId) || !isValidMemberId(memberId))
      throw new RunnerPairingError("invalid-runner", "The runner id is invalid.");
    if (!isKind(input.kind)) throw new RunnerPairingError("invalid-runner", "The machine kind is invalid.");
    if (!isString(input.code) || !input.code.trim())
      throw new RunnerPairingError("consumed", "The pairing code is invalid or already used.");
    if (!isString(input.name)) throw new RunnerPairingError("invalid-runner", "The runner name is invalid.");
    const name = input.name.slice(0, 64);
    const now = this.#now();
    if (now - this.#failed.firstAt > PAIR_ATTEMPT_WINDOW_MS) this.#failed = { count: 0, firstAt: now };
    if (this.#failed.count >= RunnerPairingStore.GLOBAL_ATTEMPT_LIMIT)
      throw new RunnerPairingError("limited", "Too many wrong codes. Wait and try again.");
    const codeHash = sha256Hex(input.code.trim().toUpperCase());
    const token = makeToken();
    try {
      await withSerializedPairing(this.#dir, async (): Promise<void> => {
        const file = this.#read();
        const codes = file.codes.filter((entry) => entry.expiresAt > now);
        const code = codes.find((entry) => safeEqualHex(entry.codeHash, codeHash));
        const live = file.runners.find((entry) => entry.runnerId === runnerId);
        const revoked = file.revoked.some((entry) => entry.runnerId === runnerId);
        if (revoked || live)
          throw new RunnerPairingError("duplicate", "This runner is already paired. Revoke it first to pair again.");
        if (!code) {
          const expired = file.codes.some((entry) => safeEqualHex(entry.codeHash, codeHash));
          if (expired) {
            if (file.codes.length !== codes.length) await this.#write({ ...file, codes });
            throw new RunnerPairingError("expired", "The pairing code expired. Issue a new one.");
          }
          throw new RunnerPairingError("consumed", "The pairing code is invalid or already used.");
        }
        const runners = [
          ...file.runners,
          {
            runnerId,
            tokenHash: sha256Hex(token),
            name,
            kind: input.kind,
            trust: code.trust,
            memberId,
            createdAt: now,
          },
        ];
        await this.#write({ ...file, codes: codes.filter((entry) => entry !== code), runners });
      });
    } catch (error) {
      if (error instanceof RunnerPairingError && (error.code === "consumed" || error.code === "expired"))
        this.#noteGlobalFailure(now);
      throw error;
    }
    return { token, runnerId };
  }

  /** The paired runners, without hashes or tokens. */
  listPairedRunners(): PairedRunner[] {
    return this.#read().runners.map((runner) => ({
      runnerId: runner.runnerId,
      name: runner.name,
      kind: runner.kind,
      trust: runner.trust,
      memberId: runner.memberId,
      createdAt: runner.createdAt,
    }));
  }

  /**
   * Revokes a runner: its token stops working at once and its id can never pair again until
   * the revoke entry is dropped by hand. Returns true when a paired record was removed.
   */
  async revokeRunner(runnerId: string): Promise<boolean> {
    if (!isValidRunnerId(runnerId)) return false;
    let removed = false;
    await withSerializedPairing(this.#dir, async (): Promise<void> => {
      const file = this.#read();
      const runners = file.runners.filter((entry) => entry.runnerId !== runnerId);
      removed = runners.length !== file.runners.length;
      const revoked =
        removed || file.revoked.some((entry) => entry.runnerId === runnerId)
          ? file.revoked.some((entry) => entry.runnerId === runnerId)
            ? file.revoked
            : [...file.revoked, { runnerId, revokedAt: this.#now() }]
          : file.revoked;
      if (!removed && revoked === file.revoked) return;
      await this.#write({ ...file, runners, revoked });
    });
    return removed;
  }

  /** True while the id is paired and not revoked. */
  /** The key of the account digests of this runner (`runnerAccountKey`): the hash of its token. */
  accountDigestKey(runnerId: string): string | null {
    return this.#read().runners.find((runner) => runner.runnerId === runnerId)?.tokenHash ?? null;
  }

  isPaired(runnerId: string): boolean {
    if (!isValidRunnerId(runnerId)) return false;
    const file = this.#read();
    return file.runners.some((entry) => entry.runnerId === runnerId);
  }

  /** True once revoked, even after the token hash is gone, so the id stays blocked. */
  isRevoked(runnerId: string): boolean {
    if (!isString(runnerId) || !runnerId) return false;
    return this.#read().revoked.some((entry) => entry.runnerId === runnerId);
  }

  /** The paired record for a token, or null for a bad token or a revoked runner. */
  authenticateRunnerToken(token: string): PairedRunner | null {
    if (!isString(token) || !token.startsWith(RUNNER_TOKEN_PREFIX)) return null;
    const tokenHash = sha256Hex(token);
    const runner = this.#read().runners.find((entry) => safeEqualHex(entry.tokenHash, tokenHash));
    if (!runner) return null;
    if (this.isRevoked(runner.runnerId)) return null;
    return {
      runnerId: runner.runnerId,
      name: runner.name,
      kind: runner.kind,
      trust: runner.trust,
      memberId: runner.memberId,
      createdAt: runner.createdAt,
    };
  }

  #read(): StoreFile {
    return readStoreFile(this.#path);
  }

  async #write(file: StoreFile): Promise<void> {
    // No redactor here: the file must keep the exact hashes. Codes and tokens never reach the disk.
    const text = JSON.stringify(file);
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const temporary = join(this.#dir, `pairing.${Date.now()}.${Math.floor(Math.random() * 1_000_000)}.tmp`);
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, this.#path);
  }

  #noteGlobalFailure(now: number): void {
    this.#failed.count += 1;
    if (this.#failed.count >= RunnerPairingStore.GLOBAL_ATTEMPT_LIMIT)
      logger.warn("Too many wrong pairing codes.", toLogValue({ at: now }));
  }
}

export function openRunnerPairingStore(dir: string, now?: () => number): RunnerPairingStore {
  return new RunnerPairingStore(dir, now);
}

interface PollWaiter {
  readonly runnerId: string;
  readonly resolve: (events: SessionRunnerCallEvent[]) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The runner-only dial-out transport. The home cannot open a socket to the runner, so the
 * runner polls and the home answers a call with the next poll. In memory only: a restart
 * drops queued calls, and the waiting host calls fail like any lost connection.
 */
export class RunnerDialOut {
  readonly #queues = new Map<string, SessionRunnerCallEvent[]>();
  readonly #waiters = new Map<string, PollWaiter>();

  /**
   * Queues a call for the next poll of the runner. Always true once the route checked the
   * token: like v1, a dead runner is found by the heartbeat expiry, which then fails the call.
   */
  push(runnerId: string, event: SessionRunnerCallEvent): boolean {
    if (!isValidRunnerId(runnerId)) return false;
    const waiter = this.#waiters.get(runnerId);
    if (waiter) {
      this.#waiters.delete(runnerId);
      clearTimeout(waiter.timer);
      waiter.resolve([event]);
      return true;
    }
    const queue = this.#queues.get(runnerId) ?? [];
    queue.push(event);
    // A runner that never polls again is found by the heartbeat expiry; bound the queue meanwhile.
    while (queue.length > 64) queue.shift();
    this.#queues.set(runnerId, queue);
    return true;
  }

  /** The next queued calls, waiting up to `waitMs` for one. An empty list means try again. */
  take(runnerId: string, waitMs: number, aborted: { readonly current: boolean }): Promise<SessionRunnerCallEvent[]> {
    if (!isValidRunnerId(runnerId)) return Promise.resolve([]);
    if (aborted.current) return Promise.resolve([]);
    const queued = this.#queues.get(runnerId);
    if (queued?.length) {
      this.#queues.delete(runnerId);
      return Promise.resolve(queued);
    }
    return new Promise((resolve) => {
      const old = this.#waiters.get(runnerId);
      if (old) {
        this.#waiters.delete(runnerId);
        clearTimeout(old.timer);
        old.resolve([]);
      }
      const timer = setTimeout(() => {
        if (this.#waiters.get(runnerId) !== waiter) return;
        this.#waiters.delete(runnerId);
        resolve([]);
      }, waitMs);
      timer.unref?.();
      const waiter: PollWaiter = {
        runnerId,
        resolve: (events) => {
          clearTimeout(timer);
          resolve(events);
        },
        timer,
      };
      this.#waiters.set(runnerId, waiter);
      if (aborted.current) {
        if (this.#waiters.get(runnerId) !== waiter) return;
        this.#waiters.delete(runnerId);
        clearTimeout(timer);
        resolve([]);
      }
    });
  }

  /** Ends the waiting poll of a runner, so its answer can carry an update offer now. */
  wake(runnerId: string): void {
    const waiter = this.#waiters.get(runnerId);
    if (!waiter) return;
    this.#waiters.delete(runnerId);
    clearTimeout(waiter.timer);
    waiter.resolve([]);
  }

  /** Puts undelivered events back at the front, after a poll connection died mid-answer. */
  requeue(runnerId: string, events: SessionRunnerCallEvent[]): void {
    if (!isValidRunnerId(runnerId)) return;
    if (!events.length) return;
    const queue = this.#queues.get(runnerId) ?? [];
    this.#queues.set(runnerId, [...events, ...queue].slice(0, 64));
  }

  /** Drops everything for a runner that went away or was revoked. */
  drop(runnerId: string): void {
    if (!isString(runnerId) || !runnerId) return;
    this.#queues.delete(runnerId);
    const waiter = this.#waiters.get(runnerId);
    if (waiter) {
      this.#waiters.delete(runnerId);
      clearTimeout(waiter.timer);
      waiter.resolve([]);
    }
  }
}
