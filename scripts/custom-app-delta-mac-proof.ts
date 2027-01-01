// The proof on a real Mac that a small update gives an app that opens. Only the Mac build workflow
// runs it, on a pull request, after it built the app and put it in `/Applications`. It never runs on
// a Mac with a Pokebots that a person uses: it replaces `/Applications/Pokebots.app`.
//
//   1. The `out/**` and `resources/**` of the built app are the files of this checkout, so a manifest
//      from a build on another computer names the right files.
//   2. A manifest for a changed copy of them, signed with a test key, served on this computer.
//   3. The built app is signed with the job's signing step (the workflow made the certificate) and
//      opened. Its keychain item and data then go (see `forget`).
//   4. `scripts/custom-app-delta.mjs` makes the new app, signed the same way.
//   5. The new app writes `started` with the new commit: Electron accepted the new app.asar, and the
//      main process read its commit from `build-identity.json`.
//
//   bun scripts/custom-app-delta-mac-proof.ts [<out hashes of a Linux build>]
// Writes .openbot-build/custom-app-delta-mac-proof/report.json.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { extractFile, listPackage, uncacheAll } from "@electron/asar";
import { createPokebotsLogger } from "@pokebots/logging";
import { macResourceFolders, signUpdate } from "./publish-update-manifest";

const run = promisify(execFile);
const logger = createPokebotsLogger("custom-app-delta-mac-proof");
const repo = resolve(import.meta.dirname, "..");
const app = "/Applications/Pokebots.app";
const out = join(repo, ".openbot-build", "custom-app-delta-mac-proof");
const state = join(homedir(), ".local", "state", "pokebots-autoupdate");
const root = mkdtempSync(join(tmpdir(), "pokebots-delta-proof-"));
assert(process.env.GITHUB_ACTIONS, "This replaces the installed app, so it runs only on GitHub.");

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Each file under `<base>/<folder>`, as `<folder>/<path>` with its hash. */
function hashes(base: string, folder: string): [string, string][] {
  const start = join(base, folder);
  if (!existsSync(start)) return [];
  return readdirSync(start, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [relative(base, path), sha256(readFileSync(path))];
    });
}

const folders = await macResourceFolders(repo);
const resources = join(app, "Contents", "Resources");
const identity = () => JSON.parse(readFileSync(join(resources, "build-identity.json"), "utf8"));
const built = identity();

// 1. The app holds the files of this checkout.
const archive = join(resources, "app.asar");
uncacheAll();
const packed = listPackage(archive, { isPack: true })
  .map((line) => line.replace(/^\s*(?:pack|unpack)\s*:\s*\//u, ""))
  .filter((name) => name.startsWith("out/"));
const source = hashes(repo, "out");
for (const [path, hash] of source) assert.equal(sha256(extractFile(archive, path)), hash, `${path} in app.asar`);
const sourceNames = new Set(source.map(([path]) => path));
const extra = packed.filter(
  (name) => !sourceNames.has(name) && [...sourceNames].every((file) => !file.startsWith(`${name}/`)),
);
assert.deepEqual(extra, [], "app.asar has files that out/ does not have");
const byName = (a: [string, string], b: [string, string]) => a[0].localeCompare(b[0]);
for (const folder of folders) {
  assert.deepEqual(
    hashes(resources, folder).sort(byName),
    hashes(join(repo, "resources"), folder).sort(byName),
    `${folder} in the app`,
  );
}

// Information only: a build on Linux (the publish job) and this Mac build.
let linux: { differing: string[] } | undefined;
const linuxFile = process.argv[2];
if (linuxFile && existsSync(linuxFile)) {
  const other = new Map<string, string>(JSON.parse(readFileSync(linuxFile, "utf8")));
  linux = { differing: source.filter(([path, hash]) => other.get(path) !== hash).map(([path]) => path) };
}

// 2. A changed copy, as a later commit would build it.
const next = join(root, "next");
cpSync(join(repo, "out"), join(next, "out"), { recursive: true });
cpSync(join(repo, "resources"), join(next, "resources"), { recursive: true });
for (const file of ["out/main/index.js", "out/main/agent-database-host.js", "out/preload/index.cjs"]) {
  appendFileSync(join(next, file), "\n// delta proof\n");
}
appendFileSync(join(next, "out/renderer/index.html"), "<!-- delta proof -->\n");
mkdirSync(join(next, "resources", "agent-import"), { recursive: true });
writeFileSync(join(next, "resources", "agent-import", "delta-proof.txt"), "delta proof\n");
const deleted = hashes(next, "resources/plugin-catalog")[0]?.[0];
assert(deleted);
rmSync(join(next, deleted));

const keys = generateKeyPairSync("ed25519");
const served = join(root, "served");
const commit = "d".repeat(40);
await signUpdate({
  rendererFolder: join(next, "out", "renderer"),
  folder: served,
  commit,
  createdAt: new Date().toISOString(),
  sequence: (built.sequence ?? 1) + 1,
  ipcContractVersion: "c".repeat(64),
  privateKey: keys.privateKey,
  compressionLevel: 3,
  mac: { root: next, nativeShellHash: built.nativeShellHash },
});
let downloadedBytes = 0;
const server = createServer((request, response) => {
  const path = (request.url ?? "/").slice(1);
  const file = join(served, path);
  if (!/^(?:commits|files)\/[0-9a-z.]+$/u.test(path) || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  const bytes = readFileSync(file);
  downloadedBytes += bytes.byteLength;
  response.end(bytes);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
assert(address && typeof address === "object");

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const running = () => {
  try {
    execFileSync("pgrep", ["-f", `${app}/Contents/`]);
    return true;
  } catch {
    return false;
  }
};
/** Waits until no process of the app runs. While one holds the single-instance lock, a new app quits. */
async function quit(pid?: number) {
  if (pid) process.kill(pid);
  for (let turn = 0; running(); turn += 1) {
    assert(turn < 60, "The app does not quit.");
    await pause(500);
  }
}
/** The signing step of the update job, with the certificate that the workflow made. */
const sign = (target: string) =>
  execFileSync("bash", [join(repo, "scripts", "custom-build-install.sh"), "--sign", target], { cwd: repo });
/** Opens the installed app, waits for its start marker and checks that it stays. Returns its pid. */
async function open(commit: string): Promise<number> {
  const marker = join(state, "started");
  mkdirSync(state, { recursive: true });
  rmSync(marker, { force: true });
  const started = performance.now();
  execFileSync("open", [app]);
  while (!(existsSync(marker) && readFileSync(marker, "utf8").includes("\n"))) {
    if (performance.now() - started > 60_000) {
      // A system prompt or a crash report shows on the screen.
      mkdirSync(out, { recursive: true });
      execFileSync("screencapture", ["-x", join(out, "failed.png")]);
      assert.fail("The app wrote no start marker.");
    }
    await pause(500);
  }
  const [pid, reported] = readFileSync(marker, "utf8").trim().split(" ");
  assert.equal(reported, commit, "The app reported another commit.");
  await pause(3_000);
  process.kill(Number(pid), 0);
  return Number(pid);
}

/**
 * The keychain item and the data of the test app go. macOS asks for the password when a build with
 * another code hash reads the item of an earlier one, also with one self-signed certificate that the
 * runner trusts (seen here on 2026-12-29). So this proof does not show what that prompt does after
 * an update.
 */
function forget() {
  try {
    execFileSync("security", ["delete-generic-password", "-s", "OpenBot Safe Storage"], { stdio: "ignore" });
  } catch {
    // The app before made no item.
  }
  rmSync(join(homedir(), "Library", "Application Support", "Pokebots"), { recursive: true, force: true });
}

// 3. The built app, signed as on a Mac with the job, starts.
await quit();
forget();
sign(app);
await quit(await open(built.commit));

// 4. The helper, as the job runs it.
const env = {
  ...process.env,
  POKEBOTS_DELTA_TEST: "1",
  POKEBOTS_DELTA_TEST_URL: `http://127.0.0.1:${address.port}`,
  POKEBOTS_DELTA_TEST_PUBLIC_KEY: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
};
const helper = async (command: string, ...args: string[]) => {
  const all = [join(repo, "scripts", "custom-app-delta.mjs"), command, "--commit", commit, "--keys", "unused", ...args];
  return (await run("node", all, { env })).stdout.trim();
};
const manifest = join(root, "manifest.json");
const target = join(root, "made", "Pokebots.app");
let started = performance.now();
assert.equal(await helper("plan", "--installed", app, "--manifest", manifest), "base installed");
const counts = JSON.parse(await helper("apply", "--manifest", manifest, "--base", app, "--out", target));
const applyMs = Math.round(performance.now() - started);
server.close();

started = performance.now();
sign(target);
const signMs = Math.round(performance.now() - started);
assert(!existsSync(join(target, "Contents", "Resources", deleted.slice("resources/".length))));

// 5. The new app starts, and reports the new commit.
forget();
rmSync(app, { recursive: true });
execFileSync("ditto", [target, app]);
started = performance.now();
const pid = await open(commit);
const startMs = Math.round(performance.now() - started);
mkdirSync(out, { recursive: true });
execFileSync("screencapture", ["-x", join(out, "opened.png")]);
await quit(pid);
assert.equal(identity().commit, commit);

const report = { ...counts, serverBytes: downloadedBytes, applyMs, signMs, startMs, linux };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
logger.info("A small update made an app that opens.", report);
rmSync(root, { recursive: true, force: true });
