// Checks that an open wait does not stay open for ever when its job dies, and that a crash loses no turn.
// A child process runs the real agent service, SQLite stores, Local scripts server and running-work file
// on a temporary profile, with a fake Codex app-server that logs each turn and calls the real tools. This
// process starts real detached jobs, kills them, and stops the host with SIGTERM (a quit) or SIGKILL (a
// crash). The check-in schedule is the real one with short times.
// Checks: a healthy job stays asleep and holds an automatic update; a killed job, a job that a restart
// killed, a reused pid and a silent log wake the agent one time; a job that ends with `wake.sh` wakes it
// one time only; an event that the host cannot check wakes the agent on the schedule; a wait from before
// the migration keeps its data and gets checks; a turn that a SIGKILL cut continues one time, at most
// three times in a day, and a turn that a quit stopped does not.
// `bun run test:agent-wait-checkins [name part]`. Writes
// .openbot-build/agent-waits-tools-e2e/checkins-report.json, in the folder that CI uploads.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS, DEFAULT_AGENT_DEFAULTS, latestTurnAnswer } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { WaitCheckTimes } from "../src/backend/agent-waits/wait-checkins";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-waits-tools-e2e");
const WAKE_COMMANDS = resolve(import.meta.dirname, "../resources/cli");
const CHECK_NOTE = "Pokebots checked work that you wait for";
const CRASH_NOTE = "Pokebots stopped unexpectedly";
const NEVER = 60 * 60_000;
/** The last step is far away, so a finding is the only thing that wakes the agent. */
const TIMES: WaitCheckTimes = {
  stepsMs: [400, 800, 1_200, 1_600, 2_000, 2_400, 2_800, 3_200],
  everyMs: NEVER,
  uncheckedFromMs: NEVER,
  graceMs: 1_000,
  passMs: 100,
  holdUpdateMs: NEVER,
};

const agentIds = z.object({ agentId: z.string(), routineId: z.string() });
/** What a command answers: the IDs of a new agent, or what holds an automatic update. */
const outcome = z.object({ ids: agentIds.optional(), activeWork: z.array(z.string()).optional() });
const reply = z.object({ id: z.number(), value: outcome.optional(), error: z.string().optional() });
/** The part of a prompt after the messages that it repeats. */
const currentPart = (text: string) => text.split("--- current message ---").at(-1) ?? "";
const logEntry = z.object({ kind: z.enum(["turn", "tool"]), text: z.string() });
type AgentIds = z.infer<typeof agentIds>;
type Outcome = z.infer<typeof outcome>;
type Command = { op: "agent"; name: string } | { op: "tell"; agentId: string; text: string } | { op: "active-work" };

// A message with <<CALL{…}CALL>> makes the fake call that tool. HOLD keeps the turn open while the hold
// file exists, and the note of a crash does too. When an older app refuses `job`, the fake calls again
// without it, so the same script shows what that app does.
const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
const { createInterface } = require("node:readline");
if (process.argv.includes("--version")) { process.stdout.write("codex-cli 0.160.1\\n"); process.exit(0); }
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const log = (kind, text) => fs.appendFileSync(process.env.CHECKINS_E2E_LOG, JSON.stringify({ kind, text }) + "\\n");
process.stdout.on("error", () => process.exit(0));
let counter = 0;
const calls = new Map();
const call = (turn, request) => {
  const id = "tool-" + process.pid + "-" + ++counter;
  calls.set(id, { turn, request });
  write({ id, method: "item/tool/call", params: { ...turn, callId: "call-" + id, namespace: "openbot", tool: request.tool, arguments: request.arguments } });
};
const end = (turn, hold) => {
  if (hold && fs.existsSync(process.env.CHECKINS_E2E_HOLD)) return setTimeout(() => end(turn, hold), 25);
  write({ method: "item/completed", params: { ...turn, item: { type: "agentMessage", id: "m-" + turn.turnId, text: "Done.", phase: "final_answer" } } });
  write({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turn.turnId, status: "completed" } } });
};
const lines = createInterface({ input: process.stdin });
lines.on("close", () => process.exit(0));
lines.on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const respond = (result) => write({ id: message.id, result });
  if (!message.method) {
    const open = calls.get(message.id);
    if (!open) return;
    calls.delete(message.id);
    const text = JSON.stringify(message.result ?? message.error);
    log("tool", text);
    if (!message.result?.success && open.request.arguments.job) {
      const { job, ...rest } = open.request.arguments;
      return call(open.turn, { ...open.request, arguments: rest });
    }
    return end(open.turn, false);
  }
  switch (message.method) {
    case "account/read": return respond({ account: { type: "chatgpt", email: "fixture@example.test" } });
    case "account/rateLimits/read": return respond({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return respond({ data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] });
    case "plugin/list": return respond({ marketplaces: [] });
    case "config/read": return respond({ config: { mcp_servers: {} }, layers: [] });
    case "thread/start": return respond({ thread: { id: "thread-" + process.pid + "-" + ++counter, turns: [] } });
    case "thread/resume":
    case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "hooks/list":
    case "thread/turns/list":
    case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "turn/start": {
      const turn = { threadId: params.threadId, turnId: "turn-" + process.pid + "-" + ++counter };
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      log("turn", text);
      respond({ turn: { id: turn.turnId, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId: turn.threadId, turn: { id: turn.turnId } } });
      const current = text.split("--- current message ---").at(-1);
      const crash = text.includes(${JSON.stringify(CRASH_NOTE)});
      // A wake quotes the request that opened the wait. Only the request itself calls the tool.
      const named = crash || current.includes("--- open waits that this run wakes ---") ? null : /<<CALL([\\s\\S]*?)CALL>>/.exec(current);
      return setImmediate(() => (named ? call(turn, JSON.parse(named[1])) : end(turn, crash || current.includes("HOLD"))));
    }
    default:
      if (message.id !== undefined) respond({});
  }
});
`;

const hostRoot = process.env.CHECKINS_E2E_HOST_ROOT;
if (hostRoot) await runHost(hostRoot);
else await drive(process.argv[2] ?? "");

/** The part of the app under test, with the wiring of `application-services.ts`. SIGTERM is a quit. */
async function runHost(root: string): Promise<void> {
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
  const resumeFile = await import("../src/main/agent-resume-file");
  const { AutomationServer } = await import("../src/main/automation-server");
  const unused = () => Effect.die(new Error("Not used by this check."));
  const browser: AgentBrowserHost = {
    listTabs: () => [],
    beginTakeover: unused,
    endTakeover: () => {},
    userControlTabFor: () => null,
    awaitUserControlRelease: unused,
    resolveUploadTarget: unused,
    handleDynamicTool: unused,
    onChanged: () => () => {},
    onControlChanged: () => () => {},
    onDocumentChanged: () => () => {},
    clearControls: () => {},
    endControl: () => {},
    close: () => Effect.void,
    clearAgentSession: () => Effect.void,
    shareTab: () => undefined,
    unshareThread: () => undefined,
    agentTab: () => null,
  };
  const userData = join(root, "user-data");
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, join(root, "home"), database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    memoryReviewInterval: () => 0,
    waitCheckTimes: JSON.parse(process.env.CHECKINS_E2E_TIMES ?? "{}"),
  });
  const automation = new AutomationServer({
    root: store.automationRoot,
    wakeCommands: WAKE_COMMANDS,
    listAgents: () => agents.listAgents(),
    agentDefaults: () => ({ ...DEFAULT_AGENT_DEFAULTS, automationRunsPerHour: 30 }),
    listModels: () => agents.listModels(),
    listRoutines: (agentId) => agents.listRoutines(agentId),
    runRoutine: (input) => agents.runRoutineFromAutomation(input),
    sendMessage: (input) => agents.sendMessage(input),
    getLocalAttention: (agentId) => agents.getLocalAttention(agentId),
    respondToLocalAttention: (agentId, input) => agents.respondToLocalAttention(agentId, input),
    delivery: (deliveryId) => mailbox.getDelivery(deliveryId)?.delivery ?? null,
    turnAnswer: (agentId, turnId) =>
      latestTurnAnswer(database.readTurnAssistantMessages(agentId, turnId), turnId)?.text ?? null,
    updateAgent: (input) => agents.updateAgent(input),
    clearAgentContext: (agentId) => agents.clearAgentContext(agentId),
  });
  const warn = (message: string) => process.stderr.write(`${message}\n`);
  const resumePath = join(userData, resumeFile.AGENT_RESUME_FILE);
  // An app from before the check-ins has no list of running work.
  const running =
    "RunningWorkFile" in resumeFile
      ? new resumeFile.RunningWorkFile(join(userData, resumeFile.AGENT_RUNNING_FILE), warn, 50)
      : null;
  process.on("SIGTERM", async () => {
    running?.quit();
    await Effect.runPromise(automation.stop());
    await runCauseEffect(agents.stop()).catch(() => undefined);
    database.close();
    process.exit(0);
  });
  await runCauseEffect(
    agents.initialize({
      continueTurns: running
        ? resumeFile.openAgentResumeAfterStop(resumePath, running, warn)
        : resumeFile.openAgentResume(resumePath, warn),
      rosterLoaded: Effect.sync(() => running?.start(() => agents.restartSnapshot())),
    }),
  );
  await Effect.runPromise(automation.sync());

  async function run(command: Command): Promise<Outcome> {
    if (command.op === "active-work") return { activeWork: agents.hasActiveWork() };
    if (command.op === "tell") {
      await runCauseEffect(agents.sendMessage({ agentId: command.agentId, text: command.text }));
      return {};
    }
    const agent = await runCauseEffect(
      agents.createAgentProfile({
        name: command.name,
        description: "Waits for jobs",
        avatarSeed: command.name.toLowerCase(),
        avatarHue: null,
        provider: "codex",
      }),
    );
    await runCauseEffect(agents.updateAgent({ agentId: agent.id, allowAutomation: true }));
    const routine = agents.createRoutine({
      agentId: agent.id,
      name: "Job ended",
      instruction: "Read the result of the job.",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
    await Effect.runPromise(automation.sync());
    return { ids: { agentId: agent.id, routineId: routine.id } };
  }
  createInterface({ input: process.stdin }).on("line", async (line) => {
    const { id, command }: { id: number; command: Command } = JSON.parse(line);
    const answer = await run(command).then(
      (value) => ({ id, value }),
      (error) => ({ id, error: String(error) }),
    );
    process.stdout.write(`REPLY${JSON.stringify(answer)}\n`);
  });
  process.stdout.write("host-ready\n");
}

interface Host {
  child: ChildProcess;
  exited: Promise<void>;
  output: () => string;
}

async function drive(only: string): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-wait-checkins-"));
  const userData = join(root, "user-data");
  const automation = join(userData, "automation");
  const logPath = join(root, "fake.jsonl");
  const holdFile = join(root, "hold");
  const jobs = new Set<ChildProcess>();
  const report: { checks: { name: string; passed: boolean; detail?: unknown; error?: string }[]; passed: boolean } = {
    checks: [],
    passed: false,
  };
  let host: Host | null = null;
  let requests = 0;
  const replies = new Map<number, (answer: z.infer<typeof reply>) => void>();
  mkdirSync(join(root, "home"), { recursive: true });
  mkdirSync(userData, { recursive: true });
  writeFileSync(join(root, "codex"), FAKE_CODEX, { mode: 0o755 });

  async function start(times: Partial<WaitCheckTimes> = {}) {
    await stop();
    const child = spawn(process.execPath, [import.meta.path], {
      env: {
        ...process.env,
        HOME: join(root, "home"),
        CODEX_HOME: join(root, "home", ".codex"),
        OPENBOT_CODEX_PATH: join(root, "codex"),
        CHECKINS_E2E_HOST_ROOT: root,
        CHECKINS_E2E_TIMES: JSON.stringify({ ...TIMES, ...times }),
        CHECKINS_E2E_LOG: logPath,
        CHECKINS_E2E_HOLD: holdFile,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let ready = false;
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line === "host-ready") ready = true;
      if (!line.startsWith("REPLY")) return;
      const answer = reply.parse(JSON.parse(line.slice("REPLY".length)));
      replies.get(answer.id)?.(answer);
      replies.delete(answer.id);
    });
    let gone = false;
    const exited = new Promise<void>((done) =>
      child.on("close", () => {
        gone = true;
        done();
      }),
    );
    host = { child, exited, output: () => output };
    await until("the host", () => {
      assert.ok(!gone, `The host ended before it was ready: ${output}`);
      return ready;
    });
  }
  /** SIGTERM is a quit, and SIGKILL is a crash. */
  async function stop(signal: NodeJS.Signals = "SIGTERM") {
    const last = host;
    host = null;
    last?.child.kill(signal);
    await last?.exited;
  }
  function command(value: Command): Promise<Outcome> {
    const id = ++requests;
    return new Promise((done, fail) => {
      replies.set(id, ({ value: result, error }) => (result ? done(result) : fail(new Error(error))));
      assert.ok(host?.child.stdin);
      host.child.stdin.write(`${JSON.stringify({ id, command: value })}\n`);
    });
  }

  const entries = () =>
    (existsSync(logPath) ? readFileSync(logPath, "utf8") : "")
      .split("\n")
      .slice(0, -1)
      .map((line) => logEntry.parse(JSON.parse(line)));
  const turns = (...parts: string[]) =>
    entries().filter(({ kind, text }) => kind === "turn" && parts.every((part) => currentPart(text).includes(part)));
  async function until(label: string, test: () => boolean | Promise<boolean>, ms = 30_000) {
    const deadline = Date.now() + ms;
    while (!(await test())) {
      assert.ok(Date.now() < deadline, `Timed out waiting for ${label}.`);
      await Bun.sleep(25);
    }
  }
  /** Time for a wake that must not come: all check-ins of the schedule and the grace time pass. */
  const quiet = (ms = 4_500) => Bun.sleep(ms);

  function read<T>(use: (database: DatabaseSync) => T, readOnly = true): T {
    const database = new DatabaseSync(join(userData, "openbot.db"), { readOnly });
    try {
      return use(database);
    } finally {
      database.close();
    }
  }
  const waitRow = (note: string) =>
    read((database) => database.prepare("SELECT * FROM agent_waits WHERE note = ?").get(note));

  /** A detached process of this computer, as an agent starts one. */
  function job(script: string): number {
    const child = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
    jobs.add(child);
    child.on("exit", () => jobs.delete(child));
    assert.ok(child.pid);
    return child.pid;
  }
  const growing = (log: string) => job(`while :; do echo work >> '${log}'; sleep 0.1; done`);
  const end = (pid: number) => {
    const child = [...jobs].find((entry) => entry.pid === pid);
    assert.ok(child, "The job is a child of this check.");
    const gone = new Promise((done) => child.on("exit", done));
    process.kill(-pid, "SIGKILL");
    return gone;
  };

  const agent = async (name: string): Promise<AgentIds> => agentIds.parse((await command({ op: "agent", name })).ids);
  const activeWork = async () => (await command({ op: "active-work" })).activeWork ?? [];
  /** The agent opens a wait in its own turn. */
  async function wait(ids: AgentIds, note: string, followed?: { pid: number; logPath?: string }) {
    const call = {
      tool: "await_event",
      arguments: { note, routineId: ids.routineId, ...(followed ? { job: followed } : {}) },
    };
    await command({ op: "tell", agentId: ids.agentId, text: `Start ${note}. <<CALL${JSON.stringify(call)}CALL>>` });
    await until(`the wait ${note}`, () => waitRow(note) !== undefined);
  }
  /** One wake comes for this wait, with this finding, and no second one. */
  async function oneWake(note: string, finding: string) {
    await until(`the wake of ${note}`, () => turns(CHECK_NOTE, note).length > 0, 15_000);
    await quiet();
    const wakes = turns(CHECK_NOTE, note);
    assert.equal(wakes.length, 1, "One wake.");
    assert.ok(wakes[0]?.text.includes(finding), `The note says: ${finding}`);
    return { note: wakes[0]?.text };
  }

  async function check(name: string, run: () => Promise<unknown>) {
    if (!name.includes(only)) return;
    try {
      report.checks.push({ name, passed: true, detail: await run() });
      process.stdout.write(`ok - ${name}\n`);
    } catch (error) {
      report.checks.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
      process.stdout.write(`FAILED - ${name}: ${String(error)}\n${host?.output().slice(-2_000) ?? ""}\n`);
      if (!host) await start();
    }
  }

  try {
    await start();

    await check("a healthy job stays asleep and holds an automatic update until it ends", async () => {
      const ids = await agent("Healthy");
      const logFile = join(root, "healthy.log");
      const pid = growing(logFile);
      await wait(ids, "TAG-HEALTHY", { pid, logPath: logFile });
      await quiet();
      const row = waitRow("TAG-HEALTHY");
      assert.equal(row?.job_pid, pid);
      assert.ok(row?.checked_at, "The host checked the job.");
      assert.equal(turns(CHECK_NOTE, "TAG-HEALTHY").length, 0, "No turn while the job is healthy.");
      assert.deepEqual(await activeWork(), ["background-work"]);
      await end(pid);
      await until("the update to be free", async () => (await activeWork()).length === 0);
    });

    await check("a killed job wakes the agent one time", async () => {
      const ids = await agent("Killed");
      const pid = job("sleep 600");
      await wait(ids, "TAG-KILLED", { pid });
      await end(pid);
      return oneWake("TAG-KILLED", `pid ${pid}) is not running any more`);
    });

    await check("a job that stops with a restart wakes the agent one time after the start", async () => {
      const ids = await agent("Restarted");
      const pid = job("sleep 600");
      await wait(ids, "TAG-RESTART", { pid });
      await stop();
      await end(pid);
      assert.equal(turns(CHECK_NOTE, "TAG-RESTART").length, 0);
      await start();
      const detail = await oneWake("TAG-RESTART", `pid ${pid}) is not running any more`);
      await stop();
      await start();
      await quiet();
      assert.equal(turns(CHECK_NOTE, "TAG-RESTART").length, 1, "The next start repeats nothing.");
      return detail;
    });

    await check("another process with the pid of the job does not count as the job", async () => {
      const ids = await agent("Reused");
      const pid = job("sleep 600");
      await wait(ids, "TAG-REUSED", { pid });
      await stop();
      read((database) => {
        const row = database.prepare("SELECT job_started_at FROM agent_waits WHERE note = 'TAG-REUSED'").get();
        assert.ok(row?.job_started_at);
        database.prepare("UPDATE agent_waits SET job_started_at = 'earlier' WHERE note = 'TAG-REUSED'").run();
      }, false);
      await start();
      const detail = await oneWake("TAG-REUSED", "is not running any more");
      await end(pid);
      return detail;
    });

    await check("a job whose log stops growing wakes the agent one time and frees the update", async () => {
      const ids = await agent("Silent");
      const logFile = join(root, "silent.log");
      writeFileSync(logFile, "started\n");
      const pid = job("sleep 600");
      await wait(ids, "TAG-SILENT", { pid, logPath: logFile });
      const detail = await oneWake("TAG-SILENT", "its log did not grow");
      assert.deepEqual(await activeWork(), []);
      await end(pid);
      return detail;
    });

    await check("a job that ends with wake.sh wakes the agent one time only", async () => {
      const ids = await agent("Normal");
      const go = join(root, "normal-go");
      const pid = job(
        `while [ ! -e '${go}' ]; do sleep 0.05; done; sh '${automation}/wake.sh' ${ids.agentId} ${ids.routineId} normal-1 'exit 0 TAG-PAYLOAD'`,
      );
      await wait(ids, "TAG-NORMAL", { pid });
      writeFileSync(go, "");
      await until("the wake of the job", () => turns("exit 0 TAG-PAYLOAD").length > 0);
      await until("the end of the job", () => ![...jobs].some((child) => child.pid === pid));
      await quiet();
      assert.equal(turns("exit 0 TAG-PAYLOAD").length, 1, "The wake of the job.");
      assert.equal(turns(CHECK_NOTE, "TAG-NORMAL").length, 0, "No second wake.");
    });

    await check("a turn that a crash cut continues one time", async () => {
      const ids = await agent("Crashed");
      writeFileSync(holdFile, "");
      await command({ op: "tell", agentId: ids.agentId, text: "TAG-CRASH HOLD" });
      await until("the turn", () => turns("TAG-CRASH").length === 1);
      // The host writes its list after the turn started.
      await Bun.sleep(500);
      await stop("SIGKILL");
      rmSync(holdFile);
      const before = turns(CRASH_NOTE).length;
      await start();
      await until("the continuation", () => turns(CRASH_NOTE).length > before, 15_000);
      await until("its end", async () => (await activeWork()).length === 0);
      await stop();
      await start();
      await Bun.sleep(1_500);
      assert.equal(turns(CRASH_NOTE).length, before + 1, "One continuation, also after the next start.");
      return { note: turns(CRASH_NOTE).at(-1)?.text };
    });

    await check("a turn that crashes the app again and again continues three times at most", async () => {
      const ids = await agent("Looping");
      writeFileSync(holdFile, "");
      const before = turns(CRASH_NOTE).length;
      await command({ op: "tell", agentId: ids.agentId, text: "TAG-LOOP HOLD" });
      await until("the turn", () => turns("TAG-LOOP").length === 1);
      for (let crash = 1; crash <= 3; crash += 1) {
        await Bun.sleep(500);
        await stop("SIGKILL");
        await start();
        await until(`continuation ${crash}`, () => turns(CRASH_NOTE).length === before + crash, 15_000);
      }
      await Bun.sleep(500);
      await stop("SIGKILL");
      await start();
      await Bun.sleep(2_000);
      rmSync(holdFile);
      assert.equal(turns(CRASH_NOTE).length, before + 3, "The fourth start continues nothing.");
    });

    await check("a turn that the user stopped with a quit does not continue", async () => {
      const ids = await agent("Quit");
      writeFileSync(holdFile, "");
      await command({ op: "tell", agentId: ids.agentId, text: "TAG-QUIT HOLD" });
      await until("the turn", () => turns("TAG-QUIT").length === 1);
      await Bun.sleep(500);
      const before = entries().length;
      await stop();
      rmSync(holdFile);
      await start();
      await Bun.sleep(1_500);
      assert.equal(entries().length, before, "No turn after the start.");
    });

    // From here the host cannot check the events, and each check-in is a turn of the agent.
    await stop();
    const eventTimes = { stepsMs: [1_000, 3_000], uncheckedFromMs: 2_000, everyMs: 3_000 };

    await check("a wait from before the migration keeps its data and gets checks", async () => {
      await start();
      const ids = await agent("Old");
      await wait(ids, "TAG-OLD");
      await stop();
      const old = read((database) => {
        const added = database
          .prepare("SELECT name FROM pragma_table_info('agent_waits') WHERE name LIKE 'job%' OR name LIKE '%check%'")
          .all();
        for (const { name } of added) database.exec(`ALTER TABLE agent_waits DROP COLUMN ${name}`);
        database.exec("DELETE FROM schema_migrations WHERE version >= 72");
        return database.prepare("SELECT * FROM agent_waits ORDER BY wait_id").all();
      }, false);
      assert.ok(old.length > 1);
      await start({ ...eventTimes, everyMs: NEVER });
      const migrated = read((database) => database.prepare("SELECT * FROM agent_waits ORDER BY wait_id").all());
      assert.deepEqual(
        migrated.map(({ wait_id, note, request_text, routine_id, created_at }) => ({
          wait_id,
          note,
          request_text,
          routine_id,
          created_at,
        })),
        old.map(({ wait_id, note, request_text, routine_id, created_at }) => ({
          wait_id,
          note,
          request_text,
          routine_id,
          created_at,
        })),
        "Each wait is still there.",
      );
      await until("the check of the old wait", () => turns(CHECK_NOTE, "TAG-OLD").length > 0, 15_000);
      const [wake] = turns(CHECK_NOTE, "TAG-OLD");
      assert.ok(wake?.text.includes("Pokebots cannot check this event itself"));
      await stop();
      return { waits: old.length, note: wake?.text };
    });

    await check("an event that the host cannot check wakes the agent on the schedule", async () => {
      await start(eventTimes);
      const ids = await agent("Event");
      await wait(ids, "TAG-EVENT");
      const opened = Date.parse(String(waitRow("TAG-EVENT")?.created_at));
      const at: number[] = [];
      for (const count of [1, 2, 3]) {
        await until(`check-in ${count}`, () => turns(CHECK_NOTE, "TAG-EVENT").length === count, 15_000);
        at.push(Date.now() - opened);
      }
      // 1 s is before the first check of an unchecked event. Then 3 s, and each 3 s.
      for (const [index, time] of [3_000, 6_000, 9_000].entries())
        assert.ok(
          (at[index] ?? 0) >= time - 100 && (at[index] ?? 0) < time + 2_500,
          `Check-in ${index + 1}: ${at[index]} ms`,
        );
      return { at };
    });
  } finally {
    await stop();
    for (const child of jobs) if (child.pid) process.kill(-child.pid, "SIGKILL");
    await rm(root, { recursive: true, force: true });
    report.passed = report.checks.length > 0 && report.checks.every((entry) => entry.passed);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "checkins-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  }
  if (!report.passed) process.exitCode = 1;
}
