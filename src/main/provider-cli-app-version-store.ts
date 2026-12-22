import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

/**
 * The app build that last started the provider CLI update checks. A different build, or none,
 * is an app upgrade: the first check then updates the managed provider CLIs with no offer (#3164).
 */
export type ProviderCliAppVersionStore = PreferenceStore<ProviderCliAppVersion>;

interface ProviderCliAppVersion {
  appVersion: string | null;
}

export function createProviderCliAppVersionStore(path: string): ProviderCliAppVersionStore {
  return new PreferenceStore<ProviderCliAppVersion>({
    path,
    defaultValue: { appVersion: null },
    decode: (parsed) =>
      isDynamicRecord(parsed) && parsed.version === 1 && isString(parsed.appVersion)
        ? { appVersion: parsed.appVersion }
        : null,
  });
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
