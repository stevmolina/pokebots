// Checks that a worker reports to the chat that started it, also when it finishes in a later turn that
// nobody in that chat asked for. The incident: a worker ended its first turn with "Waiting for capacity",
// a local script event woke it, it finished the work, and the chat that waited got no turn for 13 hours.
//
// A child process runs the real agent service and SQLite stores on a temporary profile, with a fake Codex
// app-server that runs the steps in a message and logs each turn. This process gives it messages and script
// events, and kills it between the end of a worker's turn and its report.
//
// Run: `bun scripts/worker-report-e2e.ts`. Writes .openbot-build/worker-report-e2e/report.json.
//      `--only=a,b` runs these cases, `--out=before.json` names the report.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";

const OUT = resolve(import.meta.dirname, "../.openbot-build/worker-report-e2e");
const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

interface ToolArguments {
  title?: string;
  brief?: string;
  agentId?: string;
  note?: string;
  recipientAgentIds?: string[];
  text?: string;
  newThread?: boolean;
  threadTitle?: string;
  expectsReply?: boolean;
  taskId?: string;
}
/** What the fake provider does in one turn: tool calls, a gate that holds the turn, then the answer. */
interface Job {
  tag: string;
  steps?: ({ tool: string; args: ToolArguments } | { gate: string })[];
  answer: string;
}
/** The answer is encoded, so only a turn that got it as a result has it as plain text. */
const work = (job: Job) => `Work on ${job.tag}\n<<DO:${Buffer.from(JSON.stringify(job)).toString("base64")}>>`;

const idsSchema = z.object({ owner: z.string(), worker: z.string(), alone: z.string() });
const commandSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("tell"), agentId: z.string(), text: z.string(), taskId: z.string().optional() }),
  z.object({ op: z.literal("wake"), agentId: z.string(), waitId: z.string(), payload: z.string() }),
  z.object({ op: z.literal("stop-thread"), agentId: z.string(), taskId: z.string() }),
  z.object({ op: z.literal("stop-chat"), agentId: z.string() }),
  z.object({ op: z.literal("kill-after-routine-turn") }),
]);
type Command = z.infer<typeof commandSchema>;
const turnEntry = z.object({ kind: z.enum(["started", "ended"]), tag: z.string(), text: z.string() });

const FAKE_CODEX = `#!/usr/bin/env node
const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { join } = require("node:path");
if (process.argv.includes("--version")) { process.stdout.write("codex-cli 0.160.1\\n"); process.exit(0); }
const root = process.env.WORKER_REPORT_ROOT;
const log = (entry) => appendFileSync(join(root, "turns.jsonl"), JSON.stringify(entry) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const replies = new Map();
const live = new Set();
let counter = 0;
const finish = (threadId, turnId, tag, text, status = "completed") => {
  if (!live.delete(turnId)) return;
  if (text) write({ method: "item/completed", params: { threadId, turnId,
    item: { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" } } });
  log({ kind: "ended", tag, text: status });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });
};
async function run(threadId, turnId, job) {
  for (const step of job.steps || []) {
    if (step.gate) while (live.has(turnId) && !existsSync(join(root, "gate-" + step.gate))) await new Promise((done) => setTimeout(done, 20));
    if (!live.has(turnId)) return;
    if (!step.tool) continue;
    const id = "tool-" + process.pid + "-" + (++counter);
    const result = await new Promise((done) => {
      replies.set(id, done);
      write({ id, method: "item/tool/call", params: { threadId, turnId, callId: id, namespace: "openbot",
        tool: "tool_call", arguments: { name: "openbot." + step.tool, arguments: step.args } } });
    });
    if (!result || !result.success) return finish(threadId, turnId, job.tag, "TOOL FAILED " + JSON.stringify(result));
  }
  finish(threadId, turnId, job.tag, job.answer);
}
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
    case "thread/start": return respond({ thread: { id: "thread-" + process.pid + "-" + (++counter), turns: [] } });
    case "thread/resume": case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "hooks/list": case "thread/turns/list": case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "turn/start": {
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + (++counter);
      const input = (params.input || []).map((item) => item.text || "").join("\\n");
      const text = input.split("--- current message ---").at(-1);
      // The request for a title quotes a message, and the prompt of an event quotes the first request.
      const jobs = text.trim().startsWith("Write a concise 3 to 6 word title") ? [] : [...text.matchAll(/<<DO:([A-Za-z0-9+/=]+)>>/g)];
      let job;
      for (const [, encoded] of jobs) {
        const candidate = JSON.parse(Buffer.from(encoded, "base64").toString());
        if (job) continue;
        // One message runs once.
        try { writeFileSync(join(root, "seen-" + candidate.tag), "", { flag: "wx" }); job = candidate; } catch {}
      }
      live.add(turnId);
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      log({ kind: "started", tag: job ? job.tag : "", text });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      return void (job ? run(threadId, turnId, job) : setTimeout(() => finish(threadId, turnId, "", "Ready."), 5));
    }
    case "turn/interrupt":
      respond({});
      return finish(params.threadId, params.turnId, "", null, "interrupted");
    default: {
      const reply = replies.get(message.id);
      if (reply) { replies.delete(message.id); reply(message.result); }
      else if (message.method && message.id !== undefined) respond({});
    }
  }
});
`;

if (process.env.WORKER_REPORT_HOST) await runHost(process.env.WORKER_REPORT_ROOT ?? "");
else await drive();

/** The part of the app under test, with one command server. It runs until SIGTERM or its own kill. */
async function runHost(root: string): Promise<void> {
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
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
  let armed = false;
  const markTerminal = mailbox.markTerminal;
  mailbox.markTerminal = (deliveryId, status, error) =>
    markTerminal(deliveryId, status, error).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          // The turn of the event has ended in the mailbox, and its report is not written yet.
          if (armed && mailbox.getDelivery(deliveryId)?.delivery.sender.kind === "routine")
            process.kill(process.pid, "SIGKILL");
        }),
      ),
    );
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    memoryReviewInterval: () => 0,
    hostTurnLimits: { turnLimit: () => "unlimited", agentTaskLimit: () => 64 },
  });
  process.on("SIGTERM", async () => {
    await runCauseEffect(agents.stop()).catch(() => undefined);
    database.close();
    process.exit(0);
  });
  await runCauseEffect(agents.initialize());
  if (!existsSync(join(root, "ids.json"))) {
    const create = async (name: string) => {
      const { id } = await runCauseEffect(
        agents.createAgentProfile({
          name,
          description: name,
          avatarSeed: name.toLowerCase(),
          avatarHue: null,
          provider: "codex",
        }),
      );
      await runCauseEffect(agents.updateAgent({ agentId: id, allowAutomation: true }));
      agents.createRoutine({
        agentId: id,
        name: "Capacity",
        instruction: "Read the event.",
        active: false,
        timezone: "UTC",
        schedule: { kind: "daily", time: "09:00" },
      });
      return id;
    };
    const ids = { owner: await create("Owner"), worker: await create("Worker"), alone: await create("Alone") };
    writeFileSync(join(root, "ids.json"), JSON.stringify(ids));
  }
  async function perform(command: Command): Promise<void> {
    switch (command.op) {
      case "tell": {
        const { agentId, text, taskId } = command;
        await runCauseEffect(agents.sendMessage({ agentId, text, ...(taskId ? { taskId } : {}) }));
        return;
      }
      case "wake": {
        const { agentId, waitId, payload } = command;
        const routineId = agents.listRoutines(agentId)[0]?.id ?? "";
        await runCauseEffect(agents.runRoutineFromAutomation({ agentId, routineId, waitId, payload }));
        return;
      }
      case "stop-thread":
        await runCauseEffect(agents.stopTask({ agentId: command.agentId, taskId: command.taskId }));
        return;
      case "stop-chat": {
        const { activeTurnId } = await runCauseEffect(agents.readConversation(command.agentId));
        assert.ok(activeTurnId, "The chat runs no turn.");
        await runCauseEffect(agents.interrupt(command.agentId, activeTurnId));
        return;
      }
      case "kill-after-routine-turn":
        armed = true;
    }
  }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      try {
        await perform(commandSchema.parse(await request.json()));
        return new Response("ok");
      } catch (error) {
        return new Response(error instanceof Error ? (error.stack ?? error.message) : String(error), { status: 500 });
      }
    },
  });
  process.stdout.write(`host-ready ${server.port}\n`);
}

async function drive(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pokebots-worker-report-"));
  const startedAt = Date.now();
  const only = option("only")?.split(",");
  const checks: { name: string; passed: boolean; detail: unknown }[] = [];
  let host: { kill: (signal: NodeJS.Signals) => void; exited: Promise<void>; port: number } | null = null;
  let hostOutput = "";
  mkdirSync(join(root, "home"));
  writeFileSync(join(root, "codex"), FAKE_CODEX, { mode: 0o755 });

  async function start(): Promise<void> {
    const child = spawn(process.execPath, [import.meta.path], {
      env: {
        ...process.env,
        HOME: join(root, "home"),
        CODEX_HOME: join(root, "home", ".codex"),
        OPENBOT_CODEX_PATH: join(root, "codex"),
        WORKER_REPORT_HOST: "1",
        WORKER_REPORT_ROOT: root,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const exited = new Promise<void>((done) => child.on("close", () => done()));
    const port = await new Promise<number>((done, fail) => {
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk: Buffer) => {
          output += chunk.toString();
          hostOutput = output;
          const ready = /host-ready (\d+)/.exec(output);
          if (ready) done(Number(ready[1]));
        });
      child.on("close", () => fail(new Error(`The host ended before it was ready: ${output}`)));
    });
    host = { kill: (signal) => child.kill(signal), exited, port };
  }
  async function stop(signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
    host?.kill(signal);
    await host?.exited;
    host = null;
  }
  async function command(input: Command): Promise<void> {
    const response = await fetch(`http://127.0.0.1:${host?.port}`, { method: "POST", body: JSON.stringify(input) });
    assert.equal(response.status, 200, await response.text());
  }
  const ids = () => idsSchema.parse(JSON.parse(readFileSync(join(root, "ids.json"), "utf8")));

  const log = () =>
    existsSync(join(root, "turns.jsonl"))
      ? readFileSync(join(root, "turns.jsonl"), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => turnEntry.parse(JSON.parse(line)))
      : [];
  /** The turns that got this text in their message: the text of a job is encoded until it is a result. */
  const told = (text: string) => log().filter((entry) => entry.kind === "started" && entry.text.includes(text)).length;
  const ended = (tag: string) => log().some((entry) => entry.kind === "ended" && entry.tag === tag);
  function stored<T>(schema: z.ZodType<T>, sql: string, value: string): T | undefined {
    const database = new DatabaseSync(join(root, "user-data", "openbot.db"), { readOnly: true });
    try {
      const row = database.prepare(sql).get(value);
      return row ? schema.parse(row) : undefined;
    } finally {
      database.close();
    }
  }
  async function until<T>(name: string, read: () => T | undefined | false, ms = 15_000): Promise<T> {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = read();
      if (value !== undefined && value !== false) return value;
      assert.ok(Date.now() < deadline, `Timed out waiting for ${name}.`);
      await Bun.sleep(30);
    }
  }
  const waitId = (note: string) =>
    until(`the open wait of ${note}`, () =>
      stored(z.object({ wait_id: z.string() }), "SELECT wait_id FROM agent_waits WHERE note = ?", note),
    ).then((row) => row.wait_id);
  const taskId = (tag: string) =>
    until(`the thread of ${tag}`, () =>
      stored(
        z.object({ id: z.string() }),
        "SELECT COALESCE(legacy_task_id, thread_id) AS id FROM projection_agent_threads WHERE title LIKE ? || '%'",
        `Work on ${tag}`,
      ),
    ).then((row) => row.id);
  /** The turns that got the text, after the time that a second or an unwanted turn needs to start. */
  async function settled(text: string, expected: number): Promise<number> {
    const deadline = Date.now() + (expected > 0 ? 5_000 : 0);
    while (told(text) < expected && Date.now() < deadline) await Bun.sleep(50);
    await Bun.sleep(700);
    return told(text);
  }
  function check(name: string, passed: boolean, detail: unknown): void {
    checks.push({ name, passed, detail });
    process.stdout.write(`${passed ? "ok" : "FAILED"} ${name}\n`);
  }

  const delegate = (tag: string, brief: string): Job => ({
    tag: `owner-${tag}`,
    steps: [{ tool: "start_agent_task", args: { agentId: ids().worker, brief } }],
    answer: "Started.",
  });
  /** A worker whose first turn only waits, as in the incident. */
  const waits = (tag: string): Job => ({
    tag: `worker-${tag}`,
    steps: [{ tool: "await_event", args: { note: tag } }],
    answer: `WAITING-${tag} for capacity. Automatic resumption is set.`,
  });
  async function startWaitingWorker(tag: string): Promise<void> {
    await command({ op: "tell", agentId: ids().owner, text: work(delegate(tag, work(waits(tag)))) });
    await until(`the first result of ${tag}`, () => told(`WAITING-${tag}`) === 1);
  }
  const wake = async (tag: string, job: Partial<Job> = {}, agentId = ids().worker) =>
    command({
      op: "wake",
      agentId,
      waitId: await waitId(tag),
      payload: work({ tag: `event-${tag}`, answer: `FINAL-${tag}`, ...job }),
    });
  /** The event's turn ends in the mailbox, and the host dies before it writes the report. */
  async function crashAtReport(tag: string): Promise<void> {
    await command({ op: "kill-after-routine-turn" });
    await wake(tag);
    await host?.exited;
    host = null;
  }

  const cases: Record<string, () => Promise<void>> = {
    a: async () => {
      await startWaitingWorker("a");
      await wake("a");
      const turns = await settled("FINAL-a", 1);
      check("a: a worker that a script event resumed wakes its owner once with the final text", turns === 1, { turns });
    },
    b: async () => {
      await startWaitingWorker("b");
      await crashAtReport("b");
      const before = told("FINAL-b");
      await start();
      const turns = await settled("FINAL-b", 1);
      check(
        "b: a host that died before the report wakes the owner once after the restart",
        before === 0 && turns === 1,
        {
          before,
          turns,
        },
      );
    },
    d: async () => {
      await startWaitingWorker("d");
      const quietRuns: [string, Partial<Job>][] = [
        ["marker", { answer: "[[no-update]]" }],
        ["tool", { steps: [{ tool: "routine_no_update", args: {} }], answer: "QUIET-d nothing new" }],
      ];
      const ownerTurns = () => log().filter((entry) => entry.kind === "started" && entry.tag === "").length;
      const before = ownerTurns();
      for (const [name, job] of quietRuns) {
        await wake("d", { tag: `event-d-${name}`, ...job });
        await until(`the quiet run ${name}`, () => ended(`event-d-${name}`));
        await Bun.sleep(700);
      }
      const live = ownerTurns() - before;
      const reports = () => ({ a: told("FINAL-a"), b: told("FINAL-b"), waiting: told("WAITING-a") });
      const reported = reports();
      await stop();
      await start();
      await Bun.sleep(1_500);
      // The same restart serves both checks. With `--only=d` there is no report of a and b to repeat.
      if (!only)
        check(
          "c: one more restart gives no second report",
          JSON.stringify(reports()) === JSON.stringify(reported) && reported.a === 1 && reported.b === 1,
          { before: reported, after: reports() },
        );
      check("d: a quiet run wakes nobody, also after a restart", live === 0 && ownerTurns() === before, {
        live,
        afterRestart: ownerTurns() - before,
      });
      await wake("d", { tag: "event-d-last" });
      const turns = await settled("FINAL-d", 1);
      check("d: the run after the quiet ones reports", turns === 1, { turns });
    },
    e: async () => {
      await startWaitingWorker("e");
      await wake("e", {
        steps: [
          { tool: "send_message", args: { recipientAgentIds: [ids().owner], text: "TOLD-e", expectsReply: false } },
        ],
      });
      const itself = await settled("TOLD-e", 1);
      const report = await settled("FINAL-e", 0);
      check("e: a worker that messaged its owner sends no second report", itself === 1 && report === 0, {
        itself,
        report,
      });
    },
    f: async () => {
      const { alone } = ids();
      await command({ op: "tell", agentId: alone, text: work(waits("f")) });
      await until("the first turn of f", () => ended("worker-f"));
      await wake("f", {}, alone);
      await until("the event of f", () => ended("event-f"));
      const report = { waiting: await settled("WAITING-f", 0), final: await settled("FINAL-f", 0) };
      check("f: a routine in an ordinary chat reports to nobody", report.waiting === 0 && report.final === 0, report);
    },
    g: async () => {
      const { worker, owner } = ids();
      await startWaitingWorker("g");
      const started = () => log().filter((entry) => entry.kind === "started").length;
      const before = started();
      await wake("g", { steps: [{ gate: "g" }] });
      await until("the turn to stop", () => log().some((entry) => entry.kind === "started" && entry.tag === "event-g"));
      await command({ op: "stop-thread", agentId: worker, taskId: await taskId("worker-g") });
      await Bun.sleep(1_000);
      const live = started() - before;

      const launch = delegate("g2", work({ ...waits("g2"), steps: [{ gate: "g2" }, ...(waits("g2").steps ?? [])] }));
      launch.steps?.push({ gate: "never" });
      await command({ op: "tell", agentId: owner, text: work(launch) });
      await until("the worker of g2", () => log().some((entry) => entry.tag === "worker-g2"));
      await command({ op: "stop-chat", agentId: owner });
      writeFileSync(join(root, "gate-g2"), "");
      await until("the first turn of g2", () => ended("worker-g2"));
      await wake("g2");
      const stopped = { waiting: await settled("WAITING-g2", 0), final: await settled("FINAL-g2", 0) };
      const beforeRestart = started();
      await stop();
      await start();
      await Bun.sleep(1_500);
      const afterRestart = started() - beforeRestart;
      check("g: a person's Stop of the worker wakes nobody, also after a restart", live === 1 && afterRestart === 0, {
        live,
        afterRestart,
      });
      check(
        "g: a person's Stop of the owner's turn keeps the worker from waking it, also after a restart",
        stopped.waiting === 0 && stopped.final === 0 && afterRestart === 0,
        { ...stopped, afterRestart },
      );
    },
    h: async () => {
      const launch = delegate("h", work(waits("h")));
      launch.steps?.push({ gate: "never" });
      await command({ op: "tell", agentId: ids().owner, text: work(launch) });
      await until("the first turn of h", () => ended("worker-h"));
      await waitId("h");
      await Bun.sleep(300);
      await stop("SIGKILL");
      await start();
      await wake("h");
      const turns = await settled("FINAL-h", 1);
      check("h: a worker wakes an owner whose launching turn a crash cut", turns === 1, { turns });
    },
    i: async () => {
      const { owner, worker } = ids();
      await command({
        op: "tell",
        agentId: owner,
        text: work({
          tag: "owner-i",
          steps: [
            { tool: "send_message", args: { recipientAgentIds: [worker], newThread: true, text: work(waits("i")) } },
          ],
          answer: "Sent.",
        }),
      });
      await until("the first result of i", () => told("WAITING-i") === 1);
      await crashAtReport("i");
      await start();
      const recovered = await settled("FINAL-i", 1);
      await wake("i", { tag: "event-i-2", answer: "AGAIN-i" });
      const live = await settled("AGAIN-i", 1);
      check(
        "i: a worker that send_message started reports the same way, live and after a crash",
        recovered === 1 && live === 1 && told("FINAL-i") === 1,
        { recovered, live },
      );
    },
    j: async () => {
      const { owner, worker } = ids();
      await startWaitingWorker("j");
      for (const [tag, expectsReply] of [
        ["j1", false],
        ["j2", true],
      ] as const) {
        await command({
          op: "tell",
          agentId: owner,
          text: work({
            tag: `owner-${tag}`,
            steps: [
              {
                tool: "send_message",
                args: {
                  recipientAgentIds: [worker],
                  taskId: await taskId("worker-j"),
                  text: work({ tag: `more-${tag}`, answer: `FINAL-${tag}` }),
                  expectsReply,
                },
              },
            ],
            answer: "Sent.",
          }),
        });
        const turns = await settled(`FINAL-${tag}`, 1);
        check(`j: a message of the owner with expectsReply ${expectsReply} gives one report`, turns === 1, { turns });
      }
    },
    k: async () => {
      await startWaitingWorker("k");
      await command({
        op: "tell",
        agentId: ids().worker,
        taskId: await taskId("worker-k"),
        text: work({ tag: "person-k", answer: "FINAL-k" }),
      });
      await until("the turn of the person", () => ended("person-k"));
      const turns = await settled("FINAL-k", 0);
      check("k: a worker in which a person wrote is a chat of its own and reports to nobody", turns === 0, { turns });
    },
    l: async () => {
      await startWaitingWorker("l");
      await crashAtReport("l");
      const old = new Date(Date.now() - 48 * 60 * 60_000).toISOString();
      const database = new DatabaseSync(join(root, "user-data", "openbot.db"));
      database
        .prepare(
          `UPDATE projection_turns SET started_at = ?1, completed_at = ?1 WHERE thread_id IN
           (SELECT thread_id FROM projection_agent_threads WHERE title LIKE 'Work on worker-l%')`,
        )
        .run(old);
      database.close();
      await start();
      const turns = await settled("FINAL-l", 0);
      check("l: a turn that ended two days ago wakes nobody after an upgrade", turns === 0, { turns });
    },
  };

  try {
    await start();
    for (const [name, run] of Object.entries(cases)) {
      if (only && !only.includes(name)) continue;
      try {
        await run();
      } catch (error) {
        check(`${name}: the case ran to its end`, false, error instanceof Error ? error.stack : String(error));
        writeFileSync(join(root, "gate-g2"), "");
        await stop("SIGKILL");
        await start();
      }
    }
    // The check for missed results also runs after each turn, so a late second report shows here.
    await Bun.sleep(1_500);
    const twice = [
      ...new Set(log().flatMap(({ text }) => text.match(/\b(?:FINAL|WAITING|TOLD|AGAIN)-\w+/g) ?? [])),
    ].filter((text) => !text.startsWith("FINAL-k") && told(text) > 1);
    check("no result reached a chat twice", twice.length === 0, { twice });
    await stop();
  } catch (error) {
    check("The script ran to its end", false, error instanceof Error ? error.stack : String(error));
  } finally {
    await stop("SIGKILL");
    const failed = checks.filter((item) => !item.passed);
    if (failed.length > 0)
      process.stdout.write(
        `${JSON.stringify(failed, null, 2)}\n--- last host output ---\n${hostOutput.slice(-4_000)}\n`,
      );
    await rm(root, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
    const report = { passed: failed.length === 0, seconds: Math.round((Date.now() - startedAt) / 1_000), checks };
    writeFileSync(join(OUT, option("out") ?? "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    assert.equal(failed.length, 0, `${failed.length} checks failed; see ${OUT}`);
  }
}
