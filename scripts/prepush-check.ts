// Runs, before a push, the CI checks that a change most often fails and that the cheap local checks
// do not cover. A miss costs a whole CI run, so each one runs only when the change can fail it.
//
// 1. `bun run knip:check`. Knip fails on unused files, unused exports and dependency drift, and CI runs it
//    first in the `Check` job. It takes about 13 s and 0.8 GB.
// 2. The two type-aware Biome rules that `check:paths` leaves off for cost (`biome.agent.json`), on the
//    changed TypeScript files only. About 4 s and 2.2 GB.
// 3. The `types:ratchet` options (`tools/typescript/type-baseline.json`), for the changed TypeScript files
//    only. It runs the type checker once per option and per project that holds a changed file, about 10 s
//    each, and fails when a changed file has more errors than the baseline allows.
//
//   bun run check:prepush [--base=<ref>]
//
// It compares the working tree with the merge base of `origin/main` and `HEAD`, so it sees commits and
// uncommitted changes. Fetch `origin/main` first; `--base=<ref>` compares with another ref. It runs knip when the change:
//   - adds, deletes or renames a file (Markdown files do not count: knip reads no Markdown),
//   - changes the dependencies, the catalog or the scripts of any package.json,
//   - adds or removes an `export` line in a script file.
// Otherwise it skips knip. The type step skips when no TypeScript file changed. It does not run the
// whole `types:ratchet`: that starts the type checker about 10 times over every project.

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { typeCheckerScript } from "./type-checker";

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
function findReason(base: string): string | undefined {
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

function runKnip(base: string): number {
  const reason = findReason(base);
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

// The projects of `scripts/type-ratchet.ts`, with the folders whose files each one checks. A file in
// two projects is checked in the first; the ratchet counts its errors once either way.
const TYPE_PROJECTS: readonly (readonly [string, readonly string[]])[] = [
  ["tsconfig.node.json", ["scripts/", "src/backend/", "src/main/", "src/preload/", "packages/contracts/src/"]],
  ["tsconfig.web.json", ["src/renderer/", "packages/ui/src/"]],
  ["apps/auth-api/tsconfig.json", ["apps/auth-api/"]],
  ...["brand", "i18n", "logging", "telemetry", "team-client", "user-errors"].map(
    (name) => [`packages/${name}/tsconfig.json`, [`packages/${name}/`]] as const,
  ),
];
const TYPE_FILE = /\.tsx?$/;
const TYPE_ERROR_LINE = /^(.+?)\(\d+,\d+\): error TS\d+: /;

/** The changed TypeScript files that still exist, against `base`, with uncommitted ones. */
function changedTypeScriptFiles(base: string): string[] {
  const changed = lines(git("diff", "--name-only", "--diff-filter=AMR", base));
  const untracked = lines(git("ls-files", "--others", "--exclude-standard"));
  return [...new Set([...changed, ...untracked])].filter((path) => TYPE_FILE.test(path));
}

function runTypeRatchet(base: string): 0 | 1 {
  const files = changedTypeScriptFiles(base);
  const projects = TYPE_PROJECTS.filter(([, folders]) =>
    files.some((file) => folders.some((folder) => file.startsWith(folder))),
  ).map(([project]) => project);
  if (projects.length === 0) {
    process.stdout.write("check:prepush: skipped the type ratchet: no checked TypeScript file changed.\n");
    return 0;
  }
  const baseline: Record<string, Record<string, number>> = JSON.parse(
    readFileSync(resolve(ROOT, "tools/typescript/type-baseline.json"), "utf8"),
  );
  const changed = new Set(files);
  const failures: string[] = [];
  for (const [option, allowed] of Object.entries(baseline)) {
    for (const project of projects) {
      process.stdout.write(`check:prepush: type ratchet --${option} on ${project}.\n`);
      const result = spawnSync(
        process.execPath,
        [typeCheckerScript(), "--noEmit", "--pretty", "false", "--incremental", "false", "-p", project, `--${option}`],
        { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
      );
      const errors = result.stdout.split("\n").filter((line) => {
        const path = TYPE_ERROR_LINE.exec(line)?.[1];
        return path !== undefined && changed.has(path);
      });
      const counts = new Map<string, string[]>();
      for (const line of errors) {
        const path = TYPE_ERROR_LINE.exec(line)?.[1] ?? "";
        counts.set(path, [...(counts.get(path) ?? []), line]);
      }
      for (const [path, fileErrors] of counts) {
        if (fileErrors.length > (allowed[path] ?? 0))
          failures.push(...fileErrors.map((line) => `  --${option}: ${line}`));
      }
    }
  }
  if (failures.length === 0) return 0;
  process.stderr.write(
    `check:prepush: the type ratchet fails in CI on these changed files. Fix them; do not raise the baseline:\n${[...new Set(failures)].join("\n")}\n`,
  );
  return 1;
}

// The rules of `biome.json` that `biome.agent.json` turns off because each loads the whole repository.
const TYPE_AWARE_RULES = ["nursery/noFloatingPromises", "nursery/noMisleadingReturnType"];

function runTypeAwareLint(base: string): number {
  const files = changedTypeScriptFiles(base);
  if (files.length === 0) return 0;
  process.stdout.write(`check:prepush: running ${TYPE_AWARE_RULES.join(" and ")} on ${files.length} changed files.\n`);
  const result = spawnSync(
    process.execPath,
    [
      "x",
      "biome",
      "lint",
      ...TYPE_AWARE_RULES.map((rule) => `--only=${rule}`),
      "--max-diagnostics=50",
      "--no-errors-on-unmatched",
      ...files,
    ],
    { cwd: ROOT, stdio: "inherit" },
  );
  return result.status ?? 1;
}

function main(): number {
  try {
    git("rev-parse", "--verify", "--quiet", BASE_REF);
  } catch {
    process.stderr.write(`check:prepush: ${BASE_REF} not found. Run \`git fetch origin main\` first.\n`);
    return 1;
  }
  const base = git("merge-base", BASE_REF, "HEAD").trim();
  const results = [runKnip(base), runTypeAwareLint(base), runTypeRatchet(base)];
  return results.find((status) => status !== 0) ?? 0;
}

process.exitCode = main();
