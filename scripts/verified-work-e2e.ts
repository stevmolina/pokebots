import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VerifiedWork } from "../src/main/verified-work";

const profile = await mkdtemp(join(tmpdir(), "pokebots-verified-work-"));
const store = join(profile, "verified-work-v1.json");
const build = "123456789";
let now = 1_000_000;
let work = new VerifiedWork(store, "staging", build, () => now);
const checks: Record<string, boolean> = {};

function action(name: string, event: string, run = "", extra: Record<string, string> = {}): Record<string, string> {
  return work.apply(
    new URLSearchParams({
      action: name,
      agent: "owner",
      task: "parent",
      workflow: "release",
      event,
      run,
      build,
      target: "staging",
      type: "ship-feature",
      ...extra,
    }),
  );
}

try {
  assert.throws(() => action("start", "disabled"), /disabled/u);
  action("policy", "policy", "", { enabled: "yes" });
  const run = action("start", "start").run;
  assert.ok(run);
  assert.equal(action("start", "start").run, run, "a duplicate start must return the current run");
  checks.defaultOffAndDuplicate = true;
  const { rename } = await import("node:fs/promises");
  await rename(store, `${store}.delayed`);
  const delayed = new VerifiedWork(store, "staging", build, () => now);
  assert.equal(delayed.status("owner", "ordinary"), undefined);
  assert.equal(delayed.status("owner", "parent"), "pending", "Proof requirement survives absent result store");
  assert.throws(
    () => delayed.apply(new URLSearchParams({ action: "policy", agent: "owner", workflow: "release", enabled: "no" })),
    /unavailable/u,
  );
  await rename(`${store}.delayed`, store);
  work = delayed;
  checks.delayedResultAfterRestart = true;

  action("delegate", "delegate", run, { workerAgent: "worker", workerTask: "child" });
  work.observeTaskOutcome("worker", "child", "failed", "worker-failed");
  assert.equal(work.status("owner", "parent"), "failed");
  work = new VerifiedWork(store, "staging", build, () => now);
  assert.equal(work.status("owner", "parent"), "failed", "root ownership must survive restart");
  checks.rootOwnershipAndRestart = true;

  const notices: string[] = [];
  await work.tick(
    () => "completed",
    async (_agent, _task, event) => void notices.push(event),
  );
  await work.tick(
    () => "completed",
    async (_agent, _task, event) => void notices.push(event),
  );
  assert.equal(notices.length, 1, "a failure notice must be sent once");
  work = new VerifiedWork(store, "staging", build, () => now);
  await work.tick(
    () => "completed",
    async (_agent, _task, event) => void notices.push(event),
  );
  assert.equal(notices.length, 1, "a delivered notice must stay delivered after restart");
  checks.ownerNoticeOnce = true;

  action("retry", "retry-1", run, { safe: "yes" });
  assert.equal(work.report().interventions, 0, "A retry does not require a human");
  work = new VerifiedWork(store, "staging", "abcdefabcdefabcdefabcdefabcdefabcdefabcd", () => now);
  assert.throws(() => action("installed", "wrong-build", run));
  work = new VerifiedWork(store, "staging", build, () => now);
  action("installed", "installed-1", run);
  assert.throws(() => action("verify", "no-flow", run, { proof: "proof" }));
  work.observeTaskOutcome("worker", "child", "completed", "real-flow");
  assert.throws(() => action("verify", "no-pr", run, { proof: "proof" }));
  action("pull-request", "pr-open", run, { state: "open" });
  assert.throws(() => action("verify", "open-pr", run, { proof: "proof" }));
  action("pull-request", "pr-merged", run, { state: "merged" });
  checks.buildFlowAndPullRequestGate = true;

  type Proof = {
    run: string;
    agent: string;
    task: string;
    workflow: string;
    target: string;
    build: string;
    at: number;
    exitCode: number;
    checks: Array<{ name: string; passed: boolean }>;
  };
  const proof = (overrides: Partial<Proof> = {}): Proof => ({
    run,
    agent: "owner",
    task: "parent",
    workflow: "release",
    target: "staging",
    build,
    at: now,
    exitCode: 0,
    checks: [{ name: "real-flow", passed: true }],
    ...overrides,
  });
  const writeProof = (value: Proof) => writeFile(`${store}.proof.json`, JSON.stringify(value), { mode: 0o600 });
  await writeProof(proof({ exitCode: 1 }));
  assert.throws(() => action("verify", "failed-proof", run, { proof: "proof" }));
  await writeProof(proof({ at: 1 }));
  assert.throws(() => action("verify", "stale-proof", run, { proof: "proof" }));
  await writeProof(proof({ task: "wrong" }));
  assert.throws(() => action("verify", "wrong-proof", run, { proof: "proof" }));
  await writeProof(proof());
  action("verify", "verified", run, { proof: "proof" });
  assert.equal(work.status("owner", "parent"), "verified");
  checks.mandatoryMatchingProof = true;

  action("reopen", "reopen", run);
  action("failed", "failure-2", run);
  action("retry", "retry-2", run, { safe: "yes" });
  action("failed", "failure-3", run);
  action("retry", "retry-3", run, { safe: "yes" });
  action("failed", "failure-4", run);
  assert.throws(() => action("wait", "bypass", run), /Retry required/u);
  assert.throws(() => action("retry", "retry-4", run, { safe: "yes" }), /denied/u);
  checks.retryCapAcrossHandoffs = true;

  action("cancel", "cancel", run);
  assert.throws(() => action("return", "late-return", run));
  const after = work.report();
  assert.equal(after.handoffs, 1);
  assert.equal(after.reopens, 1);
  assert.equal(after.interventions, 0);
  assert.equal(after.retries, 3);
  assert.equal(after.attentionTime, "unavailable");
  checks.cancelAndMetrics = true;

  checks.noHumanForRetries = true;
  const waitTask = "waiting";
  const waiting = (name: string, event: string, currentRun = "", extra: Record<string, string> = {}) =>
    work.apply(
      new URLSearchParams({
        action: name,
        agent: "owner",
        task: waitTask,
        workflow: "release",
        event,
        run: currentRun,
        build,
        target: "staging",
        type: "deliver-proof",
        ...extra,
      }),
    );
  const waitRun = waiting("start", "wait-start").run;
  assert.equal(waiting("wait", "wait", waitRun).state, "waiting");
  now += 16 * 60_000;
  await work.tick(
    () => "completed",
    async () => assert.fail("waiting work must not notify"),
  );
  waiting("resume", "resume", waitRun);
  now += 16 * 60_000;
  await work.tick(
    () => "completed",
    async () => undefined,
  );
  assert.equal(work.status("owner", waitTask), "failed", "active work must stall after 15 minutes");
  checks.waitAndStall = true;

  work.enrollRelease("owner", "automatic", now);
  assert.equal(work.status("owner", "automatic"), "pending");
  work.observeHumanAnswer("owner", "automatic", "turn-1");
  work.observeHumanAnswer("owner", "automatic", "turn-1");
  assert.equal(work.report().interventions, 1);
  checks.automaticAndUniqueAnswer = true;
  const report = { passed: Object.values(checks).every(Boolean), checks, metrics: work.report() };
  const output = join(process.cwd(), ".openbot-build", "verified-work");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await rm(profile, { recursive: true, force: true });
}
