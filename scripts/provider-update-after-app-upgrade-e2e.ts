// Starts the real `ProviderRuntimeManager` the way main does after an app upgrade (#3164), with an
// older managed copy of some provider CLIs on disk and no network. Checks that the first update check
// starts the update of each managed CLI with no offer shown first, leaves a CLI the user installed
// and an off provider alone, and that a start with no upgrade only offers the update. An off provider
// gets no offer until it is turned on, and loses it when it is turned off again (#3319). Also checks
// that the stored app build that decides "upgrade" is read back, and that two builds of one version differ.
// A new build of the same version counts at most once a day; a new version counts at once, and a file
// from before that limit is still read.
// With the "Update providers automatically" switch on, each check updates the managed CLIs with no
// offer, and turning the switch on starts the update at once. A CLI the user installed, a CLI that
// `OPENBOT_<PROVIDER>_PATH` points at and an off provider stay untouched. The switch is on by default
// in the update preference file and is read back after a save.
// `bun scripts/provider-update-after-app-upgrade-e2e.ts`.
// Writes .openbot-build/provider-update-after-app-upgrade-e2e/report.json.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { ManagedProviderId } from "@pokebots/contracts/agent-providers";
import type { ProviderRuntimeSnapshot } from "@pokebots/contracts/ipc";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  createProviderCliAppVersionStore,
  providerCliAppBuild,
  providerCliAppUpgraded,
} from "../src/main/provider-cli-app-version-store";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { readUpdatePreference, writeUpdatePreference } from "../src/main/update-preference-store";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-update-after-app-upgrade-e2e");
const WAIT_MS = 15_000;
const OLD_VERSION = "0.0.1";
/** Managed copy, updated after an upgrade. */
const MANAGED: ManagedProviderId = "opencode";
/** Managed copy too, but the agent runs a CLI the user installed. */
const SYSTEM: ManagedProviderId = "claude";
/** Managed copy of a provider the user turned off. */
const OFF: ManagedProviderId = "grok";
/** Managed copy, but `OPENBOT_CODEX_PATH` points the agent at another CLI. */
const CONFIGURED: ManagedProviderId = "codex";

interface Report {
  passed: boolean;
  versionStore?: { missing: string | null; saved: string | null; savedAt: number | null };
  upgradeLimit?: Record<string, boolean>;
  appBuild?: { mac: string; server: string; development: string };
  upgrade?: {
    phases: Record<string, string[]>;
    offeredBeforeUpdate: boolean;
    systemOffer: string | null;
  };
  noUpgrade?: {
    phases: Record<string, string[]>;
    offer: string | null;
    offOffer: string | null;
    offerAfterOn: string | null;
    offerAfterOff: string | null;
  };
  autoUpdatePreference?: { missing: boolean; olderFile: boolean; saved: boolean };
  autoUpdate?: {
    offOffer: string | null;
    offPhases: Record<string, string[]>;
    turnedOnPhases: Record<string, string[]>;
    onFromStart: { offeredBeforeUpdate: boolean; duringCheckOffer: string | null; phases: Record<string, string[]> };
  };
}

const root = await mkdtemp(join(tmpdir(), "openbot-provider-update-after-app-upgrade-e2e-"));
const report: Report = { passed: false };
/** Whether the user turned `OFF` on, as the provider switch file says. */
let offTurnedOn = false;
/** The "Update providers automatically" switch, as the update preference file says. */
let autoUpdateOn = false;

/** The first status that `check` accepts, or a failure after `WAIT_MS`. */
function nextStatus(
  manager: ProviderRuntimeManager,
  label: string,
  check: (snapshot: ProviderRuntimeSnapshot) => boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), WAIT_MS);
    const listener = (snapshot: ProviderRuntimeSnapshot) => {
      if (!check(snapshot)) return;
      clearTimeout(timer);
      manager.off("status", listener);
      resolve();
    };
    manager.on("status", listener);
  });
}

/** A manager with no network and an older copy of each named provider in its store. */
async function startManager(name: string, providers: ManagedProviderId[]) {
  const manager = new ProviderRuntimeManager({
    root: join(root, name),
    isProviderOn: (provider) => provider !== OFF || offTurnedOn,
    autoUpdateProviders: () => autoUpdateOn,
    automaticStartDelayMs: 0,
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });
  for (const provider of providers) {
    const pinned = manager.executablePath(provider);
    assert.ok(pinned, "this platform has managed runtimes");
    const bin = join(dirname(dirname(dirname(pinned))), OLD_VERSION, "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, basename(pinned)), "#!/bin/sh\n", { mode: 0o755 });
  }
  await runCauseEffect(manager.initialize());
  const snapshots: ProviderRuntimeSnapshot[] = [];
  manager.on("status", (snapshot) => snapshots.push(snapshot));
  return { manager, snapshots };
}

function phases(snapshots: ProviderRuntimeSnapshot[]): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const provider of [MANAGED, SYSTEM, OFF, CONFIGURED]) {
    result[provider] = snapshots
      .map((snapshot) => snapshot.providers[provider].phase)
      .filter((phase, index, all) => phase !== all[index - 1]);
  }
  return result;
}

const managers: ProviderRuntimeManager[] = [];
try {
  const versionPath = join(root, "openbot-provider-cli-app-version-v1.json");
  const missing = createProviderCliAppVersionStore(versionPath);
  await runCauseEffect(missing.load());
  const before = missing.get().appVersion;
  await runCauseEffect(missing.set({ appVersion: "9.9.9", upgradedAt: 1_000 }));
  const saved = createProviderCliAppVersionStore(versionPath);
  await runCauseEffect(saved.load());
  report.versionStore = { missing: before, saved: saved.get().appVersion, savedAt: saved.get().upgradedAt };
  assert.equal(report.versionStore.missing, null, "no stored version reads as an upgrade");
  assert.equal(report.versionStore.saved, "9.9.9", "the app version is read back on the next start");
  assert.equal(report.versionStore.savedAt, 1_000, "the time of the upgrade is read back");

  const olderVersionPath = join(root, "older-provider-cli-app-version.json");
  await writeFile(olderVersionPath, JSON.stringify({ version: 1, appVersion: "9.9.9+aaaaaaa" }));
  const older = createProviderCliAppVersionStore(olderVersionPath);
  await runCauseEffect(older.load());
  const now = 100 * 24 * 60 * 60_000;
  const hoursAgo = (hours: number) => ({ appVersion: "9.9.9+aaaaaaa", upgradedAt: now - hours * 60 * 60_000 });
  report.upgradeLimit = {
    olderFile: providerCliAppUpgraded(older.get(), "9.9.9+bbbbbbb", now),
    sameBuild: providerCliAppUpgraded(hoursAgo(48), "9.9.9+aaaaaaa", now),
    newBuildAfterOneHour: providerCliAppUpgraded(hoursAgo(1), "9.9.9+bbbbbbb", now),
    newBuildAfterADay: providerCliAppUpgraded(hoursAgo(24), "9.9.9+bbbbbbb", now),
    newVersionAfterOneHour: providerCliAppUpgraded(hoursAgo(1), "9.9.10+bbbbbbb", now),
    clockMovedBack: providerCliAppUpgraded(hoursAgo(-48), "9.9.9+bbbbbbb", now),
  };
  assert.deepEqual(report.upgradeLimit, {
    olderFile: true,
    sameBuild: false,
    newBuildAfterOneHour: false,
    newBuildAfterADay: true,
    newVersionAfterOneHour: true,
    clockMovedBack: true,
  });

  report.appBuild = {
    mac: providerCliAppBuild("9.9.9", ["e35572dd84eb541a38bf4258e0598c24c759f332", undefined]),
    server: providerCliAppBuild("9.9.9", ["", "6d9cf6c09452782465756dbe5c3e6584467bcfc2"]),
    development: providerCliAppBuild("9.9.9", ["", "unknown"]),
  };
  assert.notEqual(report.appBuild.mac, saved.get().appVersion, "a new build of the same version is an upgrade");
  assert.notEqual(report.appBuild.server, report.appBuild.mac, "two commits of one version are two builds");
  assert.equal(report.appBuild.development, "9.9.9", "a build with no commit uses its version");

  const upgrade = await startManager("upgrade", [MANAGED, SYSTEM, OFF]);
  managers.push(upgrade.manager);
  assert.equal(upgrade.manager.getStatus().providers[MANAGED].version, OLD_VERSION);
  upgrade.manager.setSystemVersion(SYSTEM, OLD_VERSION);
  // Main forwards status to the renderer only from here, as `application-services.ts` does.
  upgrade.snapshots.length = 0;
  const updateEnded = nextStatus(
    upgrade.manager,
    "the managed update to end",
    (snapshot) => snapshot.providers[MANAGED].phase === "download-error",
  );
  upgrade.manager.startUpdateChecks({ updateInstalled: true });
  // The release check is still on its way: only the CLI that it will update has no offer.
  const duringCheck = upgrade.manager.getStatus().providers;
  assert.equal(duringCheck[MANAGED].availableVersion ?? null, null, "the CLI to update is not offered");
  assert.notEqual(duringCheck[SYSTEM].availableVersion ?? null, null, "a CLI the user installed stays offered");
  await runCauseEffect(upgrade.manager.checkForUpdates()).catch(() => undefined);
  await updateEnded;
  const firstDownload = upgrade.snapshots.findIndex((snapshot) => snapshot.providers[MANAGED].phase === "downloading");
  const upgraded = {
    phases: phases(upgrade.snapshots),
    offeredBeforeUpdate: upgrade.snapshots
      .slice(0, firstDownload === -1 ? undefined : firstDownload)
      .some((snapshot) => (snapshot.providers[MANAGED].availableVersion ?? null) !== null),
    systemOffer: upgrade.manager.getStatus().providers[SYSTEM].availableVersion ?? null,
  };
  report.upgrade = upgraded;
  assert.notEqual(firstDownload, -1, "the managed CLI update starts on its own");
  assert.equal(upgraded.offeredBeforeUpdate, false, "no offer is shown before the update starts");
  assert.ok(!upgraded.phases[SYSTEM]?.includes("downloading"), "a CLI the user installed is left alone");
  assert.ok(!upgraded.phases[OFF]?.includes("downloading"), "an off provider is left alone");
  assert.notEqual(upgraded.systemOffer, null, "a CLI the user installed keeps its offer");

  const noUpgrade = await startManager("no-upgrade", [MANAGED, OFF]);
  managers.push(noUpgrade.manager);
  noUpgrade.manager.startUpdateChecks();
  await runCauseEffect(noUpgrade.manager.checkForUpdates()).catch(() => undefined);
  const offOffer = noUpgrade.manager.getStatus().providers[OFF].availableVersion ?? null;
  // Main sends the offers again when the user turns a provider on or off, as `saveProviderUse` does.
  offTurnedOn = true;
  await runCauseEffect(noUpgrade.manager.providerUseChanged());
  const offerAfterOn = noUpgrade.snapshots.at(-1)?.providers[OFF].availableVersion ?? null;
  offTurnedOn = false;
  await runCauseEffect(noUpgrade.manager.providerUseChanged());
  const offerAfterOff = noUpgrade.snapshots.at(-1)?.providers[OFF].availableVersion ?? null;
  const notUpgraded = {
    phases: phases(noUpgrade.snapshots),
    offer: noUpgrade.manager.getStatus().providers[MANAGED].availableVersion ?? null,
    offOffer,
    offerAfterOn,
    offerAfterOff,
  };
  report.noUpgrade = notUpgraded;
  assert.ok(!notUpgraded.phases[MANAGED]?.includes("downloading"), "with no upgrade nothing downloads");
  assert.notEqual(notUpgraded.offer, null, "with no upgrade the update is offered");
  assert.equal(notUpgraded.offOffer, null, "an off provider is not offered an update");
  assert.notEqual(notUpgraded.offerAfterOn, null, "turning the provider on offers the update at once");
  assert.equal(notUpgraded.offerAfterOff, null, "turning it off again takes the offer back at once");

  const preferencePath = join(root, "openbot-update-preference-v1.json");
  const missingPreference = await runCauseEffect(readUpdatePreference(preferencePath));
  // A file from a release before the switch existed.
  await writeFile(
    preferencePath,
    JSON.stringify({ version: 1, autoDownload: true, allowRemoteUpdates: true, autoInstall: true }),
  );
  const olderPreference = await runCauseEffect(readUpdatePreference(preferencePath));
  await runCauseEffect(writeUpdatePreference(preferencePath, { autoUpdateProviders: false }));
  const savedPreference = await runCauseEffect(readUpdatePreference(preferencePath));
  report.autoUpdatePreference = {
    missing: missingPreference.autoUpdateProviders,
    olderFile: olderPreference.autoUpdateProviders,
    saved: savedPreference.autoUpdateProviders,
  };
  assert.equal(report.autoUpdatePreference.missing, true, "the switch is on by default");
  assert.equal(missingPreference.autoInstall, true, "the app installs updates by itself by default");
  assert.equal(report.autoUpdatePreference.olderFile, true, "an older preference file reads as on");
  assert.equal(olderPreference.autoInstall, true, "the other switches of an older file are kept");
  assert.equal(report.autoUpdatePreference.saved, false, "a user who turns the switch off keeps it off");
  assert.equal(savedPreference.autoInstall, true, "a save of the switch keeps the other switches");
  await runCauseEffect(writeUpdatePreference(preferencePath, { autoInstall: false }));
  await runCauseEffect(writeUpdatePreference(preferencePath, { autoDownload: true }));
  const declined = await runCauseEffect(readUpdatePreference(preferencePath));
  assert.equal(declined.autoInstall, false, "a user who turns the automatic install off keeps it off");

  process.env[`OPENBOT_${CONFIGURED.toUpperCase()}_PATH`] = join(root, "own-codex");
  try {
    // Off: the check only offers the update, as before.
    autoUpdateOn = false;
    const auto = await startManager("auto-update", [MANAGED, SYSTEM, OFF, CONFIGURED]);
    managers.push(auto.manager);
    auto.manager.setSystemVersion(SYSTEM, OLD_VERSION);
    auto.snapshots.length = 0;
    auto.manager.startUpdateChecks();
    await runCauseEffect(auto.manager.checkForUpdates()).catch(() => undefined);
    const offOffer = auto.manager.getStatus().providers[MANAGED].availableVersion ?? null;
    const offPhases = phases(auto.snapshots);
    assert.ok(!offPhases[MANAGED]?.includes("downloading"), "with the switch off nothing downloads");
    assert.notEqual(offOffer, null, "with the switch off the update is offered");

    // Turned on: the update that the last check found starts at once, with the Update button's download.
    const turnedOnEnded = nextStatus(
      auto.manager,
      "the automatic update to end",
      (snapshot) => snapshot.providers[MANAGED].phase === "download-error",
    );
    auto.snapshots.length = 0;
    autoUpdateOn = true;
    await runCauseEffect(auto.manager.autoUpdateProvidersChanged());
    await turnedOnEnded;
    const turnedOnPhases = phases(auto.snapshots);
    assert.ok(turnedOnPhases[MANAGED]?.includes("downloading"), "turning the switch on starts the update");
    for (const provider of [SYSTEM, OFF, CONFIGURED])
      assert.ok(!turnedOnPhases[provider]?.includes("downloading"), `${provider} is left alone`);

    // On from the start: each check updates with no offer shown first.
    const onStart = await startManager("auto-update-on", [MANAGED, SYSTEM, OFF, CONFIGURED]);
    managers.push(onStart.manager);
    onStart.manager.setSystemVersion(SYSTEM, OLD_VERSION);
    onStart.snapshots.length = 0;
    const onStartEnded = nextStatus(
      onStart.manager,
      "the automatic update to end",
      (snapshot) => snapshot.providers[MANAGED].phase === "download-error",
    );
    onStart.manager.startUpdateChecks();
    const duringCheckOffer = onStart.manager.getStatus().providers[MANAGED].availableVersion ?? null;
    await runCauseEffect(onStart.manager.checkForUpdates()).catch(() => undefined);
    await onStartEnded;
    const firstDownload = onStart.snapshots.findIndex(
      (snapshot) => snapshot.providers[MANAGED].phase === "downloading",
    );
    const onFromStart = {
      offeredBeforeUpdate: onStart.snapshots
        .slice(0, firstDownload === -1 ? undefined : firstDownload)
        .some((snapshot) => (snapshot.providers[MANAGED].availableVersion ?? null) !== null),
      duringCheckOffer,
      phases: phases(onStart.snapshots),
    };
    report.autoUpdate = { offOffer, offPhases, turnedOnPhases, onFromStart };
    assert.notEqual(firstDownload, -1, "with the switch on the check starts the update");
    assert.equal(duringCheckOffer, null, "with the switch on the CLI to update is not offered");
    assert.equal(onFromStart.offeredBeforeUpdate, false, "no offer is shown before the automatic update");
    for (const provider of [SYSTEM, OFF, CONFIGURED])
      assert.ok(!onFromStart.phases[provider]?.includes("downloading"), `${provider} is left alone`);
    assert.notEqual(
      onStart.manager.getStatus().providers[SYSTEM].availableVersion ?? null,
      null,
      "a CLI the user installed keeps its offer",
    );
  } finally {
    delete process.env[`OPENBOT_${CONFIGURED.toUpperCase()}_PATH`];
    autoUpdateOn = false;
  }

  report.passed = true;
} finally {
  for (const manager of managers) await runCauseEffect(manager.stop()).catch(() => undefined);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
