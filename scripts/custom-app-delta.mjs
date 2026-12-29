// Makes a new Pokebots app from an app that this Mac has, when a merge changed no native part. It
// takes `out/**` and `resources/**` from the signed manifest of the commit and downloads only the
// files that the app does not have. `scripts/custom-auto-update.sh` runs it and signs the result.
//
//   node custom-app-delta.mjs published --commit <sha> --keys <file> [--hash <hash>] [--wait <seconds>]
//   node custom-app-delta.mjs plan --commit <sha> --keys <file> --installed <app> --manifest <file>
//        [--live <file> --pids "<pid> ..."]
//   node custom-app-delta.mjs apply --commit <sha> --keys <file> --manifest <file> --base <app> --out <app>
//
// `plan` prints `ui-live` (the running app gets this commit as a UI update), `base installed` or
// `base shell <hash>` (the app of that GitHub build is the base). `apply` prints a JSON line of counts.
// Exit 0: done. Exit 4: the manifest is not published yet. Exit 1: take the full app.
//
// Plain Node 24, no packages: the job takes a copy of this file from `origin/main`. `--keys` names
// `src/main/update-signing-keys.ts`. Only a test sets POKEBOTS_DELTA_TEST=1, which makes it use
// POKEBOTS_DELTA_TEST_URL and POKEBOTS_DELTA_TEST_PUBLIC_KEY. The launchd job sets none of them.
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { zstdDecompressSync } from "node:zlib";

const BASE_URL = "https://updates.pokebots.xyz";
// The `resources/` entries of `electron-builder.custom.yml`. A new one changes the native hash, and
// a manifest that names a folder outside this list is refused.
export const RESOURCE_FOLDERS = ["managed-skills", "plugin-catalog", "agent-import", "cli", "agent-runtime"];
const LIMITS = { envelope: 2 * 1024 * 1024, files: 6_000, fileBytes: 80_000_000, totalBytes: 500_000_000 };
const BLOCK = 4 * 1024 * 1024;
const PARALLEL = 6;

class NotPublished extends Error {}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function settings(keysFile) {
  if (process.env.POKEBOTS_DELTA_TEST === "1") {
    const url = process.env.POKEBOTS_DELTA_TEST_URL;
    const key = process.env.POKEBOTS_DELTA_TEST_PUBLIC_KEY;
    if (!url || !key) throw new Error("The test server or key is not set.");
    return { baseUrl: url, keys: [key] };
  }
  const source = fs.readFileSync(keysFile, "utf8").replace(/^\s*(?:\/\/|\/?\*).*$/gmu, "");
  const list = /UPDATE_SIGNING_PUBLIC_KEYS[^=]*=\s*\[([^\]]*)\]/u.exec(source);
  const keys = [...(list?.[1] ?? "").matchAll(/["']([A-Za-z0-9+/=]+)["']/gu)].map((match) => match[1]);
  if (keys.length === 0) throw new Error("The repository has no public key for updates.");
  return { baseUrl: BASE_URL, keys };
}

function isSafePath(file) {
  if (typeof file !== "string" || file.length > 300) return false;
  const segments = file.split("/");
  if (!segments.every((segment) => /^[A-Za-z0-9._@+() -]+$/u.test(segment) && !/^\.+$/u.test(segment))) return false;
  if (segments[0] === "out") return segments.length > 1;
  return segments[0] === "resources" && segments.length > 2 && RESOURCE_FOLDERS.includes(segments[1]);
}

/** The payload of a manifest of `commit` with a Mac part that one of `keys` signed. Throws otherwise. */
export function verifyMacManifest(text, keys, commit) {
  if (text.length > LIMITS.envelope) throw new Error("The manifest is too large.");
  const envelope = JSON.parse(text);
  const key = keys
    .map((value) => createPublicKey({ key: Buffer.from(value, "base64"), format: "der", type: "spki" }))
    .find(
      (candidate) =>
        candidate.asymmetricKeyType === "ed25519" &&
        sha256(candidate.export({ type: "spki", format: "der" }).toString("base64")).slice(0, 16) === envelope.keyId,
    );
  if (!key) throw new Error("The manifest is signed with an unknown key.");
  const bytes = Buffer.from(String(envelope.payload), "base64");
  if (!verify(null, bytes, key, Buffer.from(String(envelope.signature), "base64"))) {
    throw new Error("The manifest signature is not valid.");
  }
  const payload = JSON.parse(bytes.toString("utf8"));
  if (payload.schema !== 1 || payload.commit !== commit) throw new Error("The manifest is for another commit.");
  if (!Number.isSafeInteger(payload.sequence) || payload.sequence < 1) throw new Error("The manifest has no order.");
  const mac = payload.mac;
  if (!mac) throw new Error("The manifest has no Mac part.");
  if (!/^[0-9a-f]{64}$/u.test(mac.nativeShellHash)) throw new Error("The manifest has no native hash.");
  if (!Array.isArray(mac.files) || mac.files.length === 0 || mac.files.length > LIMITS.files) {
    throw new Error("The manifest has a wrong number of files.");
  }
  let total = 0;
  const seen = new Set();
  for (const file of mac.files) {
    if (!isSafePath(file.path)) throw new Error(`The manifest has a path that is not allowed: ${String(file.path)}`);
    if (seen.has(file.path)) throw new Error(`The manifest names a file twice: ${file.path}`);
    seen.add(file.path);
    if (!/^[0-9a-f]{64}$/u.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error(`The manifest has a wrong entry: ${file.path}`);
    }
    if (file.size > LIMITS.fileBytes) throw new Error(`A file is too large: ${file.path}`);
    total += file.size;
  }
  if (total > LIMITS.totalBytes) throw new Error("The manifest names too many bytes.");
  return payload;
}

// The job shares one deadline across all files. Never retry a size or signature failure.
const downloadDeadline = Number(process.env.POKEBOTS_DOWNLOAD_UNTIL ?? Infinity);

async function get(url, limit) {
  const pathname = new URL(url).pathname;
  const until = Math.min(downloadDeadline, Date.now() + 120_000);
  for (let attempt = 0; attempt < 2; attempt++) {
    const available = until - Date.now();
    const remaining = attempt === 0 ? available - Math.min(5_000, available / 2) : available;
    if (remaining <= 0) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    const deadline = setTimeout(() => controller.abort(), remaining);
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "pokebots-update" },
        credentials: "omit",
        signal: controller.signal,
      });
      if (!response.ok) {
        controller.abort();
        if (response.status >= 500 && attempt === 0) continue;
        throw new NotPublished(`${pathname}: HTTP ${response.status}`);
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        timer.refresh();
        size += chunk.byteLength;
        if (size > limit) throw new RangeError(`${pathname} is too large.`);
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (error instanceof NotPublished || error instanceof RangeError) throw error;
    } finally {
      clearTimeout(timer);
      clearTimeout(deadline);
    }
  }
  throw new NotPublished(`${pathname}: no answer`);
}

const resourcesOf = (app) => path.join(app, "Contents", "Resources");

function identityOf(app) {
  try {
    const identity = JSON.parse(fs.readFileSync(path.join(resourcesOf(app), "build-identity.json"), "utf8"));
    return identity.schema === 1 ? identity : null;
  } catch {
    return null;
  }
}

/** The header of an asar archive, and each of its files with the bytes that it holds. */
function readAsar(archive) {
  const descriptor = fs.openSync(archive, "r");
  const bytes = (position, length) => {
    const buffer = Buffer.alloc(length);
    if (fs.readSync(descriptor, buffer, 0, length, position) !== length) throw new Error("app.asar is too short.");
    return buffer;
  };
  const prefix = bytes(0, 16);
  const headerSize = prefix.readUInt32LE(4);
  const header = JSON.parse(bytes(16, prefix.readUInt32LE(12)).toString("utf8"));
  const files = new Map();
  const walk = (node, parent) => {
    for (const [name, entry] of Object.entries(node.files)) {
      const relative = parent ? `${parent}/${name}` : name;
      if (entry.files) walk(entry, relative);
      else if (entry.link === undefined) files.set(relative, { ...entry });
    }
  };
  walk(header, "");
  const read = (relative) => {
    const entry = files.get(relative);
    if (entry.unpacked) return fs.readFileSync(path.join(`${archive}.unpacked`, relative));
    return bytes(8 + headerSize + Number(entry.offset), entry.size);
  };
  return { header, files, read, close: () => fs.closeSync(descriptor) };
}

/** The files under a folder of the app, as `<prefix>/<path>`. A link is no file. */
function filesUnder(folder, prefix) {
  const found = [];
  if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return found;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(full, `${prefix}/${entry.name}`));
    else found.push([`${prefix}/${entry.name}`, entry.isFile() ? full : null]);
  }
  return found;
}

/** Each `out/**` and `resources/**` file of an app, with a way to read it. */
function appFiles(app) {
  const resources = resourcesOf(app);
  const asar = readAsar(path.join(resources, "app.asar"));
  const files = new Map();
  for (const name of asar.files.keys()) if (name.startsWith("out/")) files.set(name, () => asar.read(name));
  for (const folder of RESOURCE_FOLDERS) {
    for (const [name, full] of filesUnder(path.join(resources, folder), `resources/${folder}`)) {
      files.set(name, () => (full ? fs.readFileSync(full) : Buffer.alloc(0)));
    }
  }
  return { asar, files };
}

/**
 * True for the files that a UI update cannot deliver: the main process, the preload scripts, the
 * resources and the hidden WebRTC window, which always runs the UI of the installed app.
 */
const needsRestart = (name) => !name.startsWith("out/renderer/") || name === "out/renderer/team-webrtc.html";

function sameRestartParts(app, wanted) {
  const { asar, files } = appFiles(app);
  try {
    const expected = wanted.filter((file) => needsRestart(file.path));
    const present = [...files.keys()].filter(needsRestart);
    if (expected.length !== present.length) return false;
    return expected.every((file) => files.has(file.path) && sha256(files.get(file.path)()) === file.sha256);
  } finally {
    asar.close();
  }
}

/** True when the running app says that it takes live UI updates, and this commit did not fail there. */
function liveUpdatesOn(marker, pids, identity, commit) {
  if (!marker || !identity) return false;
  let lines;
  try {
    lines = fs.readFileSync(marker, "utf8").trim().split("\n");
  } catch {
    return false;
  }
  const [pid, running] = (lines[0] ?? "").split(" ");
  return pids.includes(pid) && running === identity.commit && !lines.slice(1).includes(commit);
}

async function fetchManifest(baseUrl, keys, commit) {
  const text = (await get(`${baseUrl}/commits/${commit}.json`, LIMITS.envelope)).toString("utf8");
  return { text, payload: verifyMacManifest(text, keys, commit) };
}

async function published({ commit, keys: keysFile, hash, wait }) {
  const { baseUrl, keys } = settings(keysFile);
  const until = Date.now() + Number(wait ?? 0) * 1000;
  for (;;) {
    try {
      const { payload } = await fetchManifest(baseUrl, keys, commit);
      if (hash && payload.mac.nativeShellHash !== hash) throw new Error("The manifest has another native hash.");
      return;
    } catch (error) {
      if (!(error instanceof NotPublished) || Date.now() >= until) throw error;
      await new Promise((done) => setTimeout(done, 15_000));
    }
  }
}

async function plan({ commit, keys: keysFile, installed, manifest, live, pids }) {
  const { baseUrl, keys } = settings(keysFile);
  const { text, payload } = await fetchManifest(baseUrl, keys, commit);
  fs.writeFileSync(manifest, text);
  const identity = identityOf(installed);
  if (identity?.sequence && payload.sequence <= identity.sequence) {
    throw new Error("The manifest is not newer than the installed app.");
  }
  if (identity?.nativeShellHash !== payload.mac.nativeShellHash) return `base shell ${payload.mac.nativeShellHash}`;
  const running = (pids ?? "").split(" ").filter(Boolean);
  if (liveUpdatesOn(live, running, identity, commit) && sameRestartParts(installed, payload.mac.files))
    return "ui-live";
  return "base installed";
}

function integrity(data) {
  const blocks = [];
  for (let start = 0; start < data.length; start += BLOCK) blocks.push(sha256(data.subarray(start, start + BLOCK)));
  if (blocks.length === 0) blocks.push(sha256(data));
  return { algorithm: "SHA256", hash: sha256(data), blockSize: BLOCK, blocks };
}

/** Fails for a link where the app has a folder or a file: nothing is written through one. */
function assertNoLink(target, kind) {
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && !(kind === "folder" ? stat.isDirectory() : stat.isFile())) {
    throw new Error(`${path.basename(target)} is not a ${kind}.`);
  }
}

function writeFile(target, data, executable) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data, { flag: "wx" });
  fs.chmodSync(target, executable ? 0o755 : 0o644);
}

/** Writes `app.asar` again with `out/**` from the manifest. Returns the SHA-256 of its header. */
function writeArchive(resources, wanted, contents) {
  const archive = path.join(resources, "app.asar");
  const old = readAsar(archive);
  const unpacked = new Set([...old.files].filter(([, entry]) => entry.unpacked).map(([name]) => name));
  const header = old.header;
  delete header.files.out;
  const added = new Map();
  for (const file of wanted) {
    const segments = file.path.split("/");
    const name = segments.pop();
    let node = header;
    for (const segment of segments) {
      node.files[segment] ??= { files: {} };
      node = node.files[segment];
      if (!node.files) throw new Error(`A file and a folder have one name: ${file.path}`);
    }
    if (node.files[name]) throw new Error(`A file and a folder have one name: ${file.path}`);
    const data = contents.get(file.sha256);
    node.files[name] = unpacked.has(file.path)
      ? { size: file.size, integrity: integrity(data), unpacked: true }
      : { size: file.size, integrity: integrity(data), offset: "0", ...(file.executable && { executable: true }) };
    added.set(file.path, data);
  }

  const packed = [];
  let offset = 0;
  const walk = (node, parent) => {
    for (const [name, entry] of Object.entries(node.files)) {
      const relative = parent ? `${parent}/${name}` : name;
      if (entry.files) walk(entry, relative);
      else if (entry.offset !== undefined) {
        entry.offset = String(offset);
        offset += entry.size;
        packed.push(relative);
      }
    }
  };
  walk(header, "");

  const text = JSON.stringify(header);
  const json = Buffer.from(text);
  const padded = Math.ceil(json.length / 4) * 4;
  const prefix = Buffer.alloc(16 + padded);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(8 + padded, 4);
  prefix.writeUInt32LE(4 + padded, 8);
  prefix.writeUInt32LE(json.length, 12);
  json.copy(prefix, 16);

  const next = `${archive}.next`;
  const descriptor = fs.openSync(next, "wx", 0o644);
  fs.writeSync(descriptor, prefix);
  for (const name of packed) fs.writeSync(descriptor, added.get(name) ?? old.read(name));
  fs.closeSync(descriptor);
  old.close();
  fs.renameSync(next, archive);

  const unpackedOut = path.join(`${archive}.unpacked`, "out");
  fs.rmSync(unpackedOut, { recursive: true, force: true });
  for (const file of wanted) {
    if (unpacked.has(file.path)) {
      writeFile(path.join(`${archive}.unpacked`, file.path), added.get(file.path), file.executable);
    }
  }
  return sha256(text);
}

/** The bytes of each wanted file: from the base app when it has them, else from the server. */
async function collect(base, wanted, baseUrl) {
  const contents = new Map();
  const needed = new Set(wanted.map((file) => file.sha256));
  const { asar, files } = appFiles(base);
  for (const read of files.values()) {
    const data = read();
    const hash = sha256(data);
    if (needed.has(hash)) contents.set(hash, data);
  }
  asar.close();
  const queue = [...new Map(wanted.map((file) => [file.sha256, file])).values()].filter(
    (file) => !contents.has(file.sha256),
  );
  const counts = { downloadedFiles: queue.length, downloadedBytes: 0, reusedFiles: contents.size };
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
        const compressed = await get(`${baseUrl}/files/${file.sha256}.zst`, LIMITS.fileBytes);
        counts.downloadedBytes += compressed.length;
        const data = zstdDecompressSync(compressed, { maxOutputLength: Math.max(file.size, 1) });
        contents.set(file.sha256, data);
      }
    }),
  );
  for (const file of wanted) {
    const data = contents.get(file.sha256);
    if (data?.length !== file.size || sha256(data) !== file.sha256) {
      throw new Error(`A file does not match the manifest: ${file.path}`);
    }
  }
  return { contents, counts };
}

/** Reads the finished app again: each file is the one of the manifest, and there is no other. */
function assertMatches(app, wanted) {
  const { asar, files } = appFiles(app);
  try {
    if (files.size !== wanted.length) throw new Error("The new app has other files than the manifest.");
    for (const file of wanted) {
      const data = files.get(file.path)?.();
      if (!data || data.length !== file.size || sha256(data) !== file.sha256) {
        throw new Error(`The new app has a wrong file: ${file.path}`);
      }
    }
  } finally {
    asar.close();
  }
}

/** A copy that shares its blocks on APFS, which takes no time and no space. */
function cloneApp(source, target) {
  try {
    execFileSync("cp", ["-cRp", source, target], { stdio: "ignore" });
  } catch {
    fs.rmSync(target, { recursive: true, force: true });
    execFileSync("cp", ["-Rp", source, target]);
  }
}

async function apply({ commit, keys: keysFile, manifest, base, out }) {
  const { baseUrl, keys } = settings(keysFile);
  const payload = verifyMacManifest(fs.readFileSync(manifest, "utf8"), keys, commit);
  const identity = identityOf(base);
  if (identity?.nativeShellHash !== payload.mac.nativeShellHash)
    throw new Error("The base app has other native parts.");
  if (identity.sequence && payload.sequence < identity.sequence) {
    throw new Error("The manifest is older than the base app.");
  }
  const wanted = payload.mac.files;
  const { contents, counts } = await collect(base, wanted, baseUrl);

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  try {
    cloneApp(base, out);
    const resources = resourcesOf(out);
    const plist = path.join(out, "Contents", "Info.plist");
    const identityFile = path.join(resources, "build-identity.json");
    assertNoLink(path.join(out, "Contents"), "folder");
    assertNoLink(resources, "folder");
    assertNoLink(path.join(resources, "app.asar"), "file");
    assertNoLink(path.join(resources, "app.asar.unpacked"), "folder");
    assertNoLink(identityFile, "file");
    assertNoLink(plist, "file");

    const headerHash = writeArchive(
      resources,
      wanted.filter((file) => file.path.startsWith("out/")),
      contents,
    );
    // Whole folders, so that a deleted file goes away. A link is removed, not followed.
    for (const folder of RESOURCE_FOLDERS) fs.rmSync(path.join(resources, folder), { recursive: true, force: true });
    for (const file of wanted) {
      if (!file.path.startsWith("resources/")) continue;
      writeFile(path.join(resources, file.path.slice("resources/".length)), contents.get(file.sha256), file.executable);
    }
    const next = { schema: 1, commit, sequence: payload.sequence, nativeShellHash: payload.mac.nativeShellHash };
    fs.rmSync(identityFile, { force: true });
    writeFile(identityFile, `${JSON.stringify(next)}\n`, false);
    execFileSync("plutil", [
      "-replace",
      "ElectronAsarIntegrity",
      "-json",
      JSON.stringify({ "Resources/app.asar": { algorithm: "SHA256", hash: headerHash } }),
      plist,
    ]);
    assertMatches(out, wanted);
  } catch (error) {
    fs.rmSync(out, { recursive: true, force: true });
    throw error;
  }
  return JSON.stringify(counts);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(
      ["commit", "keys", "hash", "wait", "installed", "manifest", "live", "pids", "base", "out"].map((name) => [
        name,
        { type: "string" },
      ]),
    ),
  });
  const command = { published, plan, apply }[positionals[0]];
  if (!command || !/^[0-9a-f]{40}$/u.test(values.commit ?? "") || !values.keys) {
    throw new Error("Usage: custom-app-delta.mjs published|plan|apply --commit <sha> --keys <file> ...");
  }
  const answer = await command(values);
  if (answer) process.stdout.write(`${answer}\n`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = error instanceof NotPublished ? 4 : 1;
  });
}
