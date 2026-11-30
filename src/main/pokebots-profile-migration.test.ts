import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { withTransactionAsync } from "../backend/database/sqlite-transaction";
import {
  inspectProfileDirectory,
  migrateLocalProfile,
  PROFILE_MIGRATION_MARKER_FILE,
} from "./pokebots-profile-migration";

const tempRoots: string[] = [];

async function makeTempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

/** Creates a synthetic profile matching released OpenBot SQLite + sidecar + file structure. */
async function createReleasedFixtureProfile(
  profileDir: string,
  options: { leaveWalPending?: boolean; externalLinkTarget?: string } = {},
): Promise<void> {
  await mkdir(join(profileDir, "attachments"), { recursive: true });
  await mkdir(join(profileDir, "Partitions", "agent-browser"), { recursive: true });

  const dbPath = join(profileDir, "openbot.db");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, workspace_path TEXT NOT NULL);
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id),
        body TEXT NOT NULL
      );
      INSERT INTO schema_migrations (version, applied_at) VALUES (65, '2026-11-30T00:00:00Z');
      INSERT INTO agents (id, name, workspace_path) VALUES ('agent-1', 'Scout', '/custom/external/workspace');
      INSERT INTO messages (id, agent_id, body) VALUES ('msg-1', 'agent-1', 'Committed baseline row');
    `);
    if (options.leaveWalPending) {
      // Keep a second transaction inside the WAL file before closing with NOCHECKPOINT behavior.
      db.exec("INSERT INTO messages (id, agent_id, body) VALUES ('msg-2', 'agent-1', 'Pending WAL transaction');");
    }
  } finally {
    db.close();
  }

  await writeFile(join(profileDir, "team-host.json"), JSON.stringify({ hostId: "host-fixture-1" }), "utf8");
  await writeFile(join(profileDir, "appearance.json"), JSON.stringify({ theme: "dark" }), "utf8");
  await writeFile(join(profileDir, "attachments", "note.txt"), "important attachment bytes", "utf8");
  await writeFile(join(profileDir, "Partitions", "agent-browser", "Cookies"), "opaque-cookie-bytes", "utf8");

  if (options.externalLinkTarget) {
    await symlink(options.externalLinkTarget, join(profileDir, "external-workspace-link"));
  }
}

function readMessageBodies(profileDir: string): string[] {
  const db = new DatabaseSync(join(profileDir, "openbot.db"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT body FROM messages ORDER BY id").all() as { body: string }[];
    return rows.map((row) => row.body);
  } finally {
    db.close();
  }
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (root) {
      await chmod(root, 0o755).catch(() => {});
      await rm(root, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe("migrateLocalProfile", () => {
  it("treats an absent source as a fresh install on the target path", async () => {
    const root = await makeTempRoot("pokebots-mig-fresh-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");

    const result = await migrateLocalProfile({ sourcePath, targetPath });

    expect(result.status).toBe("fresh-install");
    expect(result.activeProfilePath).toBe(targetPath);
  });

  it("migrates SQLite WAL data, files, and symlinks while keeping source and external paths intact", async () => {
    const root = await makeTempRoot("pokebots-mig-direct-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    const externalDir = join(root, "user-external-repo");
    await mkdir(externalDir, { recursive: true });
    await writeFile(join(externalDir, "README.md"), "untouched external file", "utf8");

    await createReleasedFixtureProfile(sourcePath, {
      leaveWalPending: true,
      externalLinkTarget: externalDir,
    });

    const result = await migrateLocalProfile({
      sourcePath,
      targetPath,
      now: () => "2026-11-30T12:00:00.000Z",
    });

    expect(result.status).toBe("migrated");
    if (result.status !== "migrated") return;
    expect(result.activeProfilePath).toBe(targetPath);
    expect(result.marker.schemaVersion).toBe(65);
    expect(result.marker.sourcePreserved).toBe(true);
    expect(result.marker.symlinkCount).toBe(1);

    // Target holds both baseline and WAL-pending messages.
    expect(readMessageBodies(targetPath)).toEqual(["Committed baseline row", "Pending WAL transaction"]);
    expect(await readFile(join(targetPath, "attachments", "note.txt"), "utf8")).toBe("important attachment bytes");
    expect(await readFile(join(targetPath, "Partitions", "agent-browser", "Cookies"), "utf8")).toBe(
      "opaque-cookie-bytes",
    );

    // Symlink stayed a symlink pointing to externalDir without copying external files.
    const linkInfo = await lstat(join(targetPath, "external-workspace-link"));
    expect(linkInfo.isSymbolicLink()).toBe(true);
    expect(await readlink(join(targetPath, "external-workspace-link"))).toBe(externalDir);
    expect(await readFile(join(externalDir, "README.md"), "utf8")).toBe("untouched external file");

    // Source remains intact for rollback safety.
    expect(readMessageBodies(sourcePath)).toEqual(["Committed baseline row", "Pending WAL transaction"]);

    // Second launch is idempotent.
    const second = await migrateLocalProfile({ sourcePath, targetPath });
    expect(second.status).toBe("already-migrated");
    expect(second.activeProfilePath).toBe(targetPath);
  });

  it("resumes deterministically after crashes during staging and after verification", async () => {
    const root = await makeTempRoot("pokebots-mig-resume-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    await createReleasedFixtureProfile(sourcePath, { leaveWalPending: true });

    const crash1 = await migrateLocalProfile({
      sourcePath,
      targetPath,
      injectFailureAt: "after-staging",
    });
    expect(crash1.status).toBe("failed");
    expect(crash1.activeProfilePath).toBe(sourcePath);

    const crash2 = await migrateLocalProfile({
      sourcePath,
      targetPath,
      injectFailureAt: "after-verify",
    });
    expect(crash2.status).toBe("failed");
    expect(crash2.activeProfilePath).toBe(sourcePath);

    const recovered = await migrateLocalProfile({ sourcePath, targetPath });
    expect(recovered.status).toBe("recovered-and-migrated");
    if (recovered.status !== "recovered-and-migrated") return;
    expect(recovered.recoveredFromPhase).toBe("verifying");
    expect(recovered.activeProfilePath).toBe(targetPath);
    expect(readMessageBodies(targetPath)).toEqual(["Committed baseline row", "Pending WAL transaction"]);
  });

  it("recovers without another move when a crash leaves a stale state file beside a completed target", async () => {
    const root = await makeTempRoot("pokebots-mig-postcommit-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    await createReleasedFixtureProfile(sourcePath);

    const first = await migrateLocalProfile({ sourcePath, targetPath });
    expect(first.status).toBe("migrated");

    // Simulate a crash right after atomic rename before removing the state file.
    await writeFile(
      `${targetPath}.pokebots-migration-state.json`,
      JSON.stringify({
        phase: "committing",
        sourcePath,
        targetPath,
        stagingPath: `${targetPath}.pokebots-migration-staging`,
        updatedAt: "2026-11-30T12:00:00.000Z",
      }),
      "utf8",
    );

    const second = await migrateLocalProfile({ sourcePath, targetPath });
    expect(second.status).toBe("recovered-completed");
    expect(second.activeProfilePath).toBe(targetPath);
  });

  it("preserves both directories on a live collision without mutating either", async () => {
    const root = await makeTempRoot("pokebots-mig-collision-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    await createReleasedFixtureProfile(sourcePath);
    await createReleasedFixtureProfile(targetPath);
    await writeFile(join(targetPath, "target-only.txt"), "live target data", "utf8");

    const result = await migrateLocalProfile({ sourcePath, targetPath });

    expect(result.status).toBe("collision");
    expect(result.activeProfilePath).toBeNull();
    expect(await readFile(join(targetPath, "target-only.txt"), "utf8")).toBe("live target data");
    expect((await inspectProfileDirectory(targetPath)).completionMarker).toBeNull();
    expect(readMessageBodies(sourcePath)).toEqual(["Committed baseline row"]);
  });

  it("leaves an ambiguous non-profile source folder untouched", async () => {
    const root = await makeTempRoot("pokebots-mig-ambiguous-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    await mkdir(sourcePath, { recursive: true });
    await writeFile(join(sourcePath, "personal-notes.md"), "not a profile", "utf8");

    const result = await migrateLocalProfile({ sourcePath, targetPath });

    expect(result.status).toBe("ambiguous-source");
    expect(result.activeProfilePath).toBe(targetPath);
    expect(await readFile(join(sourcePath, "personal-notes.md"), "utf8")).toBe("not a profile");
    expect((await inspectProfileDirectory(targetPath)).exists).toBe(false);
  });

  it("blocks when a live process holds the migration lock and recovers a stale lock", async () => {
    const root = await makeTempRoot("pokebots-mig-locks-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    await createReleasedFixtureProfile(sourcePath);

    await writeFile(
      `${sourcePath}.pokebots-migration.lock`,
      JSON.stringify({ pid: 999_991, createdAt: "2026-11-30T12:00:00.000Z", sourcePath, targetPath }),
      "utf8",
    );

    const blocked = await migrateLocalProfile({
      sourcePath,
      targetPath,
      isProcessAlive: (pid) => pid === 999_991,
    });
    expect(blocked.status).toBe("locked");
    expect(blocked.activeProfilePath).toBe(sourcePath);

    const recovered = await migrateLocalProfile({
      sourcePath,
      targetPath,
      isProcessAlive: () => false,
    });
    expect(recovered.status).toBe("migrated");
    expect(recovered.activeProfilePath).toBe(targetPath);
  });

  it("blocks without mutating data when another SQLite writer holds an exclusive lock", async () => {
    const root = await makeTempRoot("pokebots-mig-sqlite-busy-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    await createReleasedFixtureProfile(sourcePath);

    const writer = new DatabaseSync(join(sourcePath, "openbot.db"));
    try {
      await withTransactionAsync(writer, async () => {
        const result = await migrateLocalProfile({ sourcePath, targetPath });
        expect(result.status).toBe("locked");
        expect(result.activeProfilePath).toBe(sourcePath);
        expect((await inspectProfileDirectory(targetPath)).exists).toBe(false);
      });
    } finally {
      writer.close();
    }
  });

  it("rolls back cleanly on copy failure (ENOSPC) and leaves source active", async () => {
    const root = await makeTempRoot("pokebots-mig-enospc-");
    const sourcePath = join(root, "legacy");
    const targetPath = join(root, "pokebots");
    await createReleasedFixtureProfile(sourcePath);

    const result = await migrateLocalProfile({
      sourcePath,
      targetPath,
      injectFailureAt: "during-copy",
    });

    expect(result.status).toBe("failed");
    if (result.status !== "failed") return;
    expect(result.errorCode).toBe("ENOSPC");
    expect(result.activeProfilePath).toBe(sourcePath);
    expect((await inspectProfileDirectory(targetPath)).exists).toBe(false);
    expect(readMessageBodies(sourcePath)).toEqual(["Committed baseline row"]);

    // A later retry succeeds cleanly.
    const retry = await migrateLocalProfile({ sourcePath, targetPath });
    expect(retry.status).toBe("migrated");
    expect(retry.activeProfilePath).toBe(targetPath);
    expect(await readFile(join(targetPath, PROFILE_MIGRATION_MARKER_FILE), "utf8")).toContain(
      '"sourcePreserved": true',
    );
  });

  it("rejects non-local and overlapping source/target paths", async () => {
    const root = await makeTempRoot("pokebots-mig-invalid-");
    const sourcePath = join(root, "legacy");

    const overlap = await migrateLocalProfile({ sourcePath, targetPath: join(sourcePath, "nested") });
    expect(overlap.status).toBe("failed");
    if (overlap.status === "failed") {
      expect(overlap.errorCode).toBe("OVERLAPPING_PATHS");
    }

    const remote = await migrateLocalProfile({
      sourcePath: "//server/share/profile",
      targetPath: join(root, "target"),
    });
    expect(remote.status).toBe("failed");
    if (remote.status === "failed") {
      expect(remote.errorCode).toBe("NON_LOCAL_PATH");
    }
  });
});
