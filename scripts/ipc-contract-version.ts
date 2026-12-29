// The version of the contract between the renderer and the rest of the app. The app build compiles it
// into the main process (`electron.vite.config.ts`), and `publish-update-manifest.ts` puts it in each
// signed manifest. The app takes a UI update only when both are equal.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const CONTRACT_FOLDERS = ["src/preload", "packages/contracts/src"];
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\/(__tests__|__fixtures__|test-fixtures)\//u;

const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

/** A hash over the path and content of each tracked file of the contract that is no test. */
export function ipcContractVersion(root: string): string {
  const paths = execFileSync("git", ["ls-files", "-z", "--", ...CONTRACT_FOLDERS], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((path) => path && !TEST_FILE.test(path))
    // By code unit, not by locale: the same order on each system.
    .sort();
  if (paths.length === 0) throw new Error(`No contract files in ${root}.`);
  return hash(paths.map((path) => `${path}\0${hash(readFileSync(join(root, path)))}\n`).join(""));
}

/** `git rev-list --count`, or null in a shallow clone, which cannot count its history. */
export function buildSequence(root: string, commit: string): number | null {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  return git("rev-parse", "--is-shallow-repository") === "false" ? Number(git("rev-list", "--count", commit)) : null;
}
