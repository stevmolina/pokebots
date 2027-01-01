// The proof on a real Mac that `pokebots-runner` starts from the packaged app. Only the Mac build
// workflow runs it, on a pull request, on the app in `/Applications` that the small update made.
//
//   1. The script is read from the `app.asar` of the app, the file that an update replaces.
//   2. Bun is the pinned download of `native-runtime.lock.json`, the one that the app manages.
//   3. The app's own launcher copies both and starts the runner. The runner answers on its socket,
//      and it stops when asked.
//
//   bun scripts/runner-packaged-mac-proof.ts
// Writes .openbot-build/runner-packaged-mac-proof/report.json.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { extractFile } from "@electron/asar";
import { createPokebotsLogger } from "@pokebots/logging";
import lock from "../native-runtime.lock.json";
import { startRunner } from "../src/backend/runner-client/runner-process";

const logger = createPokebotsLogger("runner-packaged-mac-proof");
const repo = resolve(import.meta.dirname, "..");
const archive = "/Applications/Pokebots.app/Contents/Resources/app.asar";
const out = join(repo, ".openbot-build", "runner-packaged-mac-proof");
assert.equal(process.platform, "darwin");
// Short: a socket path has a small limit on macOS.
const root = mkdtempSync(join(tmpdir(), "pbr-"));
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

const script = extractFile(archive, "out/main/pokebots-runner.js");
const scriptFile = join(root, "pokebots-runner.js");
writeFileSync(scriptFile, script);

assert.equal(process.arch, "arm64");
const artifact = lock.bun.artifacts["darwin-arm64"];
const url = `${lock.bun.registry}/${artifact.package}/-/${artifact.package.split("/")[1]}-${lock.bun.version}.tgz`;
const response = await fetch(url);
assert.ok(response.ok, `${url}: HTTP ${response.status}`);
const archiveBytes = Buffer.from(await response.arrayBuffer());
assert.equal(sha256(archiveBytes), artifact.assetSha256);
writeFileSync(join(root, "bun.tgz"), archiveBytes);
execFileSync("tar", ["-xzf", join(root, "bun.tgz"), "-C", root]);
const bun = join(root, "package", "bin", artifact.executable);
assert.equal(sha256(readFileSync(bun)), artifact.binarySha256);
// How macOS sees the binary, for the report. A download by the app gets no quarantine mark.
const signature = spawnSync("codesign", ["-dv", "--entitlements", "-", bun], { encoding: "utf8" });

const dir = join(root, "run");
const started = performance.now();
const connection = await startRunner({
  dir,
  installRoot: join(root, "install"),
  build: "packaged-mac-proof",
  command: { bun, script: scriptFile },
});
const startMs = Math.round(performance.now() - started);
assert.ok(await connection.stopBroker(10_000), "The runner did not stop.");
connection.close();

const report = {
  scriptBytes: script.byteLength,
  bunDownloadBytes: archiveBytes.byteLength,
  startMs,
  signature: signature.stderr
    .split("\n")
    .filter((line) => /^(?:Identifier|Signature|CodeDirectory|TeamIdentifier)|allow-jit/u.test(line)),
};
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
logger.info("The runner started from the packaged app.", report);
rmSync(root, { recursive: true, force: true });
