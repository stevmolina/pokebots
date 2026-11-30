// Dormant Release B local profile migration with restart recovery.
//
// This module moves a legacy desktop profile directory to a Pokebots profile directory before the
// app opens any store. It is staged in Release A without startup wiring and activates only after
// Release B approval.
//
// Guarantees:
// 1. Exclusive lockfiles and a SQLite writer probe prevent concurrent writes during the move.
// 2. Ambiguous non-profile folders and live target collisions preserve both directories untouched.
// 3. Staging happens beside the target on the target volume so cross-volume sources never fail with
//    EXDEV, and the source directory stays untouched until a separate approved cleanup step.
// 4. SQLite databases with active WAL frames are snapshotted with `VACUUM INTO`, then verified with
//    `PRAGMA quick_check`, `PRAGMA foreign_key_check`, and table-count parity.
// 5. Symlinks are preserved as links without dereferencing external folders or copying files outside
//    the profile root.
// 6. A crash at any phase either resumes cleanly from the untouched source or detects the completed
//    target marker without running a second move.

import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withTransaction } from "../backend/database/sqlite-transaction";

export const PROFILE_MIGRATION_MARKER_FILE = "pokebots-migration-complete.json";
export const PROFILE_MIGRATION_MARKER_VERSION = 1;

const DATABASE_FILE = "openbot.db";
const DATABASE_SIDECAR_FILES = new Set(["openbot.db-wal", "openbot.db-shm", "openbot.db-journal"]);
const KNOWN_PROFILE_MARKERS = new Set([
  DATABASE_FILE,
  "team-host.json",
  "team-memberships.json",
  "update-preferences.json",
  "appearance.json",
  "vault-secrets.json",
  "start-attempts.json",
  "run-marker.json",
]);
const IGNORED_ENTRIES = new Set([".DS_Store", "Thumbs.db", "SingletonLock", "SingletonCookie", "SingletonSocket"]);

export type ProfileMigrationPhase = "staging" | "verifying" | "committing" | "completed";

export type ProfileMigrationFailureHook = "during-copy" | "after-staging" | "after-verify";

export interface ProfileMigrationMarker {
  readonly markerVersion: typeof PROFILE_MIGRATION_MARKER_VERSION;
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly completedAt: string;
  readonly sourcePreserved: true;
  readonly schemaVersion: number | null;
  readonly fileCount: number;
  readonly symlinkCount: number;
  readonly databaseSha256: string | null;
}

export interface ProfileInspection {
  readonly exists: boolean;
  readonly isEmpty: boolean;
  readonly hasDatabase: boolean;
  readonly databaseSchemaVersion: number | null;
  readonly matchedMarkers: readonly string[];
  readonly isRecognizedProfile: boolean;
  readonly completionMarker: ProfileMigrationMarker | null;
}

export interface MigrateLocalProfileOptions {
  readonly sourcePath: string;
  readonly targetPath: string;
  /** Optional deterministic fault hook for crash-recovery and rollback tests. */
  readonly injectFailureAt?: ProfileMigrationFailureHook;
  /** Override lock PID for testing active-lock vs stale-lock recovery. */
  readonly processId?: number;
  /** Override liveness check for PIDs stored in lockfiles. */
  readonly isProcessAlive?: (pid: number) => boolean;
  /** Override current timestamp for deterministic tests. */
  readonly now?: () => string;
}

export type MigrateLocalProfileResult =
  | {
      readonly status: "migrated" | "recovered-and-migrated";
      readonly activeProfilePath: string;
      readonly sourcePath: string;
      readonly targetPath: string;
      readonly marker: ProfileMigrationMarker;
      readonly recoveredFromPhase?: ProfileMigrationPhase;
    }
  | {
      readonly status: "already-migrated" | "recovered-completed";
      readonly activeProfilePath: string;
      readonly sourcePath: string;
      readonly targetPath: string;
      readonly marker: ProfileMigrationMarker;
    }
  | {
      readonly status: "fresh-install";
      readonly activeProfilePath: string;
      readonly sourcePath: string;
      readonly targetPath: string;
    }
  | {
      readonly status: "collision";
      readonly activeProfilePath: null;
      readonly sourcePath: string;
      readonly targetPath: string;
      readonly reason: string;
    }
  | {
      readonly status: "ambiguous-source";
      readonly activeProfilePath: string;
      readonly sourcePath: string;
      readonly targetPath: string;
      readonly reason: string;
    }
  | {
      readonly status: "locked";
      readonly activeProfilePath: string;
      readonly sourcePath: string;
      readonly targetPath: string;
      readonly reason: string;
    }
  | {
      readonly status: "failed";
      readonly activeProfilePath: string;
      readonly sourcePath: string;
      readonly targetPath: string;
      readonly errorCode: string;
      readonly reason: string;
    };

interface MigrationStateFile {
  readonly phase: ProfileMigrationPhase;
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly stagingPath: string;
  readonly updatedAt: string;
}

interface LockFileRecord {
  readonly pid: number;
  readonly createdAt: string;
  readonly sourcePath: string;
  readonly targetPath: string;
}

interface CopiedManifest {
  readonly regularFiles: Map<string, string>;
  readonly symlinks: Map<string, string>;
}

interface DatabaseSnapshotExpectation {
  readonly schemaVersion: number;
  readonly tableRowCounts: ReadonlyMap<string, number>;
}

function stagingPathFor(targetPath: string): string {
  return `${targetPath}.pokebots-migration-staging`;
}

function statePathFor(targetPath: string): string {
  return `${targetPath}.pokebots-migration-state.json`;
}

function lockPathFor(profilePath: string): string {
  return `${profilePath}.pokebots-migration.lock`;
}

function defaultIsProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isNonLocalPath(candidate: string): boolean {
  return candidate.startsWith("\\\\") || candidate.startsWith("//");
}

function isInsidePath(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function escapeSqliteString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

async function sha256File(filePath: string): Promise<string> {
  const content = await readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  await writeFile(tempPath, serialized, { encoding: "utf8", mode: 0o600 });
  const fd = openSync(tempPath, "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  await rename(tempPath, filePath);
}

function asObject(value: unknown): object | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}

async function readCompletionMarker(profilePath: string): Promise<ProfileMigrationMarker | null> {
  const markerPath = join(profilePath, PROFILE_MIGRATION_MARKER_FILE);
  try {
    const candidate = asObject(
      JSON.parse(await readFile(markerPath, "utf8")),
    ) as Partial<ProfileMigrationMarker> | null;
    if (
      candidate &&
      candidate.markerVersion === PROFILE_MIGRATION_MARKER_VERSION &&
      typeof candidate.sourcePath === "string" &&
      typeof candidate.targetPath === "string" &&
      typeof candidate.completedAt === "string" &&
      candidate.sourcePreserved === true &&
      (candidate.schemaVersion === null ||
        (typeof candidate.schemaVersion === "number" && Number.isInteger(candidate.schemaVersion))) &&
      typeof candidate.fileCount === "number" &&
      typeof candidate.symlinkCount === "number" &&
      (candidate.databaseSha256 === null || typeof candidate.databaseSha256 === "string")
    ) {
      return {
        markerVersion: PROFILE_MIGRATION_MARKER_VERSION,
        sourcePath: candidate.sourcePath,
        targetPath: candidate.targetPath,
        completedAt: candidate.completedAt,
        sourcePreserved: true,
        schemaVersion: candidate.schemaVersion,
        fileCount: candidate.fileCount,
        symlinkCount: candidate.symlinkCount,
        databaseSha256: candidate.databaseSha256,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function readStateFile(statePath: string): Promise<MigrationStateFile | null> {
  try {
    const candidate = asObject(JSON.parse(await readFile(statePath, "utf8"))) as Partial<MigrationStateFile> | null;
    if (
      candidate &&
      (candidate.phase === "staging" ||
        candidate.phase === "verifying" ||
        candidate.phase === "committing" ||
        candidate.phase === "completed") &&
      typeof candidate.sourcePath === "string" &&
      typeof candidate.targetPath === "string" &&
      typeof candidate.stagingPath === "string" &&
      typeof candidate.updatedAt === "string"
    ) {
      return {
        phase: candidate.phase,
        sourcePath: candidate.sourcePath,
        targetPath: candidate.targetPath,
        stagingPath: candidate.stagingPath,
        updatedAt: candidate.updatedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function withReadOnlyDatabase<T>(dbPath: string, read: (db: DatabaseSync) => T): T {
  let readOnlyDb: DatabaseSync | null = null;
  try {
    readOnlyDb = new DatabaseSync(dbPath, { readOnly: true });
    return read(readOnlyDb);
  } catch (error) {
    readOnlyDb?.close();
    readOnlyDb = null;
    const message = error instanceof Error ? error.message : String(error);
    if (!/unable to open database file/i.test(message)) {
      throw error;
    }
    const queryOnlyDb = new DatabaseSync(dbPath);
    try {
      queryOnlyDb.exec("PRAGMA busy_timeout = 200;");
      queryOnlyDb.exec("PRAGMA query_only = ON;");
      return read(queryOnlyDb);
    } finally {
      queryOnlyDb.close();
    }
  } finally {
    readOnlyDb?.close();
  }
}

function readDatabaseSchemaVersionSync(dbPath: string): number | null {
  if (!existsSync(dbPath)) return null;
  try {
    return withReadOnlyDatabase(dbPath, (db) => {
      const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
      if (!table) return null;
      const row = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as
        | { version?: unknown }
        | undefined;
      return typeof row?.version === "number" && Number.isInteger(row.version) ? row.version : null;
    });
  } catch {
    return null;
  }
}

/**
 * Inspects a candidate profile directory without mutating it.
 */
export async function inspectProfileDirectory(profilePath: string): Promise<ProfileInspection> {
  const info = await stat(profilePath).catch(() => null);
  if (!info?.isDirectory()) {
    return {
      exists: false,
      isEmpty: true,
      hasDatabase: false,
      databaseSchemaVersion: null,
      matchedMarkers: [],
      isRecognizedProfile: false,
      completionMarker: null,
    };
  }

  const entries = (await readdir(profilePath)).filter((name) => !IGNORED_ENTRIES.has(name));
  const completionMarker = await readCompletionMarker(profilePath);
  const meaningfulEntries = entries.filter((name) => name !== PROFILE_MIGRATION_MARKER_FILE);
  const matchedMarkers = meaningfulEntries.filter((name) => KNOWN_PROFILE_MARKERS.has(name));
  const dbPath = join(profilePath, DATABASE_FILE);
  const hasDatabase = meaningfulEntries.includes(DATABASE_FILE);
  const databaseSchemaVersion = hasDatabase ? readDatabaseSchemaVersionSync(dbPath) : null;
  const hasRecognizedDatabase = hasDatabase && databaseSchemaVersion !== null;
  const hasOtherRecognizedMarkers = matchedMarkers.some((name) => name !== DATABASE_FILE);

  return {
    exists: true,
    isEmpty: meaningfulEntries.length === 0,
    hasDatabase,
    databaseSchemaVersion,
    matchedMarkers,
    isRecognizedProfile: hasRecognizedDatabase || (!hasDatabase && hasOtherRecognizedMarkers),
    completionMarker,
  };
}

async function acquireLockFile(
  lockPath: string,
  record: LockFileRecord,
  isProcessAlive: (pid: number) => boolean,
): Promise<boolean> {
  await mkdir(dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx", 0o600);
      try {
        await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      const existing = await readFile(lockPath, "utf8")
        .then((text) => JSON.parse(text) as Partial<LockFileRecord>)
        .catch(() => null);
      if (existing && typeof existing.pid === "number" && isProcessAlive(existing.pid)) {
        return false;
      }
      // Stale lock from a dead process: remove and retry once.
      await unlink(lockPath).catch(() => {});
    }
  }
  return false;
}

async function releaseLockFile(lockPath: string): Promise<void> {
  await unlink(lockPath).catch(() => {});
}

/**
 * Verifies no other process holds a write lock on `openbot.db`, captures expected table counts,
 * and writes a consistent WAL-consolidated snapshot to `stagedDbPath` via `VACUUM INTO`.
 */
function snapshotDatabaseSafely(sourceDbPath: string, stagedDbPath: string): DatabaseSnapshotExpectation {
  const db = new DatabaseSync(sourceDbPath);
  try {
    db.exec("PRAGMA busy_timeout = 200;");
    // Probe for active writers without mutating data.
    withTransaction(db, () => {});

    const schemaRow = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as
      | { version?: unknown }
      | undefined;
    if (typeof schemaRow?.version !== "number" || !Number.isInteger(schemaRow.version)) {
      throw new Error("Source database is missing a valid schema_migrations version.");
    }

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[];
    const tableRowCounts = new Map<string, number>();
    for (const table of tables) {
      const quoted = `"${table.name.replaceAll('"', '""')}"`;
      const row = db.prepare(`SELECT COUNT(*) AS count FROM ${quoted}`).get() as { count: number };
      tableRowCounts.set(table.name, Number(row.count));
    }

    db.exec(`VACUUM INTO ${escapeSqliteString(stagedDbPath)};`);
    return { schemaVersion: schemaRow.version, tableRowCounts };
  } finally {
    db.close();
  }
}

function verifyStagedDatabase(stagedDbPath: string, expected: DatabaseSnapshotExpectation): void {
  withReadOnlyDatabase(stagedDbPath, (db) => {
    const quickCheck = db.prepare("PRAGMA quick_check(20)").all() as { quick_check?: string }[];
    if (quickCheck.length !== 1 || quickCheck[0]?.quick_check !== "ok") {
      throw new Error(`Staged database failed quick_check: ${JSON.stringify(quickCheck)}`);
    }

    const foreignKeys = db.prepare("PRAGMA foreign_key_check").all();
    if (foreignKeys.length > 0) {
      throw new Error(`Staged database failed foreign_key_check with ${foreignKeys.length} violation(s).`);
    }

    const schemaRow = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as
      | { version?: unknown }
      | undefined;
    if (schemaRow?.version !== expected.schemaVersion) {
      throw new Error(
        `Staged database schema mismatch: expected ${expected.schemaVersion}, found ${String(schemaRow?.version)}.`,
      );
    }

    for (const [tableName, expectedCount] of expected.tableRowCounts) {
      const quoted = `"${tableName.replaceAll('"', '""')}"`;
      const row = db.prepare(`SELECT COUNT(*) AS count FROM ${quoted}`).get() as { count: number };
      if (Number(row.count) !== expectedCount) {
        throw new Error(
          `Staged database table ${tableName} row count mismatch: expected ${expectedCount}, found ${row.count}.`,
        );
      }
    }
  });
}

async function copyProfileTreeToStaging(
  sourceRoot: string,
  stagingRoot: string,
  manifest: CopiedManifest,
  relativeDir = "",
  injectFailureAt?: ProfileMigrationFailureHook,
): Promise<void> {
  const currentSource = relativeDir ? join(sourceRoot, relativeDir) : sourceRoot;
  const currentStaging = relativeDir ? join(stagingRoot, relativeDir) : stagingRoot;
  await mkdir(currentStaging, { recursive: true });

  const entries = await readdir(currentSource);
  entries.sort();

  for (const name of entries) {
    if (relativeDir === "" && (IGNORED_ENTRIES.has(name) || name === PROFILE_MIGRATION_MARKER_FILE)) {
      continue;
    }
    if (relativeDir === "" && (name === DATABASE_FILE || DATABASE_SIDECAR_FILES.has(name))) {
      continue;
    }

    const relPath = relativeDir ? join(relativeDir, name) : name;
    const srcEntry = join(sourceRoot, relPath);
    const dstEntry = join(stagingRoot, relPath);
    const info = await lstat(srcEntry);

    if (info.isSymbolicLink()) {
      const linkTarget = await readlink(srcEntry);
      await symlink(linkTarget, dstEntry);
      manifest.symlinks.set(relPath, linkTarget);
    } else if (info.isDirectory()) {
      await copyProfileTreeToStaging(sourceRoot, stagingRoot, manifest, relPath, injectFailureAt);
    } else if (info.isFile()) {
      if (injectFailureAt === "during-copy") {
        const error = new Error("Simulated write failure during profile copy.") as NodeJS.ErrnoException;
        error.code = "ENOSPC";
        throw error;
      }
      await copyFile(srcEntry, dstEntry);
      manifest.regularFiles.set(relPath, await sha256File(srcEntry));
    }
  }
}

async function verifyCopiedManifest(stagingRoot: string, manifest: CopiedManifest): Promise<void> {
  for (const [relPath, expectedDigest] of manifest.regularFiles) {
    const actualDigest = await sha256File(join(stagingRoot, relPath));
    if (actualDigest !== expectedDigest) {
      throw new Error(`Copied file digest mismatch for ${relPath}.`);
    }
  }

  for (const [relPath, expectedTarget] of manifest.symlinks) {
    const actualTarget = await readlink(join(stagingRoot, relPath));
    if (actualTarget !== expectedTarget) {
      throw new Error(`Copied symlink target mismatch for ${relPath}.`);
    }
  }
}

/**
 * Stages, verifies, and commits a local desktop profile migration with restart recovery.
 *
 * The source directory stays intact after completion so rollback or user verification remains safe
 * until a separate approved cleanup step runs.
 */
export async function migrateLocalProfile(options: MigrateLocalProfileOptions): Promise<MigrateLocalProfileResult> {
  const sourcePath = resolve(options.sourcePath);
  const targetPath = resolve(options.targetPath);
  const now = options.now ?? (() => new Date().toISOString());
  const processId = options.processId ?? process.pid;
  const isProcessAlive = options.isProcessAlive ?? defaultIsProcessAlive;

  if (isNonLocalPath(options.sourcePath) || isNonLocalPath(options.targetPath)) {
    return {
      status: "failed",
      activeProfilePath: sourcePath,
      sourcePath,
      targetPath,
      errorCode: "NON_LOCAL_PATH",
      reason: "Profile migration only runs on local device paths.",
    };
  }

  if (sourcePath === targetPath || isInsidePath(sourcePath, targetPath) || isInsidePath(targetPath, sourcePath)) {
    return {
      status: "failed",
      activeProfilePath: sourcePath,
      sourcePath,
      targetPath,
      errorCode: "OVERLAPPING_PATHS",
      reason: "Source and target profile paths must be distinct non-overlapping directories.",
    };
  }

  const sourceLockPath = lockPathFor(sourcePath);
  const targetLockPath = lockPathFor(targetPath);
  const lockPaths = [sourceLockPath, targetLockPath].sort();
  const lockRecord: LockFileRecord = {
    pid: processId,
    createdAt: now(),
    sourcePath,
    targetPath,
  };

  const acquiredLocks: string[] = [];
  try {
    for (const lockPath of lockPaths) {
      const acquired = await acquireLockFile(lockPath, lockRecord, isProcessAlive);
      if (!acquired) {
        return {
          status: "locked",
          activeProfilePath: sourcePath,
          sourcePath,
          targetPath,
          reason: "Another process holds the profile migration lock.",
        };
      }
      acquiredLocks.push(lockPath);
    }

    const stagingPath = stagingPathFor(targetPath);
    const statePath = statePathFor(targetPath);
    const priorState = await readStateFile(statePath);
    const targetInspection = await inspectProfileDirectory(targetPath);
    const sourceInspection = await inspectProfileDirectory(sourcePath);

    // 1. Already completed (or crashed right after atomic commit before cleaning state file).
    if (targetInspection.completionMarker) {
      await rm(stagingPath, { recursive: true, force: true }).catch(() => {});
      await unlink(statePath).catch(() => {});
      return {
        status: priorState ? "recovered-completed" : "already-migrated",
        activeProfilePath: targetPath,
        sourcePath,
        targetPath,
        marker: targetInspection.completionMarker,
      };
    }

    // 2. Clean install: no prior source data exists.
    if (!sourceInspection.exists || sourceInspection.isEmpty) {
      await rm(stagingPath, { recursive: true, force: true }).catch(() => {});
      await unlink(statePath).catch(() => {});
      return {
        status: "fresh-install",
        activeProfilePath: targetPath,
        sourcePath,
        targetPath,
      };
    }

    // 3. Ambiguous source folder: preserve user folder untouched and use target cleanly.
    if (!sourceInspection.isRecognizedProfile) {
      await rm(stagingPath, { recursive: true, force: true }).catch(() => {});
      await unlink(statePath).catch(() => {});
      return {
        status: "ambiguous-source",
        activeProfilePath: targetPath,
        sourcePath,
        targetPath,
        reason: "Source directory does not contain a recognized Pokebots profile.",
      };
    }

    // 4. Target already has live data without a completion marker: preserve both and ask owner.
    if (targetInspection.exists && !targetInspection.isEmpty) {
      await rm(stagingPath, { recursive: true, force: true }).catch(() => {});
      await unlink(statePath).catch(() => {});
      return {
        status: "collision",
        activeProfilePath: null,
        sourcePath,
        targetPath,
        reason: "Both source and target profile directories contain live data.",
      };
    }

    // 5. Recover from any interrupted staging or verification attempt before staging fresh.
    const recoveredFromPhase = priorState?.phase;
    await rm(stagingPath, { recursive: true, force: true });
    await mkdir(dirname(targetPath), { recursive: true });
    await atomicWriteJson(statePath, {
      phase: "staging",
      sourcePath,
      targetPath,
      stagingPath,
      updatedAt: now(),
    } satisfies MigrationStateFile);

    await mkdir(stagingPath, { recursive: true });

    let dbExpectation: DatabaseSnapshotExpectation | null = null;
    let databaseSha256: string | null = null;
    if (sourceInspection.hasDatabase) {
      const stagedDbPath = join(stagingPath, DATABASE_FILE);
      try {
        dbExpectation = snapshotDatabaseSafely(join(sourcePath, DATABASE_FILE), stagedDbPath);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isLocked = /database is locked|SQLITE_BUSY/i.test(message);
        await rm(stagingPath, { recursive: true, force: true }).catch(() => {});
        await unlink(statePath).catch(() => {});
        if (isLocked) {
          return {
            status: "locked",
            activeProfilePath: sourcePath,
            sourcePath,
            targetPath,
            reason: "Source database has an active writer.",
          };
        }
        return {
          status: "failed",
          activeProfilePath: sourcePath,
          sourcePath,
          targetPath,
          errorCode: "DATABASE_SNAPSHOT_FAILED",
          reason: message,
        };
      }
      databaseSha256 = await sha256File(stagedDbPath);
    }

    const manifest: CopiedManifest = {
      regularFiles: new Map(),
      symlinks: new Map(),
    };
    await copyProfileTreeToStaging(sourcePath, stagingPath, manifest, "", options.injectFailureAt);

    if (options.injectFailureAt === "after-staging") {
      return {
        status: "failed",
        activeProfilePath: sourcePath,
        sourcePath,
        targetPath,
        errorCode: "INJECTED_CRASH_AFTER_STAGING",
        reason: "Simulated crash after staging before verification.",
      };
    }

    await atomicWriteJson(statePath, {
      phase: "verifying",
      sourcePath,
      targetPath,
      stagingPath,
      updatedAt: now(),
    } satisfies MigrationStateFile);

    if (dbExpectation) {
      verifyStagedDatabase(join(stagingPath, DATABASE_FILE), dbExpectation);
    }
    await verifyCopiedManifest(stagingPath, manifest);

    const marker: ProfileMigrationMarker = {
      markerVersion: PROFILE_MIGRATION_MARKER_VERSION,
      sourcePath,
      targetPath,
      completedAt: now(),
      sourcePreserved: true,
      schemaVersion: dbExpectation?.schemaVersion ?? null,
      fileCount: manifest.regularFiles.size + (dbExpectation ? 1 : 0),
      symlinkCount: manifest.symlinks.size,
      databaseSha256,
    };
    await atomicWriteJson(join(stagingPath, PROFILE_MIGRATION_MARKER_FILE), marker);

    if (options.injectFailureAt === "after-verify") {
      return {
        status: "failed",
        activeProfilePath: sourcePath,
        sourcePath,
        targetPath,
        errorCode: "INJECTED_CRASH_AFTER_VERIFY",
        reason: "Simulated crash after verification before atomic switch.",
      };
    }

    await atomicWriteJson(statePath, {
      phase: "committing",
      sourcePath,
      targetPath,
      stagingPath,
      updatedAt: now(),
    } satisfies MigrationStateFile);

    if (targetInspection.exists && targetInspection.isEmpty) {
      await rm(targetPath, { recursive: true, force: true });
    }
    await rename(stagingPath, targetPath);
    await unlink(statePath).catch(() => {});

    return {
      status: recoveredFromPhase ? "recovered-and-migrated" : "migrated",
      activeProfilePath: targetPath,
      sourcePath,
      targetPath,
      marker,
      ...(recoveredFromPhase ? { recoveredFromPhase } : {}),
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const stagingPath = stagingPathFor(targetPath);
    const statePath = statePathFor(targetPath);
    // Clean up partial staging on non-crash failures so source stays the clean active path.
    await rm(stagingPath, { recursive: true, force: true }).catch(() => {});
    await unlink(statePath).catch(() => {});
    return {
      status: "failed",
      activeProfilePath: sourcePath,
      sourcePath,
      targetPath,
      errorCode: err.code ?? "MIGRATION_FAILED",
      reason: err.message || String(error),
    };
  } finally {
    for (const lockPath of acquiredLocks.reverse()) {
      await releaseLockFile(lockPath);
    }
  }
}
