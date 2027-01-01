// Checks which stops of `openbot.db` make the next start run the integrity check of the whole file.
// The check runs when the file has a write-ahead log. A clean close removes it. A killed process leaves
// it. A program that only reads the file also leaves one when it opens the file after the close, or
// when it holds the file open during the close. A reader that opens the file only while the log exists
// does not. Each case runs the app and the reader in processes of their own on a temporary profile,
// with the real `PokebotsDatabase` and `TeardownRegistry`. No app, provider, account or network is started.
//
// It runs on Node, whose `node:sqlite` Electron uses. Under Bun, `close` leaves the log.
//
// Run: bunx tsx scripts/database-clean-stop-e2e.ts [--size-mb=64]
// Writes .openbot-build/database-clean-stop-e2e/report.json and exits non-zero on a failure.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { TeardownRegistry } from "../src/main/teardown-registry";

const OUT = resolve(import.meta.dirname, "../.openbot-build/database-clean-stop-e2e");
const sizeMb = Number(process.argv.find((value) => value.startsWith("--size-mb="))?.slice(10) ?? 64);

interface Start {
  walBytes: number | null;
  checked: boolean;
  initializeMs: number;
}

const walBytes = (profile: string) =>
  statSync(join(profile, "openbot.db-wal"), { throwIfNoEntry: false })?.size ?? null;

/** Opens the database as a start of the app does. `checked` says whether it asked for the check. */
async function open(profile: string): Promise<{ database: PokebotsDatabase; start: Start }> {
  const before = walBytes(profile);
  let checked = false;
  const database = new PokebotsDatabase(profile, () =>
    Effect.sync(() => {
      checked = true;
      return null; // The check then runs on this thread, as when the host process cannot run it.
    }),
  );
  const startedAt = performance.now();
  await runCauseEffect(database.initialize());
  return {
    database,
    start: { walBytes: before, checked, initializeMs: Math.round((performance.now() - startedAt) * 10) / 10 },
  };
}

/** Writes through the event log, as the app does. */
function write(database: PokebotsDatabase, id: string, megabytes: number): void {
  for (let index = 0; index < megabytes; index += 1)
    database.dispatch(
      `${id}:${index}`,
      [{ aggregateType: "e2e", aggregateId: id, eventType: "e2e.write", payload: "x".repeat(1024 * 1024) }],
      () => null,
    );
}

/** A process that waits for a line on stdin, so the parent decides when each step happens. */
function child(mode: string, profile: string) {
  const process_ = spawn(process.execPath, [...process.execArgv, import.meta.filename, mode, profile], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise<NodeJS.Signals | number | null>((done) =>
    process_.once("exit", (code, signal) => done(signal ?? code)),
  );
  const ready = new Promise<void>((done, fail) => {
    process_.stdout.once("data", () => done());
    process_.once("exit", () => fail(new Error(`The ${mode} process ended before it was ready.`)));
  });
  return { ready, exited, stop: () => process_.stdin.end("stop\n"), kill: () => process_.kill("SIGKILL") };
}

async function childMain(mode: string, profile: string): Promise<void> {
  const told = new Promise<void>((done) => process.stdin.once("data", () => done()));
  if (mode === "app") {
    const { database } = await open(profile);
    write(database, "app", 4);
    // The stop path of the app: a step that does not end in time, then the database.
    const teardown = new TeardownRegistry({ reportError: () => undefined, stepTimeoutMs: 200 });
    teardown.push(1, "a slow step", () => new Promise(() => undefined));
    teardown.push(2, "the database", () => database.close(), { afterAbandonedSteps: true });
    process.stdout.write("ready\n");
    await told;
    await teardown.runAll();
  } else {
    // As a script beside the server reads it: read-only, one query.
    const path = join(profile, "openbot.db");
    if (mode === "careful-reader" && !existsSync(`${path}-wal`)) {
      process.stdout.write("ready\n");
      await told;
    } else {
      const database = new DatabaseSync(path, { readOnly: true });
      database.prepare("SELECT COUNT(*) FROM schema_migrations").get();
      process.stdout.write("ready\n");
      await told;
      database.close();
    }
  }
  process.exit(0);
}

async function readOnce(mode: "reader" | "careful-reader", profile: string): Promise<void> {
  const reader = child(mode, profile);
  await reader.ready;
  reader.stop();
  await reader.exited;
}

const cases: { name: string; checked: boolean; stop: (profile: string) => Promise<void> }[] = [
  {
    name: "clean stop, with a shutdown step that timed out",
    checked: false,
    stop: async (profile) => {
      const app = child("app", profile);
      await app.ready;
      app.stop();
      await app.exited;
    },
  },
  {
    name: "killed process",
    checked: true,
    stop: async (profile) => {
      const app = child("app", profile);
      await app.ready;
      app.kill();
      await app.exited;
    },
  },
  {
    name: "clean stop, then a read-only reader",
    checked: true,
    stop: async (profile) => {
      const app = child("app", profile);
      await app.ready;
      app.stop();
      await app.exited;
      await readOnce("reader", profile);
    },
  },
  {
    name: "a read-only reader holds the file during the stop",
    checked: true,
    stop: async (profile) => {
      const app = child("app", profile);
      await app.ready;
      const reader = child("reader", profile);
      await reader.ready;
      app.stop();
      await app.exited;
      reader.stop();
      await reader.exited;
    },
  },
  {
    name: "clean stop, then a reader that needs the write-ahead log",
    checked: false,
    stop: async (profile) => {
      const app = child("app", profile);
      await app.ready;
      app.stop();
      await app.exited;
      await readOnce("careful-reader", profile);
    },
  },
];

async function main(): Promise<void> {
  const results: ({ name: string; expectedCheck: boolean; passed: boolean } & Start)[] = [];
  for (const entry of cases) {
    const profile = await mkdtemp(join(tmpdir(), "database-clean-stop-"));
    try {
      const first = await open(profile);
      write(first.database, "seed", sizeMb);
      first.database.close();
      await entry.stop(profile);
      const next = await open(profile);
      next.database.close();
      const passed = next.start.checked === entry.checked && walBytes(profile) === null;
      results.push({ name: entry.name, expectedCheck: entry.checked, passed, ...next.start });
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  }
  mkdirSync(OUT, { recursive: true });
  const report = { at: new Date().toISOString(), sizeMb, results };
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (results.some((result) => !result.passed)) process.exitCode = 1;
}

const [mode, profile] = process.argv.slice(2);
if (profile && (mode === "app" || mode === "reader" || mode === "careful-reader")) await childMain(mode, profile);
else await main();
