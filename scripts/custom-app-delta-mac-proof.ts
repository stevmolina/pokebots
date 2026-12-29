// The proof on a real Mac that a small update gives an app that opens. Only the Mac build workflow
// runs it, on a pull request, after it built the app and put it in `/Applications`. It never runs on
// a Mac with a Pokebots that a person uses: it replaces `/Applications/Pokebots.app`.
//
//   1. The `out/**` and `resources/**` of the built app are the files of this checkout, so a manifest
//      from a build on another computer names the right files.
//   2. A manifest for a changed copy of them, signed with a test key, served on this computer.
//   3. `scripts/custom-app-delta.mjs` makes the new app. An ad hoc signature, then `open`.
//   4. The app writes `started` with the new commit: Electron accepted the new app.asar, and the main
//      process read its commit from `build-identity.json`.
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
import { createOpenBotLogger } from "@pokebots/logging";
import { macResourceFolders, signUpdate } from "./publish-update-manifest";

const run = promisify(execFile);
const logger = createOpenBotLogger("custom-app-delta-mac-proof");
const repo = resolve(import.meta.dirname, "..");
const app = "/Applications/Pokebots.app";
const out = join(repo, ".openbot-build", "custom-app-delta-mac-proof");
const state = join(homedir(), ".local", "state", "pokebots-autoupdate");
const marker = join(state, "started");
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

// 3. The helper, as the job runs it.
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
execFileSync("codesign", [
  "--force",
  "--sign",
  "-",
  "--entitlements",
  join(repo, "build", "custom", "entitlements.custom.plist"),
  target,
]);
execFileSync("codesign", ["--verify", "--strict", target]);
const signMs = Math.round(performance.now() - started);
assert(!existsSync(join(target, "Contents", "Resources", deleted.slice("resources/".length))));

/** What the runner knows about an app that did not report its start. */
function diagnose() {
  mkdirSync(out, { recursive: true });
  const show = (command: string) => {
    try {
      logger.info(command, { output: execFileSync("bash", ["-c", `${command} 2>&1`], { encoding: "utf8" }) });
    } catch (error) {
      logger.warn(command, { error: String(error) });
    }
  };
  show("pgrep -fl Pokebots");
  show("ls -t ~/Library/Logs/DiagnosticReports | head");
  show('head -c 6000 "$(ls -t ~/Library/Logs/DiagnosticReports/Pokebots* | head -1)"');
  show(`codesign -dv ${app}`);
  show(`screencapture -x "${join(out, "failed.png")}"`);
  show("pkill -f /Applications/Pokebots.app; sleep 2");
  show(
    `${app}/Contents/MacOS/Pokebots >/tmp/pokebots-direct.log 2>&1 & pid=$!; sleep 20; kill $pid && echo "still ran" || { wait $pid; echo "ended with $?"; }; tail -60 /tmp/pokebots-direct.log; cat ${marker}`,
  );
}

// 4. The new app starts and reports the new commit.
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
// The app of the step before must be gone: while it holds the single-instance lock, a new one quits.
const running = () => {
  try {
    execFileSync("pgrep", ["-f", `${app}/Contents/`]);
    return true;
  } catch {
    return false;
  }
};
for (let turn = 0; running(); turn += 1) {
  assert(turn < 40, "The app of the step before does not quit.");
  await pause(500);
}
// An ad hoc signature names one build, so macOS would ask for the password before the new app reads
// the keychain item of the first one. The job on a Mac signs with one certificate and gets no prompt.
// The runner has no certificate, so the item goes and the new app makes its own.
try {
  execFileSync("security", ["delete-generic-password", "-s", "OpenBot Safe Storage"], { stdio: "ignore" });
} catch {
  // The first app made no item.
}
rmSync(app, { recursive: true });
execFileSync("ditto", [target, app]);
mkdirSync(state, { recursive: true });
rmSync(marker, { force: true });
started = performance.now();
execFileSync("open", [app]);
while (!(existsSync(marker) && readFileSync(marker, "utf8").includes("\n"))) {
  if (performance.now() - started > 60_000) {
    diagnose();
    assert.fail("The new app wrote no start marker.");
  }
  await pause(500);
}
const startMs = Math.round(performance.now() - started);
const [pid, reported] = readFileSync(marker, "utf8").trim().split(" ");
assert.equal(reported, commit, "The app reported another commit.");
await pause(3_000);
process.kill(Number(pid), 0);
mkdirSync(out, { recursive: true });
execFileSync("screencapture", ["-x", join(out, "opened.png")]);
process.kill(Number(pid));
assert.equal(identity().commit, commit);

const report = { ...counts, serverBytes: downloadedBytes, applyMs, signMs, startMs, linux };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
logger.info("A small update made an app that opens.", report);
rmSync(root, { recursive: true, force: true });
