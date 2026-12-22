// Run on a supported server platform with bun scripts/antigravity-first-start-e2e.ts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { providerFailureStatus } from "../src/backend/agent/provider-status";
import { resolveAntigravityCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { needsServerDefaultCliDownload } from "../src/main/server-default-provider-clis";

const out = resolve(import.meta.dirname, "../.openbot-build/antigravity-first-start-e2e");
const root = await mkdtemp(join(tmpdir(), "pokebots-first-start-"));
const manager = new ProviderRuntimeManager({
  root: join(root, "runtimes"),
  downloadRoot: join(root, "downloads"),
  isProviderOn: (id) => id === "antigravity",
});
const report: { passed: boolean; version?: string; source?: string } = { passed: false };
try {
  await runCauseEffect(manager.initialize());
  const phase = manager.getStatus().providers.antigravity?.phase;
  assert.equal(phase, "not-downloaded");
  const error = await runCauseEffect(resolveAntigravityCli({ systemCandidates: [] })).then(
    () => assert.fail("Unexpected CLI"),
    (cause: unknown) => cause,
  );
  const row = { id: "antigravity" as const, ...providerFailureStatus("antigravity", error, null) };
  assert.equal(row.state, "not-installed");
  assert.equal(needsServerDefaultCliDownload(row, phase), false);
  assert.equal(needsServerDefaultCliDownload(row, phase, true), true);
  await runCauseEffect(manager.downloadAndWait("antigravity"));
  const installed = manager.getStatus().providers.antigravity;
  assert.equal(installed?.phase, "ready");
  assert.equal(needsServerDefaultCliDownload(row, installed?.phase, true), false);
  const cli = await runCauseEffect(
    resolveAntigravityCli({ systemCandidates: [], bundledExecutable: manager.executablePath("antigravity") }),
  );
  assert.equal(cli.source, "managed");
  assert.equal(cli.version, installed?.version);
  report.source = cli.source;
  report.version = cli.version;
  report.passed = true;
} finally {
  await runCauseEffect(manager.stop()).catch(() => undefined);
  await rm(root, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(JSON.stringify(report));
}
