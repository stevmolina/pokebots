// The types of `custom-app-delta.mjs`, which stays plain JavaScript: the Mac job runs it without a build.
export const RESOURCE_FOLDERS: readonly string[];
export function verifyMacManifest(
  text: string,
  keys: readonly string[],
  commit: string,
): {
  commit: string;
  sequence: number;
  mac: { nativeShellHash: string; files: { path: string; sha256: string; size: number; executable?: boolean }[] };
};
