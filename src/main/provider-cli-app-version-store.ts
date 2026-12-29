import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

/**
 * The app build that last updated the managed provider CLIs at a start, and when. A different build,
 * or none, is an app upgrade: the first check then updates them with no offer (#3164, see
 * `providerCliAppUpgraded`).
 */
export type ProviderCliAppVersionStore = PreferenceStore<ProviderCliAppVersion>;

interface ProviderCliAppVersion {
  appVersion: string | null;
  /** Milliseconds. Null in a file from before the limit. */
  upgradedAt: number | null;
}

/** Pokebots ships many builds a day, so a new build of one version counts only once in this time. */
const SAME_VERSION_UPGRADE_EVERY_MS = 24 * 60 * 60_000;

export function createProviderCliAppVersionStore(path: string): ProviderCliAppVersionStore {
  return new PreferenceStore<ProviderCliAppVersion>({
    path,
    defaultValue: { appVersion: null, upgradedAt: null },
    decode: (parsed) =>
      isDynamicRecord(parsed) && parsed.version === 1 && isString(parsed.appVersion)
        ? {
            appVersion: parsed.appVersion,
            upgradedAt: typeof parsed.upgradedAt === "number" ? parsed.upgradedAt : null,
          }
        : null,
  });
}

/**
 * True when this start must update the managed provider CLIs. A new version does at once. A new build
 * of the same version does at most once a day.
 */
export function providerCliAppUpgraded(stored: ProviderCliAppVersion, build: string, now: number): boolean {
  if (stored.appVersion === build) return false;
  if (stored.appVersion?.split("+")[0] !== build.split("+")[0] || stored.upgradedAt === null) return true;
  // A clock that moved back must not hold the update for longer.
  return Math.abs(now - stored.upgradedAt) >= SAME_VERSION_UPGRADE_EVERY_MS;
}

/**
 * The app build that `appVersion` stores, such as "0.73.0+e35572dd84". Pokebots ships many builds of
 * one version, so the version alone does not show an upgrade. A Mac build has its commit from
 * `scripts/custom-build-install.sh`, and a server image has it in `OPENBOT_IMAGE_REVISION`. A build
 * with no commit, such as a development build, uses its version.
 */
export function providerCliAppBuild(version: string, commits: readonly (string | undefined)[]): string {
  const commit = commits.find((candidate) => candidate && /^[0-9a-f]{7,40}$/u.test(candidate));
  return commit ? `${version}+${commit}` : version;
}
