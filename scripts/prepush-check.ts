// Runs `bun run knip:check` before a push, only when the change can fail it. Knip fails on unused
// files, unused exports and dependency drift, and CI runs it first in the `Check` job, so a miss costs a
// whole CI run. Knip takes about 13 s and 0.8 GB, so it does not run on a change that cannot break it.
//
//   bun run check:prepush [--base=<ref>]
//
// It compares the working tree with the merge base of `origin/main` and `HEAD`, so it sees commits and
// uncommitted changes. Fetch `origin/main` first; `--base=<ref>` compares with another ref. It runs knip when the change:
//   - adds, deletes or renames a file (Markdown files do not count: knip reads no Markdown),
//   - changes the dependencies, the catalog or the scripts of any package.json,
//   - adds or removes an `export` line in a script file.
// Otherwise it prints one line and exits 0. It does not run `types:ratchet`: that check starts the type
// checker about 10 times.

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const BASE_REF = process.argv.find((argument) => argument.startsWith("--base="))?.slice(7) || "origin/main";
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|css)$/;
const EXPORT_LINE = /^[+-]\s*export\b/;
// The package.json keys that change what knip reports: the packages, how they resolve, and the commands
// that knip reads for binaries.
const KNIP_KEYS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
  "catalog",
  "catalogs",
  "workspaces",
  "overrides",
  "scripts",
] as const;

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function lines(output: string): string[] {
  return output.split("\n").filter((line) => line.length > 0);
}

function isMarkdown(path: string): boolean {
  return path.endsWith(".md");
}

/** The first knip-relevant key of a package.json that differs between two versions of its text. */
function changedKey(before: string | undefined, after: string): string | undefined {
  const old = before === undefined ? undefined : JSON.parse(before);
  const next = JSON.parse(after);
  return KNIP_KEYS.find((key) => JSON.stringify(old?.[key]) !== JSON.stringify(next[key]));
}

function baseFile(base: string, path: string): string | undefined {
  try {
    return git("show", `${base}:${path}`);
  } catch {
    return undefined;
  }
}

/** The reason knip can fail on this change, or `undefined` when it cannot. */
function findReason(): string | undefined {
  const base = git("merge-base", BASE_REF, "HEAD").trim();

  // Added and deleted files. `--no-renames` lists a moved file as a delete and an add.
  const statuses = lines(git("diff", "--name-status", "--no-renames", base));
  const untracked = lines(git("ls-files", "--others", "--exclude-standard")).map((path) => `A\t${path}`);
  for (const entry of [...statuses, ...untracked]) {
    const [status, path] = entry.split("\t");
    if ((status === "A" || status === "D") && path && !isMarkdown(path)) {
      return `the change ${status === "A" ? "adds" : "deletes or renames"} ${path}`;
    }
  }

  // Changed dependencies, catalog or scripts in any package.json.
  const manifests = statuses.flatMap((entry) => {
    const [status, path] = entry.split("\t");
    return status === "M" && path && (path === "package.json" || path.endsWith("/package.json")) ? [path] : [];
  });
  for (const path of manifests) {
    const key = changedKey(baseFile(base, path), readFileSync(resolve(ROOT, path), "utf8"));
    if (key) return `${path} changes "${key}"`;
  }

  // An added or removed `export` line.
  const changedScripts = statuses.flatMap((entry) => {
    const [status, path] = entry.split("\t");
    return status === "M" && path && SCRIPT_FILE.test(path) ? [path] : [];
  });
  if (changedScripts.length > 0) {
    const diff = lines(git("diff", "-U0", base, "--", ...changedScripts));
    if (diff.some((line) => EXPORT_LINE.test(line))) return "the change adds or removes an export";
  }
  return undefined;
}

function main(): number {
  try {
    git("rev-parse", "--verify", "--quiet", BASE_REF);
  } catch {
    process.stderr.write(`check:prepush: ${BASE_REF} not found. Run \`git fetch origin main\` first.\n`);
    return 1;
  }
  const reason = findReason();
  if (reason === undefined) {
    process.stdout.write(
      "check:prepush: skipped knip: no file added or deleted, no dependency change, no export change.\n",
    );
    return 0;
  }
  process.stdout.write(`check:prepush: running knip: ${reason}.\n`);
  const result = spawnSync(process.execPath, ["run", "knip:check"], { cwd: ROOT, stdio: "inherit" });
  return result.status ?? 1;
}

process.exitCode = main();
