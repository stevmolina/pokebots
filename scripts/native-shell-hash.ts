// The hash of everything that a Mac app holds outside `out/**` and `resources/**`. Two commits with
// one hash differ only in files that the update job can replace in an app it already has
// (`scripts/custom-app-delta.mjs`), so they need no Mac build. A wrong "same" gives a broken app, a
// wrong "different" only costs a build: when in doubt, a file is in the list.
//
//   node scripts/native-shell-hash.ts                  print the hash
//   node scripts/native-shell-hash.ts --identity <file> also write the identity of this build
//
// The identity goes into the app as `Contents/Resources/build-identity.json`. It runs with Node or
// Bun and needs no installed packages.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Tracked files and folders that decide what is in the bundle. `build/` and `patches/` as a whole:
// a part that the builder config does not use costs one build, a missed part costs a broken app.
const INPUTS = [
  "bun.lock",
  "bunfig.toml",
  "LICENSE",
  "NOTICE",
  "electron-builder.custom.yml",
  "native-runtime.lock.json",
  "build",
  "patches",
  ".github/actions/setup-bun",
  ".github/workflows/pokebots-mac-build.yml",
  "scripts/custom-build-install.sh",
  "scripts/native-shell-hash.ts",
  "scripts/macos-photo-picker.swift",
  "packages/contracts/src/speech-models.ts",
];

// The scripts that download, check or compile native parts. The files that they import count too.
const PREPARE_SCRIPTS = [
  "scripts/build-macos-photo-picker.ts",
  "scripts/prepare-voice.ts",
  "scripts/prepare-remote-desktop-runtime.ts",
  "scripts/custom-install-remote-desktop-runtime.ts",
  "scripts/verify-remote-desktop-runtime.ts",
  "scripts/install-cua-driver.ts",
  "scripts/install-electron.ts",
  "scripts/electron-dist-cache.ts",
  "scripts/stamp-install.ts",
];

// The `package.json` scripts that the Mac build runs. The other scripts change nothing in the app.
const BUILD_COMMANDS = [
  "postinstall",
  "build",
  "voice:prepare-runtime",
  "prepare:remote-desktop-runtime",
  "verify:remote-desktop-runtime",
  "prepare:cua-driver",
  "prepare:macos-photo-picker",
];

const RELATIVE_IMPORT = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["'](\.[^"']+)["']/gu;

/** The prepare scripts and each file of the repository that they import with a relative path. */
function importedFiles(root: string): string[] {
  const seen = new Set<string>();
  const queue = [...PREPARE_SCRIPTS];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, specifier = ""] of readFileSync(join(root, file), "utf8").matchAll(RELATIVE_IMPORT)) {
      const target = posix.join(posix.dirname(file), specifier);
      const found = ["", ".ts", ".tsx", ".mjs", "/index.ts"]
        .map((suffix) => `${target}${suffix}`)
        .find((candidate) => /\.(?:ts|tsx|mjs|json)$/u.test(candidate) && existsSync(join(root, candidate)));
      if (found) queue.push(found);
    }
  }
  return [...seen];
}

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

export function nativeShellHash(root: string): string {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const tracked = git("ls-files", "-z", "--", ...INPUTS)
    .split("\0")
    .filter(Boolean);
  if (tracked.length === 0) throw new Error(`No native parts in ${root}.`);
  const paths = [...new Set([...tracked, ...importedFiles(root)])].sort();
  const { scripts, ...manifest } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const commands = BUILD_COMMANDS.map((name) => [name, scripts?.[name] ?? null]);
  const lines = paths.map((path) => `${path}\0${sha256(readFileSync(join(root, path)))}\n`);
  return sha256(`package.json\0${JSON.stringify([manifest, commands])}\n${lines.join("")}`);
}

/** What one build is: its commit, its commit count (null in a shallow clone) and its native parts. */
export function buildIdentity(root: string) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const commit = git("rev-parse", "HEAD");
  const shallow = git("rev-parse", "--is-shallow-repository") !== "false";
  const sequence = shallow ? null : Number(git("rev-list", "--count", commit));
  return { schema: 1, commit, sequence, nativeShellHash: nativeShellHash(root) };
}

const script = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(script)) {
  const root = resolve(dirname(script), "..");
  const [option, file] = process.argv.slice(2);
  if (option === undefined) process.stdout.write(`${nativeShellHash(root)}\n`);
  else if (option === "--identity" && file) {
    const identity = buildIdentity(root);
    mkdirSync(dirname(resolve(file)), { recursive: true });
    writeFileSync(file, `${JSON.stringify(identity)}\n`);
    process.stdout.write(`${identity.nativeShellHash}\n`);
  } else throw new Error("Usage: node scripts/native-shell-hash.ts [--identity <file>]");
}
