// Runs the real `ProviderRuntimeManager` against a local HTTP server that sends at a set link speed.
// Checks that automatic updates leave the link to the user: they wait after the start, download one
// at a time, and are slower than a download the user asked for, which also takes over a running one.
// Checks that a new copy that answers too late costs no second download, also for a CLI with no
// published hash (Grok, as Cursor), that a closed connection resumes, that the limit follows a slow link
// and a faster one, that another start failure removes the archive and downloads it
// again only for the user, that a digest mismatch downloads again, and which kept archives go.
// `bun run test:provider-quiet-download`. Writes .openbot-build/provider-quiet-download-e2e/report.json.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { ManagedProviderId } from "@pokebots/contracts/agent-providers";
import type { ProviderRuntimeSnapshot } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import lockValue from "../native-runtime.lock.json";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { ProviderRuntimeFailure } from "../src/main/provider-runtime-effects";
import { ProviderRuntimeManager, type ProviderRuntimeManagerOptions } from "../src/main/provider-runtime-manager";
import { parseAgentRuntimeLock } from "./agent-runtime-lock";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-quiet-download-e2e");
const WAIT_MS = 30_000;
const OLD_VERSION = "0.0.1";
const VERSION = "999.0.0";
const MEGABYTE = 1024 * 1024;
/** The speed of the fake link, and the size of each archive, so a full-speed download takes under 1 s. */
const LINK_BYTES_PER_SECOND = 8 * MEGABYTE;
const ARCHIVE_BYTES = 5 * MEGABYTE;
/** The product rule with short pieces: a quarter of the link. */
const PACE = {
  pieceMs: 400,
  minPieceBytes: 16 * 1024,
  maxPieceBytes: 8 * 1024 * 1024,
  share: 0.25,
  floorBytesPerSecond: 8 * 1024,
};
/** The size of the small Grok binary of the cases that do not measure speed. */
const SMALL_BYTES = 2 * 1024 * 1024;
/** A slow link, and the same link later. */
const SLOW_LINK = 100 * 1024;
const FASTER_LINK = 1_000 * 1024;

const root = await mkdtemp(join(tmpdir(), "openbot-provider-quiet-download-"));
const sha256 = (value: Buffer) => createHash("sha256").update(value).digest("hex");
const license = Buffer.from("Apache License 2.0 (test copy)\n");

// Codex: an archive with a published hash.
const packageRoot = join(root, "package");
mkdirSync(join(packageRoot, "bin"), { recursive: true });
mkdirSync(join(packageRoot, "codex-path"), { recursive: true });
writeFileSync(join(packageRoot, "codex-package.json"), JSON.stringify({ version: VERSION }));
writeFileSync(join(packageRoot, "bin", "codex"), `#!/bin/sh\necho "codex-cli ${VERSION}"\n`);
chmodSync(join(packageRoot, "bin", "codex"), 0o755);
writeFileSync(join(packageRoot, "bin", "codex-code-mode-host"), "");
writeFileSync(join(packageRoot, "codex-path", "rg"), randomBytes(ARCHIVE_BYTES));
const codexPath = join(root, "codex.tar.gz");
execFileSync("tar", ["-czf", codexPath, "-C", packageRoot, "bin", "codex-path", "codex-package.json"]);
const codexArchive = readFileSync(codexPath);
// Grok: one binary with no published hash. A script that stops before its padding.
const grokHead = Buffer.from(`#!/bin/sh\necho "grok ${VERSION}"\nexit 0\n`);
const grokOfSize = (bytes: number) => Buffer.concat([grokHead, Buffer.alloc(bytes - grokHead.length, "#")]);
let grokBinary = grokOfSize(ARCHIVE_BYTES);
let link = LINK_BYTES_PER_SECOND;

const pinned = parseAgentRuntimeLock(lockValue);
const lock = {
  ...pinned,
  codex: {
    ...pinned.codex,
    version: VERSION,
    tag: `rust-v${VERSION}`,
    licenseSha256: sha256(license),
    artifacts: {
      ...pinned.codex.artifacts,
      "linux-x64": {
        ...pinned.codex.artifacts["linux-x64"],
        assetSha256: sha256(codexArchive),
        downloadBytes: codexArchive.length,
        installedBytes: 1_000_000,
      },
    },
  },
  grok: { ...pinned.grok, licenseSha256: sha256(license), noticesSha256: sha256(license) },
};

/** Downloads of a whole archive from its first byte, by provider. */
const fullDownloads = { codex: 0, grok: 0 };
let corrupt = false;
/** Closes the connection of the download that reaches this position, once. */
let cutAt: number | null = null;
/** Each download request: the range asked for, with `null` for the rest of the file. */
const requests: { offset: number; length: number | null }[] = [];
/** The link becomes slow at the next request for this much or more, which this then holds. */
let slowAtLength: number | null = null;
const slowedPieces: { offset: number; length: number }[] = [];

const server = createServer((request, response) => {
  const url = request.url ?? "";
  const provider = url.includes("codex") ? "codex" : "grok";
  const body = provider === "codex" ? codexArchive : grokBinary;
  if (url.endsWith("/stable")) return void response.end(`${VERSION}\n`);
  if (url.endsWith("/LICENSE") || url.endsWith("/THIRD-PARTY-NOTICES")) return void response.end(license);
  // The size question of a release check.
  if (request.headers.range === "bytes=0-0") {
    response.writeHead(206, { "content-range": `bytes 0-0/${body.length}`, "content-length": "1" });
    return void response.end(body.subarray(0, 1));
  }
  const range = /^bytes=(\d+)-(\d*)$/u.exec(request.headers.range ?? "");
  const offset = Number(range?.[1] ?? 0);
  const last = range?.[2] ? Number(range[2]) : body.length - 1;
  if (offset === 0) fullDownloads[provider] += 1;
  const asked = range?.[2] ? last + 1 - offset : null;
  requests.push({ offset, length: asked });
  if (slowAtLength !== null && asked !== null && asked >= slowAtLength) {
    slowAtLength = null;
    slowedPieces.push({ offset, length: asked });
    link = SLOW_LINK;
  }
  const data = corrupt ? Buffer.alloc(body.length, "x") : body;
  if (last === body.length - 1) corrupt = false;
  response.writeHead(range ? 206 : 200, {
    "content-length": String(last + 1 - offset),
    ...(range ? { "content-range": `bytes ${offset}-${last}/${data.length}` } : {}),
  });
  // Two downloads at once each keep their own place.
  let position = offset;
  void (async () => {
    // When the next chunk is due, so a change of the link's speed takes effect at once.
    let next = performance.now();
    while (position <= last && !response.destroyed) {
      if (cutAt !== null && position >= cutAt) {
        cutAt = null;
        return void response.destroy();
      }
      const size = Math.min(64 * 1024, Math.ceil(link / 20));
      const end = Math.min(position + size, last + 1);
      const chunk = data.subarray(position, end);
      position = end;
      // The callback comes when the socket took the chunk, so a client that stops reading stops this.
      await new Promise((done) => response.write(chunk, done));
      next = Math.max(next, performance.now() - 100) + (chunk.length * 1_000) / link;
      const ahead = next - performance.now();
      if (ahead > 0) await new Promise((done) => setTimeout(done, ahead));
    }
    response.end();
  })();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

/** Every upstream request goes to the local server. Release sources that the test does not fake fail. */
async function fetchImpl(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const fake =
    url.pathname.endsWith("/LICENSE") ||
    url.pathname.endsWith("/THIRD-PARTY-NOTICES") ||
    (url.pathname.endsWith(".tar.gz") && url.pathname.includes("codex")) ||
    url.hostname === "x.ai";
  if (!fake) return new Response("not found", { status: 404 });
  return await fetch(`${origin}${url.pathname}`, init);
}

const managers: ProviderRuntimeManager[] = [];
/** How each activation of a new copy ends, in turn. When the list is empty, it succeeds. */
const activations: string[] = [];

async function start(
  name: string,
  providers: ManagedProviderId[],
  options: Partial<ProviderRuntimeManagerOptions> = {},
) {
  const on = new Set<string>(providers);
  const manager = new ProviderRuntimeManager({
    root: join(root, name),
    downloadRoot: join(root, name, ".downloads"),
    platform: "linux",
    architecture: "x64",
    lock,
    fetchImpl,
    isProviderOn: (provider) => on.has(provider),
    autoUpdateProviders: () => true,
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    automaticStartDelayMs: 0,
    automaticDownloadPace: PACE,
    automaticRetryWaitsMs: [100, 100, 100],
    updateRuntime: (_runtime, install) =>
      install().pipe(
        Effect.flatMap(() => {
          const failure = activations.shift();
          return failure ? Effect.fail(new ProviderRuntimeFailure({ cause: new Error(failure) })) : Effect.void;
        }),
      ),
    ...options,
  });
  managers.push(manager);
  for (const provider of providers) {
    const executable = manager.executablePath(provider);
    assert.ok(executable);
    const bin = join(dirname(dirname(dirname(executable))), OLD_VERSION, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, basename(executable)), "#!/bin/sh\n", { mode: 0o755 });
  }
  await runCauseEffect(manager.initialize());
  const downloads = join(root, name, ".downloads");
  const archives = () =>
    existsSync(downloads) ? readdirSync(downloads).filter((file) => file.includes(".partial")) : [];
  return { manager, on, downloads, archives, installRoot: (p: string) => join(root, name, p, "linux-x64", VERSION) };
}

function until(manager: ProviderRuntimeManager, label: string, check: (snapshot: ProviderRuntimeSnapshot) => boolean) {
  return new Promise<void>((resolveWait, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), WAIT_MS);
    const listener = (snapshot: ProviderRuntimeSnapshot) => {
      if (!check(snapshot)) return;
      clearTimeout(timer);
      manager.off("status", listener);
      resolveWait();
    };
    manager.on("status", listener);
    listener(manager.getStatus());
  });
}
const ready = (manager: ProviderRuntimeManager, provider: "codex" | "grok") =>
  until(manager, `${provider} to be ready`, (s) => s.providers[provider].phase === "ready");
const failed = (manager: ProviderRuntimeManager, provider: "codex" | "grok") =>
  until(manager, `${provider} to fail`, (s) => s.providers[provider].phase === "download-error");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** The bytes of the partial file of a manager's download. */
const saved = (run: { downloads: string; archives: () => string[] }) => {
  const partial = run.archives().find((file) => file.endsWith(".partial"));
  return partial ? statSync(join(run.downloads, partial)).size : 0;
};
const timedOut = (provider: string) => sourceText("error.provider.cliTimedOut", { provider });

interface Report {
  passed: boolean;
  delay?: { downloadsBefore: number; mostAtOnce: number; totalMs: number };
  speed?: {
    automaticMs: number;
    manualMs: number;
    pieces: number;
    manualRequests: number;
    ratesKbPerSecond: number[];
  };
  takeover?: { restMs: number; newDownloads: number; lastRequestLength: number | null };
  timeouts?: { provider: string; downloads: number; installKept: boolean; archiveKept: boolean; left: string[] }[];
  badCopy?: { automaticDownloads: number; installKept: boolean; left: string[]; afterRetry: number };
  closed?: { fullDownloads: number; wasCut: boolean; errors: number };
  slowLink?: { share: number; ratesKbPerSecond: number[] };
  fasterLink?: { share: number | null; ratesKbPerSecond: number[] };
  slowerLink?: { pieceBytes: number; arrivedBytes: number; nextPieceBytes: number | null; ratesKbPerSecond: number[] };
  mismatch?: { left: string[]; downloads: number };
  cleanup?: { replaced: boolean; keptForRetry: boolean; goneWhenOff: boolean; stale: boolean; recent: boolean };
  error?: string;
}
const report: Report = { passed: false };
try {
  // 1. Nothing downloads before the start delay ends. Then one at a time.
  const delayed = await start("delay", ["codex", "grok"], { automaticStartDelayMs: 600 });
  let most = 0;
  delayed.manager.on("status", (s) => {
    most = Math.max(most, [s.providers.codex, s.providers.grok].filter((p) => p.phase === "downloading").length);
  });
  const startedAt = performance.now();
  delayed.manager.startUpdateChecks();
  await pause(400);
  const early = fullDownloads.codex + fullDownloads.grok;
  await Promise.all([ready(delayed.manager, "codex"), ready(delayed.manager, "grok")]);
  report.delay = { downloadsBefore: early, mostAtOnce: most, totalMs: Math.round(performance.now() - startedAt) };
  assert.equal(early, 0, "no automatic download before the delay ends");
  assert.equal(most, 1, "one automatic download at a time");

  // 2. An automatic download takes a part of the link. The user's takes all of it.
  const speedFrom = requests.length;
  let started = performance.now();
  const automaticRates: number[] = [];
  const measured = (into: number[]) => (bytesPerSecond: number) => into.push(Math.round(bytesPerSecond / 1024));
  const automatic = await start("automatic", ["grok"], {
    automaticDownloadPace: { ...PACE, measured: measured(automaticRates) },
  });
  automatic.manager.startUpdateChecks();
  await ready(automatic.manager, "grok");
  const automaticMs = Math.round(performance.now() - started);
  const pieces = requests.slice(speedFrom);
  const manual = await start("manual", ["grok"], { autoUpdateProviders: () => false });
  await runCauseEffect(manual.manager.checkForUpdates()).catch(() => undefined);
  const manualFrom = requests.length;
  started = performance.now();
  await runCauseEffect(manual.manager.download("grok"));
  await ready(manual.manager, "grok");
  const manualMs = Math.round(performance.now() - started);
  report.speed = {
    automaticMs,
    manualMs,
    pieces: pieces.length,
    manualRequests: requests.length - manualFrom,
    ratesKbPerSecond: automaticRates,
  };
  assert.ok(automaticMs > manualMs * 2, "an automatic download is much slower than the user's");
  assert.ok(pieces.length > 1 && pieces.every((piece) => piece.length !== null), "each request is for one piece");
  assert.deepEqual(requests.slice(manualFrom), [{ offset: 0, length: null }]);

  // 3. The user takes over a running automatic download: the rest comes in one request, at full speed.
  const takeover = await start("takeover", ["grok"], {
    automaticDownloadPace: { ...PACE, share: 0.03 },
  });
  takeover.manager.startUpdateChecks();
  await until(takeover.manager, "slow progress", (s) => (s.providers.grok.progress ?? 0) >= 10);
  started = performance.now();
  const before = fullDownloads.grok;
  await runCauseEffect(takeover.manager.download("grok"));
  await ready(takeover.manager, "grok");
  const restMs = Math.round(performance.now() - started);
  const rest = requests.at(-1)?.length ?? null;
  report.takeover = { restMs, newDownloads: fullDownloads.grok - before, lastRequestLength: rest };
  assert.ok(restMs < 5_000, "the rest arrives at full speed");
  assert.deepEqual([fullDownloads.grok - before, rest], [0, null], "the same download goes on, in one request");
  grokBinary = grokOfSize(SMALL_BYTES);

  // 4. The new copy answers too late. The automatic retry installs it from the kept archive.
  for (const provider of ["grok", "codex"] as const) {
    const late = await start(`late-${provider}`, [provider]);
    const count = fullDownloads[provider];
    activations.push(timedOut(provider));
    const failure = failed(late.manager, provider);
    late.manager.startUpdateChecks();
    await failure;
    const installKept = existsSync(late.installRoot(provider));
    const archiveKept = late.archives().length > 0;
    await ready(late.manager, provider);
    const result = { downloads: fullDownloads[provider] - count, installKept, archiveKept, left: late.archives() };
    report.timeouts = [...(report.timeouts ?? []), { provider, ...result }];
    assert.deepEqual(result, { downloads: 1, installKept: false, archiveKept: true, left: [] });
  }

  // 5. The new copy does not start for another reason: its archive goes, automatic tries do not
  //    download it again, and the user's Retry does.
  const bad = await start("bad", ["grok"]);
  let count = fullDownloads.grok;
  activations.push("The new copy exited.");
  bad.manager.startUpdateChecks();
  await failed(bad.manager, "grok");
  await pause(800);
  const automaticDownloads = fullDownloads.grok - count;
  const installKept = existsSync(bad.installRoot("grok"));
  const left = bad.archives();
  await runCauseEffect(bad.manager.download("grok"));
  await ready(bad.manager, "grok");
  report.badCopy = { automaticDownloads, installKept, left, afterRetry: fullDownloads.grok - count };
  assert.deepEqual(report.badCopy, { automaticDownloads: 1, installKept: false, left: [], afterRetry: 2 });

  // 6. A digest mismatch deletes the file, and the next try downloads it again.
  const mismatch = await start("mismatch", ["codex"], { automaticRetryWaitsMs: [500] });
  count = fullDownloads.codex;
  corrupt = true;
  const rejected = failed(mismatch.manager, "codex");
  mismatch.manager.startUpdateChecks();
  await rejected;
  const afterMismatch = mismatch.archives();
  await ready(mismatch.manager, "codex");
  report.mismatch = { left: afterMismatch, downloads: fullDownloads.codex - count };
  assert.deepEqual(report.mismatch, { left: [], downloads: 2 });

  // 7. A connection that closes in an automatic download goes on with `Range`, with no failure.
  const cut = await start("cut", ["grok"]);
  count = fullDownloads.grok;
  let errors = 0;
  cut.manager.on("status", (s) => {
    if (s.providers.grok.phase === "download-error") errors += 1;
  });
  cutAt = SMALL_BYTES / 2;
  cut.manager.startUpdateChecks();
  await ready(cut.manager, "grok");
  report.closed = { fullDownloads: fullDownloads.grok - count, wasCut: cutAt === null, errors };
  assert.deepEqual(report.closed, { fullDownloads: 1, wasCut: true, errors: 0 });

  // 8. A slow link gets a slow download: it takes about a quarter, with no floor that fills the link.
  grokBinary = grokOfSize(200 * 1024);
  link = SLOW_LINK;
  const slowRates: number[] = [];
  const slow = await start("slow", ["grok"], { automaticDownloadPace: { ...PACE, measured: measured(slowRates) } });
  slow.manager.startUpdateChecks();
  await until(slow.manager, "the slow download", (s) => s.providers.grok.phase === "downloading");
  const slowFrom = performance.now();
  await ready(slow.manager, "grok");
  const slowShare = grokBinary.length / ((performance.now() - slowFrom) / 1_000) / SLOW_LINK;
  report.slowLink = { share: Number(slowShare.toFixed(2)), ratesKbPerSecond: slowRates };
  assert.ok(slowShare > 0.15 && slowShare < 0.45, `a slow link gives about a quarter, not ${slowShare}`);

  // 9. The link speeds up: the pieces grow and the download still takes about a quarter.
  grokBinary = grokOfSize(2 * MEGABYTE);
  const fasterRates: number[] = [];
  /** Where the download was when a piece first measured the faster link. */
  const fast: { bytes: number; at: number }[] = [];
  const faster = await start("faster", ["grok"], {
    automaticDownloadPace: {
      ...PACE,
      measured: (bytesPerSecond) => {
        measured(fasterRates)(bytesPerSecond);
        if (bytesPerSecond > SLOW_LINK * 3) fast.push({ bytes: saved(faster), at: performance.now() });
      },
    },
  });
  faster.manager.startUpdateChecks();
  await until(faster.manager, "the download on the slow link", () => fasterRates.length > 0);
  link = FASTER_LINK;
  await ready(faster.manager, "grok");
  const since = fast[0];
  const fasterShare = since
    ? (grokBinary.length - since.bytes) / ((performance.now() - since.at) / 1_000) / FASTER_LINK
    : null;
  report.fasterLink = {
    share: fasterShare === null ? null : Number(fasterShare.toFixed(2)),
    ratesKbPerSecond: fasterRates,
  };
  // Stuck at the slow limit this is 0.03, and with no limit 1.
  assert.ok(fasterShare !== null && fasterShare > 0.1 && fasterShare < 0.5, `the limit follows, not ${fasterShare}`);

  // 10. The link slows down as a large piece starts: the piece is cut, and the next one is small.
  grokBinary = grokOfSize(ARCHIVE_BYTES);
  link = LINK_BYTES_PER_SECOND;
  const slowerRates: number[] = [];
  const slower = await start("slower", ["grok"], {
    automaticDownloadPace: { ...PACE, measured: measured(slowerRates) },
  });
  const slowerFrom = requests.length;
  slowAtLength = 512 * 1024;
  slower.manager.startUpdateChecks();
  /** The request after the slowed piece. */
  const following = () => {
    const at = requests.findIndex((piece, index) => index >= slowerFrom && piece.offset === slowedPieces[0]?.offset);
    return at === -1 ? undefined : requests[at + 1];
  };
  const limit = performance.now() + 15_000;
  while (!following() && performance.now() < limit) await pause(50);
  const slowed = slowedPieces[0];
  const next = following();
  assert.ok(slowed && next, "a large piece met the slow link, and another request followed");
  report.slowerLink = {
    pieceBytes: slowed.length,
    arrivedBytes: next.offset - slowed.offset,
    nextPieceBytes: next.length,
    ratesKbPerSecond: slowerRates,
  };
  assert.ok(next.offset - slowed.offset < slowed.length, "the slowed piece is cut before its end");
  assert.ok(next.length !== null && next.length < slowed.length, "the next piece is smaller");
  link = LINK_BYTES_PER_SECOND;
  await runCauseEffect(slower.manager.download("grok"));
  await ready(slower.manager, "grok");

  // 11. Kept archives go: a newer version replaces one, the provider is turned off, or it gets old.
  const kept = await start("kept", ["grok", "codex"], { autoUpdateProviders: () => false });
  mkdirSync(kept.downloads, { recursive: true });
  const older = "grok-linux-x64-0.1.0.partial";
  writeFileSync(join(kept.downloads, older), "old");
  activations.push(timedOut("Grok"));
  await runCauseEffect(kept.manager.checkForUpdates()).catch(() => undefined);
  await runCauseEffect(kept.manager.download("grok"));
  await failed(kept.manager, "grok");
  const replaced = !kept.archives().includes(older);
  const keptForRetry = kept.archives().length > 0;
  kept.on.delete("grok");
  await runCauseEffect(kept.manager.providerUseChanged());
  const goneWhenOff = kept.archives().length === 0;
  const stale = join(kept.downloads, "codex-linux-x64-1.0.0.partial");
  const recent = join(kept.downloads, "codex-linux-x64-2.0.0.partial");
  writeFileSync(stale, "stale");
  writeFileSync(recent, "recent");
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(stale, eightDaysAgo, eightDaysAgo);
  await runCauseEffect(kept.manager.initialize());
  report.cleanup = { replaced, keptForRetry, goneWhenOff, stale: existsSync(stale), recent: existsSync(recent) };
  assert.deepEqual(report.cleanup, {
    replaced: true,
    keptForRetry: true,
    goneWhenOff: true,
    stale: false,
    recent: true,
  });

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  for (const manager of managers) await runCauseEffect(manager.stop()).catch(() => undefined);
  server.closeAllConnections();
  server.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
