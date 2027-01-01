// Checks that a local script wakes an agent once for each event, and can tell a queued wake from a
// started one. A child process runs the real agent service, SQLite stores and Local scripts server on a
// temporary profile, with a fake Codex app-server that logs each turn. This process kills and restarts
// it, loses answers in a proxy, and sends events over HTTP and with the real `wake.sh` (and `wake.ps1`
// when `pwsh` is installed). Covers: one key makes one run and one turn, also at the same time, after a
// lost answer, a restart, a crash before the delivery and a failed delivery; a repeat does not use the
// hourly limit; a request with no key works as before; recovery wakes only the wait that the event named.
// Run: `bun scripts/routine-wake-e2e.ts`. Writes .openbot-build/automation-cli-e2e/routine-wake.json.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS, DEFAULT_AGENT_DEFAULTS, latestTurnAnswer } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";

const OUT = resolve(import.meta.dirname, "../.openbot-build/automation-cli-e2e");
const WAKE_COMMANDS = resolve(import.meta.dirname, "../resources/cli");
const RUNS_PER_HOUR = 30;

const idsSchema = z.object({ agentId: z.string(), routineId: z.string(), waits: z.tuple([z.string(), z.string()]) });
const accepted = z.object({ runId: z.string(), deliveryId: z.string().nullable(), status: z.string().optional() });
const turnEntry = z.object({ text: z.string() });

const FAKE_CODEX = `#!/usr/bin/env node
const { appendFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
let counter = 0;
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const respond = (result) => write({ id: message.id, result });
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
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + ++counter;
      const input = (params.input || []).map((item) => item.text || "").join("\\n");
      // Only the task of this run: the prompt can quote earlier messages before it.
      const text = input.slice(Math.max(0, input.lastIndexOf("--- routine task ---")));
      if (text.includes("REFUSE-START")) return write({ id: message.id, error: { code: -32000, message: "The fake provider refused the turn." } });
      appendFileSync(process.env.WAKE_E2E_TURNS, JSON.stringify({ text: input }) + "\\n");
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      const end = () => {
        if (text.includes("HOLD-TURN") && !existsSync(process.env.WAKE_E2E_RELEASE)) return setTimeout(end, 50);
        write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "m-" + turnId, text: "Done.", phase: "final_answer" } } });
        write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
      };
      return setImmediate(end);
    }
    default:
      if (message.id !== undefined) respond({});
  }
});
`;

const hostRoot = process.env.WAKE_E2E_HOST_ROOT;
if (hostRoot) await runHost(hostRoot, process.env.WAKE_E2E_FAULT);
else await drive();

/** The part of the app under test. It runs until SIGTERM, or until its fault kills it. */
async function runHost(root: string, fault: string | undefined): Promise<void> {
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { AgentWaitStore } = await import("../src/backend/agent-waits/agent-wait-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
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
  if (fault) {
    const enqueue = mailbox.enqueue;
    let failed = false;
    mailbox.enqueue = (input) => {
      if (input.sender.kind !== "routine" || failed) return enqueue(input);
      if (fault === "crash") process.kill(process.pid, "SIGKILL");
      failed = true;
      if (fault === "crash-sent")
        return enqueue(input).pipe(Effect.tap(() => Effect.sync(() => process.kill(process.pid, "SIGKILL"))));
      return enqueue({ ...input, recipientAgentIds: [] });
    };
  }
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    memoryReviewInterval: () => 0,
  });
  // The same wiring as `application-services.ts`.
  const automation = new AutomationServer({
    root: store.automationRoot,
    wakeCommands: WAKE_COMMANDS,
    listAgents: () => agents.listAgents(),
    agentDefaults: () => ({ ...DEFAULT_AGENT_DEFAULTS, automationRunsPerHour: RUNS_PER_HOUR }),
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
  agents.on("event", (event) => {
    if (event.type === "agents-changed") Effect.runFork(automation.requestSync());
  });
  process.on("SIGTERM", async () => {
    await Effect.runPromise(automation.stop());
    await runCauseEffect(agents.stop()).catch(() => undefined);
    database.close();
    process.exit(0);
  });
  await runCauseEffect(agents.initialize());
  const idsFile = join(root, "ids.json");
  if (!existsSync(idsFile)) {
    const agent = await runCauseEffect(
      agents.createAgentProfile({
        name: "Waker",
        description: "Follows builds",
        avatarSeed: "waker",
        avatarHue: null,
        provider: "codex",
      }),
    );
    await runCauseEffect(agents.updateAgent({ agentId: agent.id, allowAutomation: true }));
    const routine = agents.createRoutine({
      agentId: agent.id,
      name: "Build ended",
      instruction: "Read the build result.",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
    writeFileSync(idsFile, JSON.stringify({ agentId: agent.id, routineId: routine.id, waits: ["", ""] }));
  }
  const ids = idsSchema.parse(JSON.parse(readFileSync(idsFile, "utf8")));
  if (!ids.waits[0]) {
    const waits = new AgentWaitStore({ database });
    const open = (note: string) =>
      waits.open({
        agentId: ids.agentId,
        requestMessageId: `request-${note}`,
        requestText: `Tell me about the ${note} build.`,
        note,
        routineId: null,
      }).id;
    writeFileSync(idsFile, JSON.stringify({ ...ids, waits: [open("first"), open("second")] }));
  }
  await Effect.runPromise(automation.sync());
  process.stdout.write("host-ready\n");
}

interface Ended {
  code: number | null;
  output: string;
}

async function drive(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-routine-wake-"));
  const userData = join(root, "user-data");
  const automation = join(userData, "automation");
  const turnsLog = join(root, "turns.jsonl");
  const release = join(root, "release");
  const checks: { name: string; passed: boolean; detail: unknown }[] = [];
  const outputs: string[] = [];
  const tokens: string[] = [];
  let host: { stop: (signal: NodeJS.Signals) => void; exited: Promise<Ended> } | null = null;
  mkdirSync(join(root, "home"), { recursive: true });
  writeFileSync(join(root, "codex"), FAKE_CODEX, { mode: 0o755 });

  /** Runs one command to its end, or until it prints `until`. */
  function run(command: string[], env: NodeJS.ProcessEnv, until?: string) {
    const [program = "", ...args] = command;
    const child = spawn(program, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let seen = () => {};
    const ready = new Promise<void>((done) => {
      seen = done;
    });
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        if (until && output.includes(until)) seen();
      });
    const exited = new Promise<Ended>((done, fail) => {
      child.on("error", fail);
      child.on("close", (code) => done({ code, output }));
    });
    return { ready, exited, stop: (signal: NodeJS.Signals) => child.kill(signal) };
  }

  async function start(fault = "") {
    const child = run(
      [process.execPath, import.meta.path],
      {
        HOME: join(root, "home"),
        CODEX_HOME: join(root, "home", ".codex"),
        OPENBOT_CODEX_PATH: join(root, "codex"),
        WAKE_E2E_HOST_ROOT: root,
        WAKE_E2E_FAULT: fault,
        WAKE_E2E_TURNS: turnsLog,
        WAKE_E2E_RELEASE: release,
      },
      "host-ready",
    );
    host = child;
    await Promise.race([
      child.ready,
      child.exited.then(({ output }) => Promise.reject(new Error(`The host ended before it was ready: ${output}`))),
    ]);
    tokens.push(readFileSync(join(automation, "token"), "utf8").trim());
  }
  async function stop(signal: NodeJS.Signals = "SIGTERM") {
    host?.stop(signal);
    await hostExit();
    host = null;
  }
  /** The end of the host, also when its fault kills it. */
  const hostExit = () => host?.exited;

  const ids = () => idsSchema.parse(JSON.parse(readFileSync(join(root, "ids.json"), "utf8")));
  async function post(body: { payload: string; waitId?: string; idempotencyKey?: string }) {
    const { agentId, routineId } = ids();
    const response = await fetch(
      `${readFileSync(join(automation, "url"), "utf8")}/v1/agents/${agentId}/routines/${routineId}/run`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${readFileSync(join(automation, "token"), "utf8")}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    const value = await response.json();
    return { status: response.status, value };
  }
  async function wake(body: { payload: string; waitId?: string; idempotencyKey?: string }) {
    const answer = await post(body);
    assert.equal(answer.status, 202, JSON.stringify(answer.value));
    return accepted.parse(answer.value);
  }
  /** The number of turns, and their prompts, whose own event has this tag. */
  function turns(tag: string): string[] {
    if (!existsSync(turnsLog)) return [];
    return readFileSync(turnsLog, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => turnEntry.parse(JSON.parse(line)).text)
      .filter((text) => text.slice(Math.max(0, text.lastIndexOf("--- routine task ---"))).includes(tag));
  }
  function runs(tag: string): number {
    const database = new DatabaseSync(join(userData, "openbot.db"), { readOnly: true });
    try {
      return database.prepare("SELECT run_id FROM projection_routine_runs WHERE instruction LIKE ?").all(`%${tag}%`)
        .length;
    } finally {
      database.close();
    }
  }
  async function waitFor(name: string, test: () => boolean, ms = 30_000) {
    const deadline = Date.now() + ms;
    while (!test()) {
      assert.ok(Date.now() < deadline, `Timed out waiting for ${name}.`);
      await Bun.sleep(50);
    }
  }
  /** One turn ran, and no second one starts in the time that a duplicate needs. */
  async function oneTurn(tag: string): Promise<boolean> {
    await waitFor(`the turn of ${tag}`, () => turns(tag).length > 0);
    await Bun.sleep(700);
    return turns(tag).length === 1 && runs(tag) === 1;
  }
  function check(name: string, passed: boolean, detail: unknown) {
    checks.push({ name, passed, detail });
    process.stdout.write(`${passed ? "ok" : "FAILED"} ${name}\n`);
  }

  const shells = [
    { name: "wake.sh", command: (dir: string) => ["sh", join(dir, "wake.sh")] },
    ...(Bun.which("pwsh")
      ? [{ name: "wake.ps1", command: (dir: string) => ["pwsh", "-NoProfile", "-File", join(dir, "wake.ps1")] }]
      : []),
  ];
  type Shell = (typeof shells)[number];
  async function helper(shell: Shell, args: string[], env: NodeJS.ProcessEnv = {}, dir = automation) {
    const ended = await run([...shell.command(dir), ...args], env).exited;
    outputs.push(ended.output);
    return ended;
  }
  const event = (key: string, payload: string, ...wait: string[]) => {
    const { agentId, routineId } = ids();
    return [agentId, routineId, key, payload, ...wait];
  };

  try {
    await start();

    const same = { idempotencyKey: "build-1", payload: "exit 0 TAG-SAME" };
    const together = await Promise.all(Array.from({ length: 5 }, () => wake(same)));
    const again = await wake(same);
    check(
      "The same key, five times at once and once later, makes one run, one delivery and one turn",
      new Set([...together, again].map((item) => `${item.runId} ${item.deliveryId}`)).size === 1 &&
        again.deliveryId !== null &&
        (await oneTurn("TAG-SAME")),
      { together, again, runs: runs("TAG-SAME"), turns: turns("TAG-SAME").length },
    );

    const otherPayload = await post({ ...same, payload: "exit 1 TAG-OTHER" });
    const otherWait = await post({ ...same, waitId: ids().waits[0] });
    check(
      "A used key with another payload or wait gets 409 key-reused and starts nothing",
      [otherPayload, otherWait].every(
        (answer) => answer.status === 409 && JSON.stringify(answer.value).includes('"code":"key-reused"'),
      ) && runs("TAG-OTHER") === 0,
      { otherPayload, otherWait },
    );
    const badKeys = await Promise.all(["", "x".repeat(129)].map((idempotencyKey) => post({ ...same, idempotencyKey })));
    check(
      "An empty or too long key gets 400",
      badKeys.every((answer) => answer.status === 400),
      badKeys,
    );

    const plain = [await wake({ payload: "TAG-PLAIN" }), await wake({ payload: "TAG-PLAIN" })];
    await waitFor("both turns with no key", () => turns("TAG-PLAIN").length === 2);
    check(
      "A request with no key makes a new run each time, with the released answer fields",
      new Set(plain.map((item) => item.runId)).size === 2 &&
        plain.every((item) => Object.keys(item).sort().join() === "deliveryId,runId"),
      plain,
    );

    const repeats = [];
    for (let index = 0; index < RUNS_PER_HOUR + 5; index++) repeats.push((await post(same)).status);
    const fresh = await post({ idempotencyKey: "build-2", payload: "TAG-LIMIT" });
    check(
      "More repeats than the hourly limit do not use it",
      repeats.every((status) => status === 202) && fresh.status === 202,
      { repeats: repeats.length, fresh: fresh.status },
    );

    for (const shell of shells) {
      const tag = `TAG-LOST-${shell.name}`;
      const proxy = await losingProxy(root, automation);
      const ended = await helper(
        shell,
        event(`lost ${shell.name}`, `exit 0 "${tag}"\nlog C:\\x`),
        { WAKE_REQUEST_SECONDS: "2" },
        proxy.dir,
      );
      await proxy.stop();
      check(
        `${shell.name}: a lost answer and a timeout are sent again with the same key, and one turn starts`,
        ended.code === 0 &&
          /queued: run \S+ delivery \S+\s+(started: turn|ended: completed, turn) \S+/.test(ended.output) &&
          proxy.posts() === 3 &&
          (await oneTurn(tag)) &&
          turns(tag)[0]?.includes(`exit 0 "${tag}"\nlog C:\\x`) === true,
        { ...ended, posts: proxy.posts(), turns: turns(tag).length },
      );
      const refused = await helper(shell, event("build-1", "another payload"));
      check(
        `${shell.name}: a reused key is refused (6)`,
        refused.code === 6 && refused.output.includes("409"),
        refused,
      );
      const placeholder = await helper(shell, [ids().agentId, "<routineId>", "key", "payload"]);
      check(`${shell.name}: an ID that is not filled in is a wrong command (2)`, placeholder.code === 2, placeholder);
      const failed = await helper(shell, event(`refused ${shell.name}`, "REFUSE-START"), { WAKE_START_SECONDS: "30" });
      check(
        `${shell.name}: a turn that the provider refuses is a failure (1), not a start`,
        failed.code === 1 && failed.output.includes("queued:") && !failed.output.includes("started:"),
        failed,
      );
    }

    await stop();
    const [sh] = shells;
    assert.ok(sh);
    const off = await helper(sh, event("off", "TAG-OFF"), { WAKE_SEND_SECONDS: "2" });
    check("wake.sh: a host that stays off is not accepted (5)", off.code === 5, off);
    const early = helper(sh, event("early", "TAG-EARLY"));
    await start();
    const afterRestart = await wake(same);
    check(
      "After a restart, the same key gives the same run and delivery, and no new turn",
      afterRestart.runId === again.runId && afterRestart.deliveryId === again.deliveryId && (await oneTurn("TAG-SAME")),
      { again, afterRestart, turns: turns("TAG-SAME").length },
    );
    const earlyEnded = await early;
    check("wake.sh: an event that ends during a restart arrives after it", earlyEnded.code === 0, earlyEnded);
    await stop();

    // The host dies after it stored the run and before it made the delivery.
    const [firstWait, secondWait] = ids().waits;
    await start("crash");
    const crashed = helper(sh, event("crash-1", "TAG-CRASH", firstWait));
    await hostExit();
    await start();
    const crashEnded = await crashed;
    check(
      "wake.sh: a repeat after a crash before the delivery finishes the first run, with its wait only",
      crashEnded.code === 0 &&
        (await oneTurn("TAG-CRASH")) &&
        turns("TAG-CRASH")[0]?.includes(`Wait ID: ${firstWait}`) === true &&
        turns("TAG-CRASH")[0]?.includes(`Wait ID: ${secondWait}`) === false,
      { ...crashEnded, runs: runs("TAG-CRASH"), turns: turns("TAG-CRASH") },
    );
    await stop();

    await start("crash");
    await post({ payload: "TAG-RECOVER", waitId: secondWait }).catch(() => null);
    await hostExit();
    await addRunOfOlderVersion(root, ids());
    await start();
    check(
      "Recovery with no repeat wakes only the wait that the event named",
      (await oneTurn("TAG-RECOVER")) &&
        turns("TAG-RECOVER")[0]?.includes(`Wait ID: ${secondWait}`) === true &&
        turns("TAG-RECOVER")[0]?.includes(`Wait ID: ${firstWait}`) === false,
      turns("TAG-RECOVER"),
    );
    check(
      "Recovery of a script run that an older version made wakes no wait",
      (await oneTurn("TAG-OLDER")) && turns("TAG-OLDER")[0]?.includes("Wait ID:") === false,
      turns("TAG-OLDER"),
    );
    await stop();

    // The host dies after it stored the delivery and before the run and the wait name it.
    const [, thirdWait] = ids().waits;
    await start("crash-sent");
    const sentOnce = { idempotencyKey: "crash-2", payload: "TAG-SENT", waitId: thirdWait };
    await post(sentOnce).catch(() => null);
    await hostExit();
    await start();
    const sentAgain = await wake(sentOnce);
    check(
      "A repeat after a crash behind the delivery gets that delivery, with one turn",
      sentAgain.deliveryId !== null && (await oneTurn("TAG-SENT")),
      { sentAgain, turns: turns("TAG-SENT") },
    );
    await stop();

    await start("fail-once");
    const broken = { idempotencyKey: "broken-1", payload: "TAG-BROKEN" };
    const first = await post(broken);
    const second = await post(broken);
    check(
      "A repeat after a delivery that failed makes the delivery of the first run",
      first.status === 500 && second.status === 202 && (await oneTurn("TAG-BROKEN")),
      { first, second },
    );

    await wake({ payload: "HOLD-TURN" });
    await waitFor("the turn that holds the agent", () => turns("HOLD-TURN").length === 1);
    for (const shell of shells) {
      const waiting = await helper(shell, event("behind", "TAG-BEHIND"), { WAKE_START_SECONDS: "3" });
      check(
        `${shell.name}: a wake that waits behind a turn is queued (4), not started`,
        waiting.code === 4 && waiting.output.includes("queued:") && !waiting.output.includes("started:"),
        waiting,
      );
    }
    writeFileSync(release, "");
    const released = await helper(sh, event("behind", "TAG-BEHIND"));
    check(
      "wake.sh: the same command confirms the start later, with one turn",
      released.code === 0 && (await oneTurn("TAG-BEHIND")),
      released,
    );
    await stop();
    check(
      "The token is never in the output of a wake command",
      outputs.every((output) => tokens.every((token) => !output.includes(token))),
      null,
    );
  } catch (error) {
    check("The check ran to its end", false, error instanceof Error ? (error.stack ?? error.message) : String(error));
  } finally {
    await stop("SIGKILL");
    await rm(root, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
    const passed = checks.every((item) => item.passed);
    writeFileSync(join(OUT, "routine-wake.json"), `${JSON.stringify({ passed, checks }, null, 2)}\n`);
  }
  const failed = checks.filter((item) => !item.passed);
  if (failed.length > 0) process.stdout.write(`${JSON.stringify(failed, null, 2)}\n`);
  assert.equal(failed.length, 0, `${failed.length} checks failed; see ${join(OUT, "routine-wake.json")}`);
}

/**
 * An automation folder whose address forwards to the host. It drops the answer of the first POST and
 * holds the answer of the second one past the request limit of the wake command.
 */
async function losingProxy(root: string, automation: string) {
  const dir = await mkdtemp(join(root, "proxy-"));
  const target = readFileSync(join(automation, "url"), "utf8");
  let posts = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 30,
    async fetch(request) {
      const lost = request.method === "POST" ? ++posts : 3;
      const url = new URL(request.url);
      const answer = await fetch(target + url.pathname, {
        method: request.method,
        headers: {
          authorization: request.headers.get("authorization") ?? "",
          "content-type": request.headers.get("content-type") ?? "",
        },
        ...(request.method === "POST" ? { body: await request.text() } : {}),
      });
      if (lost === 1) return new Response("lost", { status: 502 });
      if (lost === 2) await Bun.sleep(4_000);
      return new Response(await answer.text(), { status: answer.status });
    },
  });
  for (const name of ["token", "headers", "wake.sh", "wake.ps1"])
    await copyFile(join(automation, name), join(dir, name));
  writeFileSync(join(dir, "url"), `http://127.0.0.1:${server.port}`);
  return { dir, posts: () => posts, stop: () => server.stop(true) };
}

/** A script run that has no delivery and no stored request, as a crash of an older version left it. */
async function addRunOfOlderVersion(root: string, ids: z.infer<typeof idsSchema>) {
  const { AgentRoutineStore } = await import("../src/backend/agent-routine-store");
  const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const database = new PokebotsDatabase(join(root, "user-data"));
  await runCauseEffect(database.initialize());
  new AgentRoutineStore(database).createRun(
    { id: ids.routineId, agentId: ids.agentId, name: "Build ended", instruction: "Read the build. TAG-OLDER" },
    null,
    "script",
    new Date().toISOString(),
  );
  database.close();
}
