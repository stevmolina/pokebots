// Starts the real `ProviderRuntimeManager` again after it installed a CLI, as a server restart does,
// with a fake Codex package and no network. The install is the pinned version first, then a newer
// release that an update check finds. Each start after an install must take the saved check: it does
// not run the CLI again. A file that changed is still found: the copy is checked again and refused.
// `bun run test:provider-runtime-start-check`.
// Writes .openbot-build/provider-runtime-start-check-e2e/report.json with the start times.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { appendFile, chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import lockValue from "../native-runtime.lock.json";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { parseAgentRuntimeLock } from "./agent-runtime-lock";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-runtime-start-check-e2e");
const PINNED = "998.0.0";
const LATEST = "999.0.0";
/** Large enough that a check which reads the copy again shows in the start time. */
const PAYLOAD_BYTES = 200_000_000;
const root = await mkdtemp(join(tmpdir(), "openbot-provider-runtime-start-check-"));
const store = join(root, "store");
/** The fake CLI adds a line here each time it runs. */
const runs = join(root, "runs");
const sha256 = (value: Buffer) => createHash("sha256").update(value).digest("hex");
const license = Buffer.from("Apache License 2.0 (test copy)\n");

async function codexPackage(version: string): Promise<Buffer> {
  const directory = join(root, `package-${version}`);
  mkdirSync(join(directory, "bin"), { recursive: true });
  mkdirSync(join(directory, "codex-path"), { recursive: true });
  writeFileSync(join(directory, "codex-package.json"), JSON.stringify({ version }));
  const cli = join(directory, "bin", "codex");
  writeFileSync(cli, `#!/bin/sh\necho run >> '${runs}'\necho "codex-cli ${version}"\n`);
  await chmod(cli, 0o755);
  writeFileSync(join(directory, "bin", "codex-code-mode-host"), Buffer.alloc(PAYLOAD_BYTES));
  writeFileSync(join(directory, "codex-path", "rg"), "");
  const archive = join(root, `codex-${version}.tar.gz`);
  execFileSync("tar", ["-czf", archive, "-C", directory, "bin", "codex-path", "codex-package.json"]);
  return readFileSync(archive);
}

const archives = new Map([
  [PINNED, await codexPackage(PINNED)],
  [LATEST, await codexPackage(LATEST)],
]);
const archiveOf = (version: string): Buffer => {
  const archive = archives.get(version);
  assert.ok(archive, `an archive of ${version}`);
  return archive;
};
const parsed = parseAgentRuntimeLock(lockValue);
const asset = parsed.codex.artifacts["linux-x64"];
const lock = {
  ...parsed,
  codex: {
    ...parsed.codex,
    version: PINNED,
    tag: `rust-v${PINNED}`,
    licenseSha256: sha256(license),
    artifacts: {
      ...parsed.codex.artifacts,
      "linux-x64": {
        ...asset,
        assetSha256: sha256(archiveOf(PINNED)),
        downloadBytes: archiveOf(PINNED).length,
        installedBytes: PAYLOAD_BYTES * 2,
      },
    },
  },
};

const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith("/releases/latest") && url.includes("openai/codex"))
    return Response.json({
      tag_name: `rust-v${LATEST}`,
      assets: [{ name: asset.asset, digest: `sha256:${sha256(archiveOf(LATEST))}`, size: archiveOf(LATEST).length }],
    });
  if (url.endsWith("/LICENSE")) return new Response(new Uint8Array(license));
  const version = [PINNED, LATEST].find((candidate) => url.includes(`rust-v${candidate}/`));
  if (version) {
    const archive = archiveOf(version);
    return new Response(new Uint8Array(archive), { headers: { "content-length": String(archive.length) } });
  }
  return new Response("not found", { status: 404 });
};

const manager = () =>
  new ProviderRuntimeManager({
    root: store,
    platform: "linux",
    architecture: "x64",
    lock,
    fetchImpl,
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
  });

const cliRuns = () => readFileSync(runs, "utf8").split("\n").filter(Boolean).length;

/** One server start over the store: how long it took, what Codex reads as, and whether the CLI ran. */
async function restart() {
  const next = manager();
  const before = cliRuns();
  const startedAt = performance.now();
  const status = await runCauseEffect(next.initialize());
  const ms = Math.round(performance.now() - startedAt);
  await runCauseEffect(next.stop());
  const { phase, version } = status.providers.codex;
  return { ms, phase, version, cliRuns: cliRuns() - before };
}

type Start = Awaited<ReturnType<typeof restart>>;
const report: {
  passed: boolean;
  afterInstall?: Start;
  afterUpdate?: Start;
  afterChange?: Start;
  error?: string;
} = { passed: false };

try {
  const first = manager();
  await runCauseEffect(first.initialize());
  await runCauseEffect(first.downloadAndWait("codex"));
  await runCauseEffect(first.stop());
  report.afterInstall = await restart();

  const updating = manager();
  await runCauseEffect(updating.initialize());
  await runCauseEffect(updating.checkForUpdates());
  await runCauseEffect(updating.downloadAndWait("codex"));
  await runCauseEffect(updating.stop());
  report.afterUpdate = await restart();

  await appendFile(join(store, "codex", "linux-x64", LATEST, "bin", "codex"), "# changed\n");
  report.afterChange = await restart();

  assert.deepEqual(
    [report.afterInstall.phase, report.afterInstall.version, report.afterInstall.cliRuns],
    ["ready", PINNED, 0],
  );
  assert.deepEqual(
    [report.afterUpdate.phase, report.afterUpdate.version, report.afterUpdate.cliRuns],
    ["ready", LATEST, 0],
  );
  // The changed copy is refused without a run, so the start falls back to the older one, which verifies.
  assert.deepEqual([report.afterChange.phase, report.afterChange.version], ["ready", PINNED]);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
