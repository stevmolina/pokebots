// Runs the real `ProviderRuntimeManager` with older managed CLIs on disk and a network that fails,
// then works. Checks that automatic updates download one at a time, that a failed one is marked
// "retrying" and tries again by itself, that the next try installs the update once the network works,
// that failures count as "lasting" only when all tries of this start are used and the failures began
// long enough ago (also before a restart), and that a failure the user asked for has no mark.
// `bun run test:provider-automatic-update-retry`.
// Writes .openbot-build/provider-automatic-update-retry-e2e/report.json.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { ManagedProviderId } from "@pokebots/contracts/agent-providers";
import type { ProviderRuntimeSnapshot } from "@pokebots/contracts/ipc";
import lockValue from "../native-runtime.lock.json";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { parseAgentRuntimeLock } from "./agent-runtime-lock";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-automatic-update-retry-e2e");
const WAIT_MS = 15_000;
const OLD_VERSION = "0.0.1";
const VERSION = "999.0.0";
const PROVIDERS: ManagedProviderId[] = ["codex", "opencode", "pi", "antigravity"];
const root = await mkdtemp(join(tmpdir(), "openbot-provider-automatic-update-retry-"));

const packageRoot = join(root, "package");
mkdirSync(join(packageRoot, "bin"), { recursive: true });
mkdirSync(join(packageRoot, "codex-path"), { recursive: true });
writeFileSync(join(packageRoot, "codex-package.json"), JSON.stringify({ version: VERSION }));
writeFileSync(join(packageRoot, "bin", "codex"), `#!/bin/sh\necho "codex-cli ${VERSION}"\n`);
chmodSync(join(packageRoot, "bin", "codex"), 0o755);
writeFileSync(join(packageRoot, "bin", "codex-code-mode-host"), "");
writeFileSync(join(packageRoot, "codex-path", "rg"), "");
const archivePath = join(root, "codex.tar.gz");
execFileSync("tar", ["-czf", archivePath, "-C", packageRoot, "bin", "codex-path", "codex-package.json"]);
const archive = readFileSync(archivePath);
const license = Buffer.from("Apache License 2.0 (test copy)\n");
const sha256 = (value: Buffer) => createHash("sha256").update(value).digest("hex");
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
        assetSha256: sha256(archive),
        downloadBytes: archive.length,
        installedBytes: 1_000_000,
      },
    },
  },
};

let online = false;
async function fetchImpl(input: string | URL | Request): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!online) throw new TypeError("fetch failed");
  if (url.endsWith("/LICENSE")) return new Response(license);
  if (url.includes("codex") && url.endsWith(".tar.gz"))
    return new Response(archive, { headers: { "content-length": String(archive.length) } });
  return new Response("not found", { status: 404 });
}

const managers: ProviderRuntimeManager[] = [];
/** A manager on the store `name`. The same name again is a restart of the app. */
async function start(name: string, waits: number[], lastingFailureMs: number) {
  const manager = new ProviderRuntimeManager({
    root: join(root, name),
    platform: "linux",
    architecture: "x64",
    lock,
    fetchImpl,
    autoUpdateProviders: () => true,
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    automaticRetryWaitsMs: waits,
    automaticStartDelayMs: 0,
    lastingFailureMs,
  });
  managers.push(manager);
  for (const provider of PROVIDERS) {
    const executable = manager.executablePath(provider);
    assert.ok(executable);
    const bin = join(dirname(dirname(dirname(executable))), OLD_VERSION, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, basename(executable)), "#!/bin/sh\n", { mode: 0o755 });
  }
  await runCauseEffect(manager.initialize());
  const snapshots: ProviderRuntimeSnapshot[] = [];
  manager.on("status", (snapshot) => snapshots.push(snapshot));
  return { manager, snapshots };
}

function until(
  manager: ProviderRuntimeManager,
  label: string,
  check: (snapshot: ProviderRuntimeSnapshot) => boolean,
): Promise<ProviderRuntimeSnapshot> {
  return new Promise((resolveWait, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), WAIT_MS);
    const listener = (snapshot: ProviderRuntimeSnapshot) => {
      if (!check(snapshot)) return;
      clearTimeout(timer);
      manager.off("status", listener);
      resolveWait(snapshot);
    };
    manager.on("status", listener);
  });
}

const marks = (snapshot: ProviderRuntimeSnapshot) =>
  PROVIDERS.map((provider) => snapshot.providers[provider].automaticFailure ?? null);
const allFailed = (snapshot: ProviderRuntimeSnapshot) =>
  PROVIDERS.every((provider) => snapshot.providers[provider].phase === "download-error");

type Mark = ProviderRuntimeSnapshot["providers"]["codex"]["automaticFailure"] | null;
interface Report {
  passed: boolean;
  firstMarks?: Mark[];
  mostDownloadsAtOnce?: number;
  retried?: { version: string | null; mark: Mark };
  userFailureHasNoMark?: boolean;
  recentMarks?: Mark[];
  laterFirstMark?: Mark;
  laterMarks?: Mark[];
}
const report: Report = { passed: false };
try {
  // 1. All fail, one at a time, with no offer while they wait. The network works at the next try.
  const first = await start("retry", [300, 300, 300], 86_400_000);
  const failed = until(first.manager, "each update to fail", allFailed);
  first.manager.startUpdateChecks();
  report.firstMarks = marks(await failed);
  assert.deepEqual(report.firstMarks, ["retrying", "retrying", "retrying", "retrying"]);
  const most = Math.max(
    ...first.snapshots.map(
      (snapshot) => PROVIDERS.filter((provider) => snapshot.providers[provider].phase === "downloading").length,
    ),
  );
  report.mostDownloadsAtOnce = most;
  assert.equal(most, 1, "one update downloads at a time");
  assert.ok(
    first.snapshots.every((snapshot) =>
      PROVIDERS.every((provider) => {
        const { phase, availableVersion } = snapshot.providers[provider];
        return phase === "downloading" || phase === "download-error" || (availableVersion ?? null) === null;
      }),
    ),
    "an update that waits for a slot shows no offer",
  );
  const updated = until(first.manager, "the retry to install Codex", (s) => s.providers.codex.phase === "ready");
  online = true;
  const done = (await updated).providers.codex;
  report.retried = { version: done.version, mark: done.automaticFailure ?? null };
  assert.deepEqual(report.retried, { version: VERSION, mark: null }, "the next try installs it with no user");
  online = false;

  // 2. A failure of an update that the user asked for has no mark.
  const asked = until(first.manager, "the user's update to fail", (s) => {
    const { phase, automaticFailure } = s.providers.pi;
    return phase === "download-error" && automaticFailure === undefined;
  });
  await runCauseEffect(first.manager.download("pi"));
  await asked;
  report.userFailureHasNoMark = true;
  await runCauseEffect(first.manager.stop());

  // 3. With the tries used, a failure that began too recently still is "retrying".
  const recent = await start("lasting", [], 86_400_000);
  const recentFailed = until(recent.manager, "the recent failures", allFailed);
  recent.manager.startUpdateChecks();
  report.recentMarks = marks(await recentFailed);
  assert.deepEqual(report.recentMarks, ["retrying", "retrying", "retrying", "retrying"]);
  await runCauseEffect(recent.manager.stop());

  // 4. A day later, after a restart: "lasting", but only once the tries of this start are used.
  const file = join(root, "lasting", ".downloads", "automatic-update-failures-v1.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(saved.failures).sort(), [...PROVIDERS].sort(), "each failure is saved");
  for (const failure of Object.values<{ since: number }>(saved.failures)) failure.since -= 86_400_000;
  writeFileSync(file, JSON.stringify(saved));
  const later = await start("lasting", [100], 86_400_000);
  const laterFirst = until(later.manager, "the first failures after the restart", (s) => marks(s).some(Boolean));
  const lasting = until(later.manager, "lasting failures", (s) => marks(s).every((mark) => mark === "lasting"));
  later.manager.startUpdateChecks();
  report.laterFirstMark = marks(await laterFirst).find(Boolean) ?? null;
  assert.equal(report.laterFirstMark, "retrying", "the first failure after a start is quiet");
  report.laterMarks = marks(await lasting);
  report.passed = true;
} finally {
  for (const manager of managers) await runCauseEffect(manager.stop()).catch(() => undefined);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
