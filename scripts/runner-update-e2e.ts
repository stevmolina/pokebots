// Checks the update of a headless runner from its home, with real parts: the real agent service and Team API
// runner routes, the built `runner.js` as a real process with its supervisor, and a stand-in `claude`.
//
// It checks: what the home says of a current, an out-of-date, an old and a container runner; an update of an
// idle runner; an update while a turn runs, with a message that waits for the restart; a download with a bad
// checksum; a new file that breaks the private database and does not start; a new runner on an old home; the
// signals and exit codes of the supervisor; automatic updates of a runner that is online, busy, off or on a
// home that restarts, and their limit with a program that does not start; and, where a user systemd runs, that `Restart=on-failure` sees no
// restart. `--slow` adds a new file that starts and never reaches the home (100 s).
//
// `RUNNER_UPDATE_E2E_OLD=<runner.js of an earlier release>` also runs that program as the old runner.
// `bun run test:runner-update`. Writes .openbot-build/runner-update-e2e/report.json.
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import type { HostRunner } from "@pokebots/contracts/team-protocol/host-runners-v1";
import { SESSION_RUNNER_STATE_INTERVAL_MS } from "@pokebots/contracts/team-protocol/session-runner-v1";
import { runnerIdFromSessionId, SESSION_RUNNER_V2_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v2";
import {
  claudeExecutable,
  createAgent,
  createHome,
  finish,
  holdTurns,
  home as homeFolder,
  installStandIn,
  isAlive,
  MEMBER,
  pass,
  releaseTurn,
  root,
  runCauseEffect,
  settle,
  turnLog,
  waitFor,
} from "./session-runner-e2e-support";

const { savePairedHome, ensureRunnerDir, homeServerId, readRunnerId } = await import(
  "../src/main/headless-runner-store"
);
const { serverRunnerId } = await import("../src/main/session-runner-client");
const { RunnerPrograms } = await import("../src/main/runner-programs");
const { routeSessionRunnerV2 } = await import("../src/main/team-api/route-session-runner-v2");

const NAME = "runner-update-e2e";
const OLD_REVISION = "a".repeat(40);
const NEW_REVISION = "b".repeat(40);
const BROKEN_REVISION = "c".repeat(40);

// ---- the programs ----

function build(revision: string): string {
  const file = join(root, `runner-${revision.slice(0, 4)}.js`);
  execFileSync(process.execPath, ["scripts/build-runner.ts", file], {
    cwd: resolve(import.meta.dirname, ".."),
    env: { ...process.env, POKEBOTS_BUILD_COMMIT: revision },
    stdio: "ignore",
  });
  return file;
}
const oldProgram = build(OLD_REVISION);
const newProgram = build(NEW_REVISION);
/** It ends at once. */
const brokenProgram = join(root, "runner-broken.js");
writeFileSync(brokenProgram, `// pokebots-runner-build:${BROKEN_REVISION}\nprocess.exit(3);\n`);
/** It starts, and never says anything to the home. */
const silentProgram = join(root, "runner-silent.js");
writeFileSync(silentProgram, `// pokebots-runner-build:${BROKEN_REVISION}\nsetInterval(() => {}, 1000);\n`);
// ---- the home ----

await installStandIn();
const h = await createHome({ pairingDir: join(root, "pairing") });
h.host.attach({
  send: (sessionId, event) => h.host.sendPaired(runnerIdFromSessionId(sessionId) ?? "", event),
  agentsOnlyFor: (memberId) => (memberId === MEMBER ? [...h.agentIds] : []),
});
const pairing = h.host.runnerPairing();
assert.ok(pairing);
let offered = newProgram;
let automatic = false;
/** Moves the clock of the home, for the pause between two automatic tries. */
let skewMs = 0;
const newPrograms = () =>
  new RunnerPrograms({
    pairing,
    isOnline: (id) => h.host.isOnline(id),
    programPath: offered,
    ownRevision: undefined,
    automatic,
    now: () => Date.now() + skewMs,
  });
let programs = newPrograms();
let corrupt = false;
/** A home of before the updates: it has no version of a runner, and no program route. */
let oldHome = false;
const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === SESSION_RUNNER_V2_ROUTES.program && corrupt) {
    const bytes = readFileSync(offered);
    bytes.write("X", bytes.length - 10);
    response.writeHead(200, { "content-length": bytes.length }).end(bytes);
    return;
  }
  void routeSessionRunnerV2(
    { request, response, method: request.method ?? "POST", url },
    {
      ...pairing,
      pairing: pairing.store,
      host: h.host,
      programs: oldHome ? undefined : programs,
      agentsOnlyFor: () => [...h.agentIds],
      singleOwner: () => MEMBER,
    },
  );
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
assert.ok(address && typeof address !== "string");
const homeUrl = `http://127.0.0.1:${address.port}`;

// ---- the runners ----

interface Runner {
  id: string;
  dir: string;
  file: string;
  args: string[];
  process: ChildProcess;
  output: () => string;
  exited: Promise<number | null>;
}
const running = new Set<Runner>();

async function pair(name: string, program: string) {
  const dir = ensureRunnerDir(join(root, name));
  const id = serverRunnerId(readRunnerId(dir), homeServerId(homeUrl));
  const code = await pairing?.store.issuePairingCode({ trust: "strict", ttlMs: 60_000 });
  const paired = await pairing?.store.consumePairingCode({
    code: code ?? "",
    runnerId: id,
    name,
    kind: "server",
    memberId: MEMBER,
  });
  assert.ok(paired);
  savePairedHome(dir, {
    id: homeServerId(homeUrl),
    homeUrl,
    name,
    kind: "server",
    token: paired.token,
    pairedAt: new Date().toISOString(),
  });
  const install = join(root, `${name}-install`);
  mkdirSync(install);
  const file = join(install, "runner.js");
  copyFileSync(program, file);
  return { dir, id, file, token: paired.token, args: [file, "run", "--dir", dir] };
}

const runnerEnvironment = { HOME: homeFolder, OPENBOT_CLAUDE_PATH: claudeExecutable };

function launch(paired: Pick<Runner, "id" | "dir" | "file" | "args">, env: Record<string, string> = {}): Runner {
  const child = spawn(process.execPath, paired.args, { env: { ...process.env, ...runnerEnvironment, ...env } });
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (chunk) => {
      output += String(chunk);
    });
  const runner: Runner = {
    ...paired,
    process: child,
    output: () => output,
    exited: new Promise((done) => child.on("exit", done)),
  };
  running.add(runner);
  return runner;
}

async function startRunner(name: string, program: string, env: Record<string, string> = {}): Promise<Runner> {
  const runner = launch(await pair(name, program), env);
  try {
    await until(runner.id, ({ online }) => online);
  } catch (error) {
    throw new Error(`${name} did not start: ${runner.output()}`, { cause: error });
  }
  return runner;
}

async function stopRunner(runner: Runner): Promise<number | null> {
  runner.process.kill("SIGTERM");
  const code = await runner.exited;
  running.delete(runner);
  return code;
}

async function runnerOf(id: string): Promise<HostRunner> {
  const found = (await programs.list()).runners.find((candidate) => candidate.id === id);
  assert.ok(found);
  return found;
}

async function until(id: string, ready: (runner: HostRunner) => boolean, timeoutMs = 40_000): Promise<HostRunner> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const runner = await runnerOf(id);
    if (ready(runner)) return runner;
    if (Date.now() > deadline) throw new Error(`Timed out. The runner is ${JSON.stringify(runner)}.`);
    await settle(50);
  }
}

const children = (pid: number | undefined): number[] =>
  execFileSync("ps", ["-e", "-o", "pid=,ppid="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().split(/\s+/u).map(Number))
    .flatMap(([child, parent]) => (parent === pid && child ? [child] : []));

const same = (left: string, right: string) => readFileSync(left).equals(readFileSync(right));
/** A new agent does one turn on this runner. */
async function worksOn(runnerId: string, tag: string): Promise<void> {
  const agent = await createAgent(h, `Agent ${tag}`);
  await runCauseEffect(h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: runnerId }));
  assert.equal((await h.send(agent.id, `[turn:${tag}][wait] Work.`)).status, "completed");
}
/** Files of an update that did not take must not stay. */
const leftovers = (runner: { file: string }) =>
  readdirSync(resolve(runner.file, "..")).filter((name) => name !== "runner.js" && name !== "runner.js.previous");

let error: string | undefined;
try {
  // ---- an idle runner ----
  const a = await startRunner("Alpha", oldProgram);
  const before = await runnerOf(a.id);
  assert.deepEqual(
    { version: before.version, canUpdate: before.canUpdate, reason: before.reason, step: before.step },
    { version: "outdated", canUpdate: true, reason: null, step: null },
  );
  pass("an earlier program shows as out of date, with an update");

  const steps = new Set<string>();
  await programs.update(a.id);
  const updated = await until(a.id, (runner) => {
    if (runner.step) steps.add(runner.step);
    return runner.online && runner.version === "current";
  });
  assert.deepEqual([updated.canUpdate, updated.step, updated.failure], [false, null, null]);
  // The home knows the new program a moment before the supervisor puts it in place.
  await waitFor("the new program file", () => same(a.file, newProgram));
  assert.ok(same(`${a.file}.previous`, oldProgram), "The previous program is kept.");
  assert.deepEqual(leftovers(a), []);
  assert.ok(isAlive(a.process.pid ?? 0), "The process that the service manager watches did not end.");
  assert.ok(steps.has("restarting"), `The home shows the restart: ${[...steps].join(", ")}`);
  pass("an idle runner takes the program of the home, keeps the previous one, and its main process stays");

  // ---- a turn runs ----
  await stopRunner(a);
  const b = await startRunner("Bravo", oldProgram);
  const agent = await createAgent(h, "Update Bot");
  await runCauseEffect(h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: b.id }));
  const deliveryOf = async (text: string) => {
    const receipt = await runCauseEffect(h.service.sendMessage({ agentId: agent.id, text }));
    const id = receipt.deliveries[0]?.id;
    assert.ok(id);
    return id;
  };
  const statusOf = (id: string) => h.mailbox.getDelivery(id)?.delivery.status;
  const held = await deliveryOf("[turn:held][wait] Work.");
  await waitFor("the turn on the runner", () => turnLog().some(({ tag }) => tag === "held"));
  const provider = turnLog().find(({ tag }) => tag === "held")?.pid;
  if (process.platform === "linux")
    assert.doesNotMatch(readFileSync(`/proc/${provider}/environ`, "utf8"), /NODE_CHANNEL|POKEBOTS_RUNNER_/u);
  await programs.update(b.id);
  await until(b.id, ({ step }) => step === "waiting");
  await settle(3_000);
  assert.equal((await runnerOf(b.id)).step, "waiting");
  assert.equal(statusOf(held), "running");
  assert.ok(same(b.file, oldProgram), "The file does not change while the turn runs.");
  pass("an update waits while a turn runs, and the turn goes on");

  releaseTurn();
  await waitFor("the turn to end", () => statusOf(held) === "completed");
  await until(b.id, ({ step }) => step === "restarting");
  // The runner is away now. The message waits for it.
  // `[wait]` with an open gate answers after 50 ms: a turn that ends in the moment it starts is another case.
  const next = await deliveryOf("[turn:after][wait] More.");
  await until(b.id, ({ online, version }) => online && version === "current");
  await waitFor("the new program file", () => same(b.file, newProgram));
  await waitFor("the message of the restart", () => statusOf(next) === "completed", 60_000);
  const conversation = await runCauseEffect(h.service.readConversation(agent.id));
  for (const tag of ["held", "after"])
    assert.equal(
      conversation.messages.filter(({ text }) => text === `Done: ${tag}`).length,
      1,
      `One answer to ${tag}.`,
    );
  pass("the turn ends, the runner restarts, and a message sent in the restart runs one time on the new program");
  assert.equal(children(b.process.pid).length, 1, "One runner process works.");
  assert.equal(await stopRunner(b), 0);
  assert.ok(!h.host.isOnline(b.id));
  pass("SIGTERM to the main process ends the runner with code 0");

  // ---- a bad download ----
  const c = await startRunner("Charlie", oldProgram);
  corrupt = true;
  await programs.update(c.id);
  const refused = await until(c.id, ({ failure }) => failure !== null);
  assert.deepEqual([refused.failure, refused.online, refused.canUpdate], ["checksum", true, true]);
  assert.ok(same(c.file, oldProgram));
  assert.deepEqual(leftovers(c), []);
  corrupt = false;
  pass("a download with a bad checksum changes nothing, and the update can start again");

  // ---- a new file that does not start ----
  offered = brokenProgram;
  programs = newPrograms();
  await until(c.id, ({ version }) => version === "outdated", 60_000);
  const pids = children(c.process.pid);
  await programs.update(c.id);
  const back = await until(c.id, ({ failure, online }) => failure !== null && online);
  assert.deepEqual([back.failure, back.version, back.canUpdate], ["start", "outdated", true]);
  assert.ok(same(c.file, oldProgram), "The program file is the old one.");
  assert.deepEqual(leftovers(c), []);
  assert.notDeepEqual(children(c.process.pid), pids, "The old program started again.");
  await worksOn(c.id, "after-failure");
  pass("a new file that does not start gives the old program back, online");

  if (process.argv.includes("--slow")) {
    offered = silentProgram;
    programs = newPrograms();
    await until(c.id, ({ version }) => version === "outdated", 60_000);
    await programs.update(c.id);
    const late = await until(c.id, ({ failure, online }) => failure !== null && online, 150_000);
    assert.equal(late.failure, "start");
    assert.ok(same(c.file, oldProgram));
    pass("a new file that starts and never reaches the home gives the old program back");
  }
  offered = newProgram;
  programs = newPrograms();
  await until(c.id, ({ canUpdate }) => canUpdate, 60_000);
  await programs.update(c.id);
  await until(c.id, ({ online, version }) => online && version === "current");
  await waitFor("the new program file", () => same(c.file, newProgram));
  pass("after the failures, a good update still works");

  // ---- the machine stops in the middle of an update ----
  offered = silentProgram;
  programs = newPrograms();
  await until(c.id, ({ canUpdate }) => canUpdate, 60_000);
  await programs.update(c.id);
  await until(c.id, ({ step }) => step === "restarting");
  const trial = await waitFor("the trial to start", () => {
    const [pid] = children(c.process.pid);
    return pid && readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(".next") ? pid : null;
  });
  c.process.kill("SIGKILL");
  process.kill(trial, "SIGKILL");
  await c.exited;
  running.delete(c);
  offered = newProgram;
  programs = newPrograms();
  await waitFor("the home to miss the runner", () => !h.host.isOnline(c.id), 90_000);
  const again = launch(c);
  const after = await until(c.id, ({ online, version }) => online && version === "current", 60_000);
  assert.equal(after.reason, null);
  assert.ok(same(c.file, newProgram), "The program from before the update runs.");
  await worksOn(c.id, "after-stop");
  pass("a machine that stops in the middle of an update starts again on the program from before it");

  // ---- the supervisor dies ----
  const [orphan] = children(again.process.pid);
  assert.ok(orphan);
  again.process.kill("SIGKILL");
  await waitFor("the runner to end with its supervisor", () => !isAlive(orphan));
  running.delete(again);
  pass("a killed main process leaves no runner behind");

  // ---- runners with no button ----
  const d = await startRunner("Delta", oldProgram, { OPENBOT_IMAGE_REVISION: OLD_REVISION.slice(0, 9) });
  const contained = await programs.update(d.id).then(() => runnerOf(d.id));
  assert.deepEqual(
    [contained.version, contained.canUpdate, contained.reason, contained.step],
    ["outdated", false, "container", null],
  );
  await stopRunner(d);
  const e = await pair("Echo", oldProgram);
  chmodSync(resolve(e.file, ".."), 0o555);
  const locked = spawn(process.execPath, e.args, { env: { ...process.env, ...runnerEnvironment }, stdio: "ignore" });
  const readOnly = await until(e.id, ({ online }) => online);
  assert.deepEqual([readOnly.version, readOnly.canUpdate, readOnly.reason], ["outdated", false, "read-only"]);
  await pairing.store.revokeRunner(e.id);
  assert.equal(await new Promise((done) => locked.on("exit", done)), 0);
  chmodSync(resolve(e.file, ".."), 0o755);
  assert.ok(!(await programs.list()).runners.some(({ id }) => id === e.id));
  pass("a container runner and a read-only file show a reason and take no update; a removed runner leaves the list");

  // ---- old and new versions on both sides ----
  const f = await pair("Foxtrot", oldProgram);
  const oldState = await fetch(`${homeUrl}${SESSION_RUNNER_V2_ROUTES.state}`, {
    method: "POST",
    headers: { authorization: `Bearer ${f.token}`, "content-type": "application/json" },
    body: JSON.stringify({ runnerId: f.id, available: true, machineName: "F", providers: [], kind: "server" }),
  });
  assert.equal(oldState.status, 200);
  const silent = await programs.update(f.id).then(() => runnerOf(f.id));
  assert.deepEqual(
    [silent.online, silent.version, silent.canUpdate, silent.reason],
    [true, "unknown", false, "old-runner"],
  );
  pass("the state of a runner of before this field still works, and its version is unknown");

  const released = process.env.RUNNER_UPDATE_E2E_OLD;
  if (released) {
    const g = await startRunner("Golf", released);
    const row = await programs.update(g.id).then(() => runnerOf(g.id));
    assert.deepEqual([row.version, row.canUpdate, row.reason], ["unknown", false, "old-runner"]);
    await worksOn(g.id, "golf");
    await stopRunner(g);
    pass("the real program of an earlier release works on this home, with an unknown version");
  }

  oldHome = true;
  const i = await startRunner("India", newProgram);
  assert.equal((await runnerOf(i.id)).version, "unknown", "An old home hears no version.");
  await worksOn(i.id, "india");
  await stopRunner(i);
  oldHome = false;
  pass("a new runner works on a home that knows no versions");

  // ---- with no click ----
  offered = oldProgram;
  automatic = true;
  programs = newPrograms();
  const k = await startRunner("Kilo", oldProgram);
  const l = await startRunner("Lima", oldProgram);
  const auto = await createAgent(h, "Automatic Bot");
  holdTurns();
  await runCauseEffect(h.service.updateSessionPlacement({ agentId: auto.id, taskId: null, runOn: l.id }));
  const receipt = await runCauseEffect(h.service.sendMessage({ agentId: auto.id, text: "[turn:auto][wait] Work." }));
  const working = receipt.deliveries[0]?.id;
  assert.ok(working);
  await waitFor("the turn on Lima", () => turnLog().some(({ tag }) => tag === "auto"));
  const m = await startRunner("Mike", oldProgram);
  await stopRunner(m);
  // The home updates and restarts: it has the new program and remembers no offer.
  offered = newProgram;
  programs = newPrograms();
  await until(k.id, ({ online, version }) => online && version === "current", 60_000);
  await waitFor("the new program file", () => same(k.file, newProgram));
  pass("a home with a new version updates an idle runner with no click");
  await until(l.id, ({ step }) => step === "waiting", 60_000);
  assert.ok(same(l.file, oldProgram));
  assert.equal(h.mailbox.getDelivery(working)?.delivery.status, "running");
  releaseTurn();
  await waitFor("the turn to end", () => h.mailbox.getDelivery(working)?.delivery.status === "completed");
  await until(l.id, ({ online, version }) => online && version === "current", 60_000);
  await waitFor("the new program file", () => same(l.file, newProgram));
  await stopRunner(l);
  pass("an automatic update waits for the turn of a busy runner, and the turn completes");
  launch(m);
  await until(m.id, ({ online, version }) => online && version === "current", 60_000);
  await waitFor("the new program file", () => same(m.file, newProgram));
  for (const runner of running) if (runner.id === m.id) await stopRunner(runner);
  pass("a runner that was off gets the update when it connects again");

  offered = brokenProgram;
  programs = newPrograms();
  const failedOnce = async () => {
    const failing = await until(
      k.id,
      ({ online, failure, step }) => online && failure !== null && step === null,
      60_000,
    );
    assert.deepEqual([failing.failure, failing.canUpdate], ["start", true]);
    assert.ok(same(k.file, newProgram), "The program that works stays.");
  };
  const tries = () => k.output().split("The new runner program did not reach the home").length - 1;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await waitFor(`automatic try ${attempt}`, () => tries() === attempt, 60_000);
    await failedOnce();
    skewMs += 11 * 60_000;
  }
  await settle(SESSION_RUNNER_STATE_INTERVAL_MS + 5_000);
  assert.equal(tries(), 3, "No fourth try.");
  await failedOnce();
  await worksOn(k.id, "kilo");
  pass("a version that does not start is tried three times, the list says so, and the runner works");
  await stopRunner(k);
  offered = newProgram;
  automatic = false;
  programs = newPrograms();

  // ---- the service manager ----
  const systemd = (() => {
    try {
      return execFileSync("systemctl", ["--user", "is-system-running"], { encoding: "utf8" }).trim() === "running";
    } catch {
      return false;
    }
  })();
  if (systemd) {
    const unit = `pokebots-${NAME}-${process.pid}`;
    const j = await pair("Juliett", oldProgram);
    execFileSync("systemd-run", [
      "--user",
      "--collect",
      `--unit=${unit}`,
      "--property=Restart=on-failure",
      ...Object.entries({ ...runnerEnvironment, PATH: process.env.PATH ?? "" }).map(([k, v]) => `--setenv=${k}=${v}`),
      process.execPath,
      ...j.args,
    ]);
    try {
      const show = () =>
        execFileSync("systemctl", ["--user", "show", unit, "-p", "MainPID,NRestarts,ActiveState"], {
          encoding: "utf8",
        });
      await until(j.id, ({ canUpdate }) => canUpdate);
      const first = show();
      await programs.update(j.id);
      await until(j.id, ({ online, version }) => online && version === "current");
      await waitFor("the new program file", () => same(j.file, newProgram));
      assert.equal(show(), first, "The service has the same main process and no restart.");
      assert.match(first, /NRestarts=0/u);
    } finally {
      execFileSync("systemctl", ["--user", "stop", unit]);
    }
    pass("a systemd service with Restart=on-failure takes the update with no restart of the service");
  }
} catch (failure) {
  error = failure instanceof Error ? (failure.stack ?? failure.message) : String(failure);
  for (const runner of running) error += `\n--- ${runner.id}\n${runner.output().slice(-3_000)}`;
} finally {
  for (const runner of [...running]) await stopRunner(runner);
  server.closeAllConnections();
  server.close();
  await h.close();
}
await finish(NAME, { passed: error === undefined, ...(error ? { error } : {}) });
