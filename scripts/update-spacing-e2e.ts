// Checks the spacing of automatic update restarts: the real `RequestedUpdate` and the real install
// record, with an updater that only counts its installs.
//   1. The record: unknown at the first start, set when a start finds another version, kept after that.
//   2. An automatic request (the install switch, the night, a `when-idle` request) waits for 3 hours
//      after the last install. A person who asks now (`timed`, `now`) does not, also while the
//      automatic restart waits.
//   3. One click restarts the host one time: a second request while it restarts is refused.
// `bun run test:update-resume`. Writes .openbot-build/update-spacing-e2e/report.json.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { NightWindow } from "../src/main/night-window";
import { MIN_INSTALL_SPACING_MS, RequestedUpdate } from "../src/main/requested-update";
import { recordUpdateInstall } from "../src/main/update-install-record";

const OUT = resolve(import.meta.dirname, "../.openbot-build/update-spacing-e2e");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "pokebots-update-spacing-"));
const checks: { name: string; detail: unknown }[] = [];
const report = { checks, passed: false };

async function check(name: string, run: () => unknown) {
  checks.push({ name, detail: await run() });
  process.stdout.write(`ok - ${name}\n`);
}

class Updater extends EventEmitter<{ status: [UpdateStatus] }> {
  installs = 0;
  status: UpdateStatus = {
    phase: "ready",
    currentVersion: "0.80.0+aaaaaaa",
    availableVersion: "0.80.0+bbbbbbb",
    progress: 100,
    checkedAt: null,
    message: null,
    errorCode: null,
  };
  getStatus = () => this.status;
  checkForUpdates = () => Effect.succeed(this.status);
  downloadUpdate = () => Effect.succeed(this.status);
  installUpdate = () =>
    Effect.sync(() => {
      this.installs += 1;
      this.status = { ...this.status, phase: "installing" };
    });
  setScheduledRestart = () => undefined;
  getAutoDownload = () => true;
  setAutoDownload = () => Effect.void;
}

/** A night that is open, so the install switch makes its schedule. */
const openNight: NightWindow = { isOpen: () => true, msUntilNext: () => 60_000 };

function host(options: { installedAgoMs: number | null; autoInstall?: boolean; night?: NightWindow }) {
  const updater = new Updater();
  const preference = {
    autoDownload: true,
    allowRemoteUpdates: true,
    autoInstall: options.autoInstall ?? false,
    autoUpdateProviders: false,
    keepAgentsRunning: false,
  };
  const update = new RequestedUpdate({
    updater,
    describeReadiness: () => ({ safeToRestart: true, reasons: [] }),
    preference,
    savePreference: (change) => Effect.succeed({ ...preference, ...change }),
    log: () => undefined,
    pollMs: 5,
    graceMs: 1,
    night: options.night,
    lastInstalledAt: options.installedAgoMs === null ? null : Date.now() - options.installedAgoMs,
  });
  return { updater, update };
}

const member = { id: "member-1", name: "Ada" };
const RECENT = 60_000;
/** Many polls of a waiting schedule, so a restart that does not wait would have happened. */
const settle = () => new Promise((done) => setTimeout(done, 150));
async function installed(updater: Updater) {
  const limit = Date.now() + 5_000;
  while (updater.installs === 0) {
    assert(Date.now() < limit, "The host did not restart.");
    await new Promise((done) => setTimeout(done, 5));
  }
}
async function close(update: RequestedUpdate) {
  await Effect.runPromise(update.dispose());
}

try {
  await check("the install record knows the time of a version change only", () => {
    const path = join(root, "record.json");
    const log = () => undefined;
    const first = recordUpdateInstall(path, "1", log, 1_000);
    const restarted = recordUpdateInstall(path, "1", log, 2_000);
    const updated = recordUpdateInstall(path, "2", log, 3_000);
    const restartedAgain = recordUpdateInstall(path, "2", log, 4_000);
    writeFileSync(path, "damaged");
    const damaged = recordUpdateInstall(path, "3", log, 5_000);
    assert.deepEqual([first, restarted, updated, restartedAgain, damaged], [null, null, 3_000, 3_000, null]);
    return { first, restarted, updated, restartedAgain, damaged };
  });

  for (const [name, options] of [
    ["the install switch", { autoInstall: true }],
    ["the night install", { autoInstall: true, night: openNight }],
  ] as const)
    await check(`${name} waits after a recent install, and installs after 3 hours`, async () => {
      const recent = host({ installedAgoMs: RECENT, ...options });
      await settle();
      const restart = recent.update.snapshot().restart;
      assert.equal(recent.updater.installs, 0);
      assert.deepEqual(restart?.waitingFor, ["other"]);
      await close(recent.update);
      const old = host({ installedAgoMs: MIN_INSTALL_SPACING_MS + 1_000, ...options });
      await installed(old.updater);
      await close(old.update);
      return { waiting: restart, installsAfter3Hours: old.updater.installs };
    });

  await check("a when-idle request waits after a recent install", async () => {
    const { updater, update } = host({ installedAgoMs: RECENT });
    await Effect.runPromise(update.requestWhenIdle(member));
    await Effect.runPromise(update.start(member, "when-idle"));
    await settle();
    const restart = update.snapshot().restart;
    assert.equal(updater.installs, 0);
    await close(update);
    return { restart };
  });

  for (const mode of ["timed", "now"] as const)
    await check(`a click (${mode}) installs one time, also while the automatic restart waits`, async () => {
      const { updater, update } = host({ installedAgoMs: RECENT, autoInstall: true, night: openNight });
      await settle();
      assert.equal(updater.installs, 0);
      await Effect.runPromise(update.start(member, mode));
      await installed(updater);
      await assert.rejects(Effect.runPromise(update.start(member, mode)));
      await settle();
      assert.equal(updater.installs, 1);
      await close(update);
      return { installs: updater.installs };
    });
  report.passed = true;
} finally {
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
