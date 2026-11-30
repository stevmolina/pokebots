// End-to-end fixture check for the dormant Release B local profile migration.
//
// Runs direct move (with WAL transactions, foreign keys, attachments, browser partitions, and an
// external symlink), interrupted staging/verify recovery, live collision preservation, and copy
// failure rollback, then writes JSON evidence under `.openbot-build/pokebots-profile-migration-e2e/`.

import { lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  inspectProfileDirectory,
  type MigrateLocalProfileResult,
  migrateLocalProfile,
  PROFILE_MIGRATION_MARKER_FILE,
  PROFILE_MIGRATION_MARKER_VERSION,
} from "../src/main/pokebots-profile-migration";

const REPORT_PATH = resolve(".openbot-build/pokebots-profile-migration-e2e/report.json");

interface MigrationStepSummary {
  readonly status: MigrateLocalProfileResult["status"];
  readonly activeProfilePath: "present" | null;
}

interface ScenarioDetails {
  readonly first?: MigrationStepSummary;
  readonly second?: MigrationStepSummary;
  readonly crash?: MigrationStepSummary;
  readonly resumed?: MigrationStepSummary;
  readonly collision?: MigrationStepSummary;
  readonly failed?: MigrationStepSummary;
  readonly retried?: MigrationStepSummary;
  readonly targetMessages?: number;
  readonly sourceMessages?: number;
  readonly recoveredFromPhase?: string | null;
  readonly sourceRecognized?: boolean;
  readonly targetRecognized?: boolean;
}

interface ScenarioResult {
  readonly name: string;
  readonly passed: boolean;
  readonly details: ScenarioDetails;
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function seedFixture(dir: string, externalTarget: string): Promise<void> {
  await mkdir(join(dir, "attachments"), { recursive: true });
  await mkdir(join(dir, "Partitions", "browser"), { recursive: true });
  const db = new DatabaseSync(join(dir, "openbot.db"));
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id), text TEXT NOT NULL);
      INSERT INTO schema_migrations (version, applied_at) VALUES (65, '2026-11-30T00:00:00Z');
      INSERT INTO agents (id, name) VALUES ('agent-a', 'Alpha');
      INSERT INTO messages (id, agent_id, text) VALUES ('m1', 'agent-a', 'baseline');
      INSERT INTO messages (id, agent_id, text) VALUES ('m2', 'agent-a', 'wal-only-frame');
    `);
  } finally {
    db.close();
  }
  await writeFile(join(dir, "team-host.json"), '{"hostId":"fixture-host"}\n', "utf8");
  await writeFile(join(dir, "attachments", "doc.txt"), "fixture attachment", "utf8");
  await writeFile(join(dir, "Partitions", "browser", "Cookies"), "fixture cookies", "utf8");
  await symlink(externalTarget, join(dir, "external-link"));
}

function countMessages(dir: string): number {
  const db = new DatabaseSync(join(dir, "openbot.db"));
  try {
    db.exec("PRAGMA query_only = ON;");
    const row = db.prepare("SELECT COUNT(*) AS count FROM messages").get() as { count: number };
    return Number(row.count);
  } finally {
    db.close();
  }
}

async function runScenario(name: string, fn: (root: string) => Promise<ScenarioDetails>): Promise<ScenarioResult> {
  const root = await mkdtemp(join(tmpdir(), `pokebots-profile-e2e-${name}-`));
  try {
    const details = await fn(root);
    return { name, passed: true, details };
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

function summarizeResult(result: MigrateLocalProfileResult): MigrationStepSummary {
  return {
    status: result.status,
    activeProfilePath: result.activeProfilePath !== null ? "present" : null,
  };
}

const scenarios: ScenarioResult[] = [];

scenarios.push(
  await runScenario("direct-wal-and-symlink", async (root) => {
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    const externalDir = join(root, "external");
    await mkdir(externalDir, { recursive: true });
    await seedFixture(sourcePath, externalDir);

    const first = await migrateLocalProfile({ sourcePath, targetPath });
    assert(first.status === "migrated", `Expected migrated, got ${first.status}`);
    assert(first.marker.markerVersion === PROFILE_MIGRATION_MARKER_VERSION, "Unexpected marker version.");
    assert(countMessages(targetPath) === 2, "Expected both baseline and WAL messages in target.");
    assert((await lstat(join(targetPath, "external-link"))).isSymbolicLink(), "Symlink was not preserved.");
    assert((await readlink(join(targetPath, "external-link"))) === externalDir, "Symlink target changed.");
    assert(
      (await readFile(join(targetPath, PROFILE_MIGRATION_MARKER_FILE), "utf8")).includes('"sourcePreserved": true'),
      "Completion marker missing.",
    );

    const second = await migrateLocalProfile({ sourcePath, targetPath });
    assert(second.status === "already-migrated", `Expected already-migrated, got ${second.status}`);

    return {
      first: summarizeResult(first),
      second: summarizeResult(second),
      targetMessages: countMessages(targetPath),
      sourceMessages: countMessages(sourcePath),
    };
  }),
);

scenarios.push(
  await runScenario("interrupted-restart-recovery", async (root) => {
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    const externalDir = join(root, "external");
    await mkdir(externalDir, { recursive: true });
    await seedFixture(sourcePath, externalDir);

    const crash = await migrateLocalProfile({
      sourcePath,
      targetPath,
      injectFailureAt: "after-verify",
    });
    assert(crash.status === "failed", `Expected injected failure, got ${crash.status}`);

    const resumed = await migrateLocalProfile({ sourcePath, targetPath });
    assert(resumed.status === "recovered-and-migrated", `Expected recovered-and-migrated, got ${resumed.status}`);
    assert(countMessages(targetPath) === 2, "Recovered target missing database rows.");

    return {
      crash: summarizeResult(crash),
      resumed: summarizeResult(resumed),
      recoveredFromPhase: resumed.recoveredFromPhase ?? null,
    };
  }),
);

scenarios.push(
  await runScenario("live-collision-preserves-both", async (root) => {
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    const externalDir = join(root, "external");
    await mkdir(externalDir, { recursive: true });
    await seedFixture(sourcePath, externalDir);
    await seedFixture(targetPath, externalDir);

    const collision = await migrateLocalProfile({ sourcePath, targetPath });
    assert(collision.status === "collision", `Expected collision, got ${collision.status}`);
    assert(collision.activeProfilePath === null, "Collision must leave active path unset for owner selection.");
    const inspection = await inspectProfileDirectory(targetPath);
    assert(inspection.completionMarker === null, "Collision must not write a completion marker.");

    return {
      collision: summarizeResult(collision),
      sourceRecognized: (await inspectProfileDirectory(sourcePath)).isRecognizedProfile,
      targetRecognized: inspection.isRecognizedProfile,
    };
  }),
);

scenarios.push(
  await runScenario("copy-failure-rollback-and-retry", async (root) => {
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    const externalDir = join(root, "external");
    await mkdir(externalDir, { recursive: true });
    await seedFixture(sourcePath, externalDir);

    const failed = await migrateLocalProfile({
      sourcePath,
      targetPath,
      injectFailureAt: "during-copy",
    });
    assert(failed.status === "failed" && failed.errorCode === "ENOSPC", "Expected ENOSPC failure.");
    assert(!(await inspectProfileDirectory(targetPath)).exists, "Failed copy must not create target.");

    const retried = await migrateLocalProfile({ sourcePath, targetPath });
    assert(retried.status === "migrated", `Expected migrated on retry, got ${retried.status}`);

    return {
      failed: summarizeResult(failed),
      retried: summarizeResult(retried),
    };
  }),
);

await mkdir(resolve(".openbot-build/pokebots-profile-migration-e2e"), { recursive: true });
const report = {
  passed: scenarios.every((scenario) => scenario.passed),
  scenarios,
};
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
process.stdout.write(`${JSON.stringify(report, null, 2)}\nReport: ${REPORT_PATH}\n`);
