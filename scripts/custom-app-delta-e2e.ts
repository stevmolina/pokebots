// The small Mac update: the real job script (`scripts/custom-auto-update.sh`) makes a new app from the
// installed one with the real helper (`scripts/custom-app-delta.mjs`), a manifest that the real
// publisher signed, a local server and a temporary Git repository. The apps have a real app.asar that
// `@electron/asar` makes and reads. `codesign`, `plutil` and `gh` are fakes: Linux has none of the
// first two. The Mac parts run in the Mac build workflow (`scripts/custom-app-delta-mac-proof.ts`).
//
//   1. A change of the main process: a new app from the installed one, with only the changed bytes.
//   2. A change of the UI only, while the running app takes live UI updates: no offer.
//   3. The same with live UI updates off, or after the UI update failed to start: an offer.
//   4. Other native parts: the GitHub app with those parts is the base, else the full app.
//   5. A bad signature, a bad file, a path with `..`, an older manifest, a changed file name outside
//      the allowed folders, a missing manifest and a test key with no test mode: the full app.
//
//   bun scripts/custom-app-delta-e2e.ts
// Writes .openbot-build/custom-app-delta-e2e/report.json.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createPackageWithOptions, extractFile, getRawHeader, listPackage, uncacheAll } from "@electron/asar";
import { parse } from "yaml";
import { RESOURCE_FOLDERS } from "./custom-app-delta.mjs";
import { macResourceFolders, signUpdate } from "./publish-update-manifest";

const repo = resolve(import.meta.dirname, "..");
const out = join(repo, ".openbot-build", "custom-app-delta-e2e");
const root = mkdtempSync(join(tmpdir(), "pokebots-delta-"));
const remote = join(root, "remote");
const source = join(root, "source");
const state = join(root, "state");
const installed = join(root, "Applications", "Pokebots.app");
const served = join(root, "served");
const report: { cases: { name: string; passed: boolean; error?: string }[] } = { cases: [] };

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const put = (file: string, data: string | Buffer, mode?: number) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, mode ? { mode } : undefined);
};

function sh(command: string, cwd = root): string {
  const result = spawnSync("bash", ["-c", command], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command}\n${result.stdout}${result.stderr}`);
  return result.stdout.trim();
}

// A source tree: what one commit builds. `big` stands for the files that a merge does not change.
type Tree = Record<string, string>;
const big = (name: string) => Array.from({ length: 4000 }, (_, index) => `${name} line ${sha256(`${name}${index}`)}`);
const first: Tree = {
  "out/main/index.js": "console.log('main 1');\n",
  "out/main/chunks/kept.js": big("kept").join("\n"),
  "out/main/agent-database-host.js": "console.log('host 1');\n",
  "out/preload/index.cjs": "console.log('preload 1');\n",
  "out/renderer/index.html": "<script src=assets/a.js></script>\n",
  "out/renderer/team-webrtc.html": "<p>webrtc 1</p>\n",
  "out/renderer/assets/a.js": big("renderer").join("\n"),
  "resources/managed-skills/one/SKILL.md": "skill one\n",
  "resources/managed-skills/old/SKILL.md": "skill to delete\n",
  "resources/plugin-catalog/catalog.json": "{}\n",
  "resources/cli/run.sh": "#!/bin/sh\n",
};
const mainChange: Tree = {
  ...first,
  "out/main/index.js": "console.log('main 2');\n",
  "out/main/agent-database-host.js": "console.log('host 2');\n",
  "out/renderer/index.html": "<script src=assets/b.js></script>\n",
  "out/renderer/assets/b.js": "console.log('b');\n",
  "resources/agent-import/new.json": "[1]\n",
};
delete mainChange["out/renderer/assets/a.js"];
delete mainChange["resources/managed-skills/old/SKILL.md"];
const uiChange: Tree = { ...mainChange, "out/renderer/assets/b.js": "console.log('b again');\n" };

function writeTree(folder: string, tree: Tree) {
  rmSync(folder, { recursive: true, force: true });
  for (const [path, text] of Object.entries(tree)) put(join(folder, path), text);
  cpSync(join(repo, "electron-builder.custom.yml"), join(folder, "electron-builder.custom.yml"));
}

/** A Mac app as electron-builder makes it: app.asar with `out/**`, the resources next to it. */
async function makeApp(app: string, tree: Tree, identity: { commit: string; sequence: number; hash: string }) {
  rmSync(app, { recursive: true, force: true });
  const contents = join(app, "Contents");
  const resources = join(contents, "Resources");
  const stage = join(root, "asar-stage");
  writeTree(stage, tree);
  rmSync(join(stage, "resources"), { recursive: true });
  rmSync(join(stage, "electron-builder.custom.yml"));
  put(join(stage, "package.json"), '{"name":"openbot"}\n');
  put(join(stage, "node_modules", "dependency", "index.js"), "module.exports = 1;\n");
  mkdirSync(resources, { recursive: true });
  await createPackageWithOptions(stage, join(resources, "app.asar"), { unpack: "agent-database-host.js" });
  for (const [path, text] of Object.entries(tree)) {
    if (path.startsWith("resources/")) put(join(resources, path.slice("resources/".length)), text);
  }
  put(
    join(resources, "build-identity.json"),
    JSON.stringify({ schema: 1, commit: identity.commit, sequence: identity.sequence, nativeShellHash: identity.hash }),
  );
  put(join(resources, "icons", "icon.png"), "icon");
  uncacheAll();
  const hash = sha256(getRawHeader(join(resources, "app.asar")).headerString);
  put(
    join(contents, "Info.plist"),
    JSON.stringify({ ElectronAsarIntegrity: { "Resources/app.asar": { algorithm: "SHA256", hash } } }),
  );
  put(join(contents, "MacOS", "Pokebots"), "#!/bin/sh\n", 0o755);
  put(join(contents, ".signed"), "");
}

const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const keys = generateKeyPairSync("ed25519");
const otherKeys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "der" }).toString("base64");

/** What the publish job would put on the server for `commit`. */
async function publish(commit: string, sequence: number, tree: Tree, hash = HASH, privateKey = keys.privateKey) {
  const build = join(root, "build");
  writeTree(build, tree);
  return signUpdate({
    rendererFolder: join(build, "out", "renderer"),
    folder: served,
    commit,
    createdAt: "2026-12-29T00:00:00.000Z",
    sequence,
    ipcContractVersion: "c".repeat(64),
    privateKey,
    mac: { root: build, nativeShellHash: hash },
  });
}

/** Signs the published manifest again after a change that the publisher would refuse to sign. */
interface Payload {
  mac: { files: { path: string }[] };
}
function rename(payload: Payload, path: string) {
  const [file] = payload.mac.files;
  assert(file);
  file.path = path;
}
function tamper(commit: string, change: (payload: Payload) => void, privateKey: KeyObject = keys.privateKey) {
  const file = join(served, "commits", `${commit}.json`);
  const envelope = JSON.parse(readFileSync(file, "utf8"));
  const payload = JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8"));
  change(payload);
  const bytes = Buffer.from(JSON.stringify(payload));
  const signature = sign(null, bytes, privateKey).toString("base64");
  writeFileSync(file, JSON.stringify({ ...envelope, payload: bytes.toString("base64"), signature }));
}

let failNextFile = false;
let requests: { path: string; bytes: number }[] = [];
const server = createServer((request, response) => {
  const path = (request.url ?? "/").slice(1);
  const file = join(served, path);
  if (!/^(?:commits|files)\/[0-9a-z.]+$/u.test(path) || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  const bytes = readFileSync(file);
  requests.push({ path, bytes: bytes.byteLength });
  if (failNextFile && path.startsWith("files/")) {
    failNextFile = false;
    response.writeHead(503).end();
    return;
  }
  response.end(bytes);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
assert(address && typeof address === "object");
const url = `http://127.0.0.1:${address.port}`;

// The repository that the job reads. It holds the real helper and no real public key.
mkdirSync(remote, { recursive: true });
sh("git init -q -b main . && git config user.email e2e@pokebots.test && git config user.name e2e", remote);
put(join(remote, "scripts", "custom-app-delta.mjs"), readFileSync(join(repo, "scripts", "custom-app-delta.mjs")));
// With a real key, a run outside the test mode would ask the real server.
put(join(remote, "src", "main", "update-signing-keys.ts"), "export const UPDATE_SIGNING_PUBLIC_KEYS = [];\n");
put(join(remote, "scripts", "custom-build-install.sh"), 'touch "$2/Contents/.signed"\n');
function commitApp(name: string): string {
  put(join(remote, "src", `${name}.ts`), `export const ${name} = 1;\n`);
  sh(`git add -A && git commit -qm ${JSON.stringify(`Change ${name}`)}`, remote);
  return sh("git rev-parse HEAD", remote);
}
const installedCommit = commitApp("base");
sh(`git clone -q ${remote} ${source}`);

// Fakes: `plutil` edits a JSON plist, `gh` has a finished build with the full app and, when asked, an
// app with other native parts.
const bin = join(root, "bin");
put(
  join(bin, "plutil"),
  `#!/usr/bin/env node
const fs = require("node:fs");
const [, key, , value, file] = process.argv.slice(2);
const plist = JSON.parse(fs.readFileSync(file, "utf8"));
plist[key] = JSON.parse(value);
fs.writeFileSync(file, JSON.stringify(plist));
`,
  0o755,
);
const fullApp = join(root, "full", "Pokebots.app");
put(join(fullApp, "Contents", "Info.plist"), "{}");
put(join(fullApp, "Contents", "MacOS", "Pokebots"), "#!/bin/sh\n", 0o755);
put(join(fullApp, "Contents", "full-app"), "");
sh(`tar -czf ${root}/full.tar.gz -C ${root}/full Pokebots.app`);
const events = join(root, "events");

const driver = join(root, "driver.sh");
put(
  driver,
  `#!/bin/bash
source "${repo}/scripts/custom-auto-update.sh"
fetch_main() { git -C "$source_repo" fetch -q "${remote}" '+refs/heads/main:refs/remotes/origin/main'; }
codesign() { [[ -f "\${@: -1}/Contents/.signed" ]]; }
app_pids() { echo 4242; }
ask_app() { return 1; }
build_local() { echo local >>"${events}"; return 1; }
gh() {
  case "$1 $2" in
    "api "*"artifacts?name=pokebots-mac-shell-"*) if [[ -f "${root}/shell.tar.gz" ]]; then echo 9; fi ;;
    "api "*artifacts*) echo 1 ;;
    "api "*"runs?head_sha="*) echo "7 completed success" ;;
    "api "*) ;;
    "run download")
      local folder="\${*: -1}"
      if [[ "$3" == 9 ]]; then echo shell >>"${events}"; cp "${root}/shell.tar.gz" "$folder/Pokebots.app.tar.gz"
      else echo full >>"${events}"; cp "${root}/full.tar.gz" "$folder/Pokebots.app.tar.gz"; fi ;;
    "auth token") echo token ;;
  esac
}
# The job calls this after it names the installed app, so the test app takes its place here.
setup_path() { target="${installed}"; }
main "$@"
`,
  0o755,
);

const read = (name: string) => (existsSync(join(state, name)) ? readFileSync(join(state, name), "utf8").trim() : "");
const offer = join(state, "offer", "Pokebots.app");

async function run(testMode = true) {
  requests = [];
  rmSync(events, { force: true });
  const started = performance.now();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    HOME: join(root, "home"),
    POKEBOTS_AUTOUPDATE_STATE: state,
    POKEBOTS_REPO: source,
    POKEBOTS_CLOUD_POLL: "0.05",
    POKEBOTS_DELTA_TEST: testMode ? "1" : "",
    POKEBOTS_DELTA_TEST_URL: url,
    POKEBOTS_DELTA_TEST_PUBLIC_KEY: publicKey,
  };
  // Not spawnSync: this process serves the files.
  const code = await new Promise<number | null>((done) => {
    spawn("bash", [driver], { env, stdio: "ignore" }).on("close", done);
  });
  const log = read("update.log");
  return {
    code,
    milliseconds: Math.round(performance.now() - started),
    events: existsSync(events) ? readFileSync(events, "utf8").trim().split("\n") : [],
    fileBytes: requests.filter((entry) => entry.path.startsWith("files/")).reduce((sum, entry) => sum + entry.bytes, 0),
    manifestBytes: requests.find((entry) => entry.path.startsWith("commits/"))?.bytes ?? 0,
    files: requests.filter((entry) => entry.path.startsWith("files/")).length,
    log,
  };
}

/** A new state: the job has its copies from main, and the installed app is `tree` at `commit`. */
async function reset(tree: Tree, commit: string, sequence: number) {
  rmSync(state, { recursive: true, force: true });
  if (existsSync(join(source, ".git"))) sh("git worktree prune", source);
  put(join(state, "bin", "custom-auto-update.sh"), readFileSync(join(repo, "scripts", "custom-auto-update.sh")));
  put(join(state, "installed-commit"), commit);
  rmSync(served, { recursive: true, force: true });
  rmSync(join(root, "shell.tar.gz"), { force: true });
  await makeApp(installed, tree, { commit, sequence, hash: HASH });
}

interface Header {
  files?: Record<string, Header>;
  integrity?: { hash: string };
}
const entryOf = (header: Header, path: string) =>
  path.split("/").reduce<Header | undefined>((node, name) => node?.files?.[name], header);

/** Reads an app with `@electron/asar` and compares each file with the source tree. */
function assertApp(app: string, tree: Tree, commit: string, hash = HASH) {
  const resources = join(app, "Contents", "Resources");
  const archive = join(resources, "app.asar");
  // The package keeps the header of a path that it read before.
  uncacheAll();
  const names = listPackage(archive, { isPack: false }).map((name) => name.slice(1));
  for (const [path, text] of Object.entries(tree)) {
    const actual = path.startsWith("out/")
      ? extractFile(archive, path).toString("utf8")
      : readFileSync(join(resources, path.slice("resources/".length)), "utf8");
    assert.equal(actual, text, path);
  }
  for (const gone of Object.keys(first).filter((path) => !(path in tree))) {
    assert(!names.includes(gone), `${gone} stays in app.asar`);
    assert(!existsSync(join(resources, gone.slice("resources/".length))), `${gone} stays in the app`);
  }
  assert.equal(extractFile(archive, "node_modules/dependency/index.js").toString("utf8"), "module.exports = 1;\n");
  assert.equal(
    readFileSync(join(`${archive}.unpacked`, "out", "main", "agent-database-host.js"), "utf8"),
    tree["out/main/agent-database-host.js"],
  );
  const { header, headerString } = getRawHeader(archive);
  const entry = entryOf(header, "out/main/index.js");
  assert.equal(entry?.integrity?.hash, sha256(tree["out/main/index.js"] ?? ""));
  const plist = JSON.parse(readFileSync(join(app, "Contents", "Info.plist"), "utf8"));
  assert.equal(plist.ElectronAsarIntegrity["Resources/app.asar"].hash, sha256(headerString));
  const identity = JSON.parse(readFileSync(join(resources, "build-identity.json"), "utf8"));
  assert.deepEqual([identity.commit, identity.nativeShellHash], [commit, hash]);
  assert.equal(readFileSync(join(resources, "icons", "icon.png"), "utf8"), "icon");
}

async function check(name: string, test: () => Promise<object>) {
  try {
    report.cases.push({ name, passed: true, ...(await test()) });
    process.stdout.write(`ok  ${name}\n`);
  } catch (error) {
    report.cases.push({ name, passed: false, error: String(error) });
    process.stdout.write(`FAIL ${name}\n${String(error)}\n${read("update.log")}\n`);
    process.exitCode = 1;
  }
}

const numbers = ({ milliseconds, files, fileBytes, manifestBytes }: Awaited<ReturnType<typeof run>>) => ({
  milliseconds,
  files,
  fileBytes,
  manifestBytes,
});

try {
  const changed = commitApp("main_change");

  await check("the helper and the builder config name the same resource folders", async () => {
    assert.deepEqual([...RESOURCE_FOLDERS].sort(), (await macResourceFolders(repo)).sort());
    assert(parse(readFileSync(join(repo, "electron-builder.custom.yml"), "utf8")).mac);
    return {};
  });

  await check("a main change makes the app from the installed one", async () => {
    await reset(first, installedCommit, 1);
    await publish(changed, 2, mainChange);
    const result = await run();
    assert.equal(read("staged-commit"), changed, result.log);
    assert.deepEqual(result.events, []);
    assertApp(offer, mainChange, changed);
    // Only the changed files: not the unchanged big chunk.
    assert.equal(result.files, 5);
    assert(result.fileBytes < 2_000);
    assertApp(installed, first, installedCommit);
    return numbers(result);
  });

  await check("a failed file download retries once and still makes a verified offer", async () => {
    await reset(first, installedCommit, 1);
    await publish(changed, 2, mainChange);
    failNextFile = true;
    const result = await run();
    assert.equal(result.files, 6);
    assert.equal(read("staged-commit"), changed, result.log);
    assert.deepEqual(result.events, []);
    assertApp(offer, mainChange, changed);
    return numbers(result);
  });

  const ui = commitApp("ui_change");
  const liveMarker = (commit: string, failed = "") => put(join(state, "live-ui-updates"), `4242 ${commit}\n${failed}`);
  const uiCase = async (marker?: string) => {
    await reset(mainChange, changed, 2);
    await publish(ui, 3, uiChange);
    if (marker !== undefined) liveMarker(changed, marker);
    return run();
  };

  await check("a UI-only change that the running app takes makes no offer", async () => {
    const result = await uiCase("");
    assert.equal(read("live-commit"), ui, result.log);
    assert.equal(read("staged-commit"), "");
    assert(!existsSync(offer));
    assert.match(read("status.json"), /"status":"installed".*live as a UI update/u);
    assert.equal(result.files, 0);
    const again = await run();
    assert.match(again.log, /has it as a UI update/u);
    assert.equal(again.manifestBytes, 0);
    // The app refused the UI update later: the next run offers it.
    liveMarker(changed, `${ui}\n`);
    await run();
    assert.equal(read("staged-commit"), ui, read("update.log"));
    return numbers(result);
  });

  await check("a UI-only change with live UI updates off is offered", async () => {
    const result = await uiCase();
    assert.equal(read("staged-commit"), ui, result.log);
    assertApp(offer, uiChange, ui);
    return numbers(result);
  });

  await check("other native parts take the GitHub app with those parts as the base", async () => {
    await reset(first, installedCommit, 1);
    await publish(ui, 2, mainChange, OTHER_HASH);
    await makeApp(join(root, "shell", "Pokebots.app"), first, {
      commit: installedCommit,
      sequence: 1,
      hash: OTHER_HASH,
    });
    sh(`tar -czf ${root}/shell.tar.gz -C ${root}/shell Pokebots.app`);
    const result = await run();
    assert.equal(read("staged-commit"), ui, result.log);
    assert.deepEqual(result.events, ["shell"]);
    assertApp(offer, mainChange, ui, OTHER_HASH);
    return numbers(result);
  });

  const full = async (arrange: () => void | Promise<void>, reason: RegExp, testMode = true, sequence = 1) => {
    await reset(first, installedCommit, sequence);
    await publish(ui, 2, mainChange);
    await arrange();
    const result = await run(testMode);
    assert.equal(read("staged-commit"), ui, result.log);
    assert.deepEqual(result.events, ["full"]);
    assert(existsSync(join(offer, "Contents", "full-app")), "the offer is not the full app");
    assert.match(result.log, reason);
    // One plain line says why. A manifest that is not there yet is no failure.
    assert.equal(result.log.match(/Taking the full app/gu)?.length ?? 0, reason.source.includes("Downloaded") ? 0 : 1);
    return numbers(result);
  };

  await check("other native parts with no GitHub app take the full app", () =>
    full(async () => {
      await publish(ui, 2, mainChange, OTHER_HASH);
    }, /no app with these native parts/u),
  );
  await check("a bad signature takes the full app", () =>
    full(() => tamper(ui, () => {}, otherKeys.privateKey), /signature is not valid/u),
  );
  await check("a file with a wrong hash takes the full app", () =>
    full(() => {
      const wrong = readFileSync(join(served, "files", `${sha256("console.log('b');\n")}.zst`));
      writeFileSync(join(served, "files", `${sha256("console.log('main 2');\n")}.zst`), wrong);
    }, /does not match the manifest/u),
  );
  await check("a path with .. takes the full app", () =>
    full(() => tamper(ui, (payload) => rename(payload, "out/../../escape.js")), /path that is not allowed/u),
  );
  await check("a path outside out/ and resources/ takes the full app", () =>
    full(() => tamper(ui, (payload) => rename(payload, "resources/icons/icon.png")), /path that is not allowed/u),
  );
  await check("an older manifest takes the full app", () => full(() => {}, /not newer than the installed/u, true, 9));
  await check("a test key outside the test mode takes the full app", () =>
    full(() => {}, /no public key for updates/u, false),
  );
  await check("a manifest that is not published takes the full app when its build is ready", () =>
    full(() => rmSync(join(served, "commits"), { recursive: true }), /Downloaded the app/u),
  );
  assert.deepEqual(
    readdirSync(state).filter((name) => name.startsWith("offer.")),
    [],
  );
} finally {
  server.close();
  put(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  rmSync(root, { recursive: true, force: true });
}
