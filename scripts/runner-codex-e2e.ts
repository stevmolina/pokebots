/**
 * `POKEBOTS_RUNNER=codex` and `claude` with the real agent service, the compiled runner and a fake
 * CLI of the provider: the same conversation with the switch off and on must give the same transcript
 * and usage, and a runner that is killed in a turn is an exit of the CLI. For Codex also: a runner that is killed in a turn, a runner that is not there or does not start, a
 * runner that an earlier host left, and no secret of the environment in argv or files.
 * No provider account and no network. Report: `.openbot-build/runner-codex-e2e/report.json`.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentEvent } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isNumber } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { RunnerCommand } from "../src/backend/runner-client/runner-process";
import { CLAUDE_MODEL, FAKE_CLAUDE, run } from "./runner-fake-claude";

const OUT = resolve(import.meta.dirname, "../.openbot-build/runner-codex-e2e");
const root = await mkdtemp(join(tmpdir(), "pokebots-runner-codex-"));
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeClaude = join(root, "claude");
const binary = join(root, "pokebots-runner");
const brokenRunner = join(root, "broken-runner");
const HOST_SECRET = `e2e-host-secret-${crypto.randomUUID()}`;
const PROVIDER_SECRET = `e2e-provider-secret-${crypto.randomUUID()}`;
const DEADLINE_MS = 15_000;

// Before the service modules load: the Codex process and the stores read the home folder.
process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_CLAUDE_PATH = fakeClaude;
process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
process.env.ANTHROPIC_API_KEY = "";
process.env.RUNNER_E2E_SECRET = HOST_SECRET;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");
const { openProviderRunner } = await import("../src/backend/runner-client/provider-runner");

/**
 * The text of a turn selects what it does. It logs each line that it gets, its parent and the names
 * of its environment variables, never a value of them.
 */
const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const logPath = process.env.FAKE_CODEX_LOG;
const log = (entry) => fs.appendFileSync(logPath, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
log({ start: true, parent: process.ppid, names: Object.keys(process.env).sort(), secrets: [!!process.env.RUNNER_E2E_SECRET, process.env.RUNNER_E2E_PROVIDER ? process.env.RUNNER_E2E_VARIANT : null] });
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
const threads = process.pid + "-";
let count = 0;
let turns = 0;
const replies = new Map();
const running = new Map();
const ask = (id, method, params) => new Promise((done) => {
  replies.set(id, done);
  write({ id, method, params });
});
const usage = (threadId, turnId) => {
  const last = { totalTokens: 1200, inputTokens: 1000, cachedInputTokens: 400, outputTokens: 200, reasoningOutputTokens: 50 };
  write({ method: "thread/tokenUsage/updated", params: { threadId, turnId, tokenUsage: { total: last, last, modelContextWindow: 100000 } } });
};
const finish = (threadId, turnId, text) => {
  const item = { type: "agentMessage", id: "answer-" + turnId, text, phase: "final_answer" };
  write({ method: "item/completed", params: { threadId, turnId, item } });
  usage(threadId, turnId);
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
};
async function turn(threadId, turnId, text) {
  const ids = { threadId, turnId };
  write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
  const delta = (value) => write({ method: "item/agentMessage/delta", params: { ...ids, itemId: "answer-" + turnId, delta: value } });
  write({ method: "item/started", params: { ...ids, item: { type: "agentMessage", id: "answer-" + turnId, text: "", phase: "final_answer" } } });
  // The last line of the input is the text of the person.
  if (text.includes("please crash")) {
    delta("before the crash");
    process.stderr.write("fatal: the fake Codex crashes\\n", () => process.exit(3));
  } else if (text.includes("please wait")) {
    running.set(threadId, turnId);
    delta("waiting");
  } else if (text.includes("show environment")) {
    delta("environment");
    finish(threadId, turnId, "environment " + process.env.RUNNER_E2E_VARIANT);
  } else {
    delta("Hello ");
    delta("there. ");
    const command = { type: "commandExecution", id: "command-" + turnId, command: "true", cwd: "/", status: "inProgress", commandActions: [] };
    write({ method: "item/started", params: { ...ids, item: command } });
    const tool = await ask(1, "item/tool/call", { ...ids, callId: "call-" + turnId, tool: "no_such_tool", arguments: {} });
    const approval = await ask(2, "item/commandExecution/requestApproval", { ...ids, itemId: command.id, command: "true", cwd: "/" });
    log({ answered: { tool: !!tool, decision: approval.result && approval.result.decision } });
    write({ method: "item/completed", params: { ...ids, item: { ...command, status: "completed", exitCode: 0, aggregatedOutput: "done" } } });
    finish(threadId, turnId, "Hello there. All done.");
  }
}
const answer = (message) => {
  const params = message.params || {};
  const reply = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": return reply({});
    case "account/read": return reply({ account: { type: "chatgpt", email: "codex@example.com" } });
    case "account/rateLimits/read": return reply({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return reply({ data: [{ model: "gpt-5.5", displayName: "GPT-5.5" }] });
    case "plugin/list": return reply({ marketplaces: [] });
    case "config/read": return reply(config);
    case "config/batchWrite": return reply({});
    case "thread/start": return reply({ thread: { id: "thread-" + threads + (++count), turns: [] } });
    case "thread/resume":
    case "thread/read": return reply({ thread: { id: params.threadId, turns: [] } });
    case "thread/unsubscribe": return reply({ status: "Unsubscribed" });
    case "thread/archive":
    case "thread/name/set": return reply({});
    case "thread/backgroundTerminals/list":
    case "thread/turns/list":
    case "thread/items/list": return reply({ data: [], nextCursor: null });
    case "turn/start": {
      const turnId = "turn-" + process.pid + "-" + (++turns);
      reply({ turn: { id: turnId, status: "inProgress", items: [] } });
      const text = (params.input || []).map((part) => part.text || "").at(-1) || "";
      void turn(params.threadId, turnId, text);
      return;
    }
    case "turn/steer":
      reply({ turnId: params.expectedTurnId });
      write({ method: "item/agentMessage/delta", params: { threadId: params.threadId, turnId: params.expectedTurnId, itemId: "answer-" + params.expectedTurnId, delta: " steered" } });
      return;
    case "turn/interrupt":
      reply({});
      running.delete(params.threadId);
      write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
      return;
    default:
      return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  log({ method: message.method || null });
  if (!message.method) return replies.get(message.id)?.(message);
  if (message.id !== undefined) answer(message);
}).on("close", () => process.exit(0));
`;

type Provider = "codex" | "claude";

/** What a person writes to get each turn of the conversation from the fake CLI. */
const MESSAGES: Record<Provider, { work: string; wait: string; crash: string; environment: string }> = {
  codex: { work: "hello", wait: "please wait", crash: "please crash", environment: "show environment" },
  claude: {
    work: run(["delta", "Hello there. "], ["call", "no_such_tool", {}], ["delta", "All done."]),
    wait: run(["echo-steers"], ["delta", "waiting"], ["gate", "never"]),
    crash: run(["delta", "before the crash"], ["crash"]),
    environment: run(["environment"]),
  },
};

interface Entry {
  pid: number;
  start?: boolean;
  parent?: number;
  names?: string[];
  secrets?: [boolean, string | null];
  method?: string | null;
  text?: string;
  answered?: { tool: boolean; decision: string };
}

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

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The files below a folder, for the secret check. */
function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.isFile() ? [path] : [];
  });
}

const checks: Record<string, boolean> = {};
const check = (name: string, value: boolean, detail?: unknown) => {
  checks[name] = value;
  assert.ok(value, `Check failed: ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};

/** A process closes its socket a moment before it ends. */
async function ended(pids: Iterable<number>): Promise<number[]> {
  const deadline = Date.now() + 3_000;
  let left = [...pids].filter(alive);
  while (left.length > 0 && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 25));
    left = left.filter(alive);
  }
  return left;
}

const argumentLines: string[] = [];
const runnerEnvironments: string[] = [];
const seenPids = new Set<number>();

async function startHost(
  name: string,
  options: { switchOn: boolean; commands: readonly RunnerCommand[]; provider?: Provider },
) {
  const provider = options.provider ?? "codex";
  const folder = join(root, name);
  const userData = join(folder, "user-data");
  const logPath = join(folder, "protocol.jsonl");
  const runnerDir = join(folder, "runner");
  mkdirSync(folder, { recursive: true });
  process.env.FAKE_CODEX_LOG = logPath;
  process.env.FAKE_CLAUDE_LOG = logPath;
  const protocol = (): Entry[] => {
    try {
      return readFileSync(logPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line): Entry => JSON.parse(line));
    } catch {
      return [];
    }
  };
  const runnerLines: string[] = [];
  const runner = await Effect.runPromise(
    openProviderRunner({
      environment: options.switchOn ? { POKEBOTS_RUNNER: provider } : {},
      dir: runnerDir,
      installRoot: join(root, "installed"),
      build: "e2e",
      commands: options.commands,
      log: (message) => runnerLines.push(message),
    }),
  );
  const variables = { RUNNER_E2E_PROVIDER: PROVIDER_SECRET, RUNNER_E2E_VARIANT: "one" };
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: provider,
    offProviders: AGENT_PROVIDERS.filter((other) => other !== provider),
    busyMessageMode: () => "steer",
    credentials: {
      ...NO_PROVIDER_CREDENTIALS,
      providerEnvironment: () => variables,
      ...(runner ? { providerRunner: runner } : {}),
    },
  });

  const events: AgentEvent[] = [];
  const waiting = new Set<() => void>();
  const changed = () => {
    for (const run of [...waiting]) run();
  };
  agents.on("event", (event: AgentEvent) => {
    events.push(event);
    if (event.type === "approval")
      void runCauseEffect(agents.respondToApproval({ requestId: event.approval.requestId, decision: "accept" })).catch(
        () => {},
      );
    changed();
  });
  /** Waits for a state. It is read again at each event of the service, and at each write of the fake. */
  const until = async <T>(what: string, read: () => T | null | undefined | false): Promise<T> => {
    const deadline = Date.now() + DEADLINE_MS;
    for (;;) {
      const value = read();
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`Timed out: ${name}: ${what}.`);
      const { promise, resolve: done } = Promise.withResolvers<void>();
      const timer = setTimeout(done, 50);
      waiting.add(done);
      await promise;
      waiting.delete(done);
      clearTimeout(timer);
    }
  };

  await runCauseEffect(agents.initialize());

  const runnerPid = (): number | null => {
    try {
      const value = JSON.parse(readFileSync(join(runnerDir, "runner.json"), "utf8"));
      return isDynamicRecord(value) && isNumber(value.pid) ? value.pid : null;
    } catch {
      return null;
    }
  };
  /** Notes what a secret must not be in, while the processes run. */
  const observe = () => {
    const pids = [runnerPid(), ...protocol().map((entry) => entry.pid)].filter((pid) => pid !== null);
    for (const pid of pids) {
      seenPids.add(pid);
      if (alive(pid)) argumentLines.push(execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)]).toString());
    }
    const pid = runnerPid();
    if (pid !== null && alive(pid) && process.platform === "linux")
      runnerEnvironments.push(readFileSync(`/proc/${pid}/environ`, "utf8"));
  };
  const agent = () => agents.listAgents()[0]?.id ?? "";
  const idle = () =>
    agents.listQueue(agent()).deliveries.every((entry) => !["queued", "starting", "running"].includes(entry.status));
  const messages = () => Effect.runPromise(agents.readConversation(agent()));
  const turnsStarted = () => protocol().filter((entry) => entry.method === "turn/start").length;
  const turnsEnded = () => events.filter((event) => event.type === "turn-completed").length;
  /** Sends a message and waits for the end of its turn. */
  const say = async (text: string) => {
    const before = turnsEnded();
    await runCauseEffect(agents.sendMessage({ agentId: agent(), text }));
    await until(`the turn of "${text}"`, () => turnsEnded() > before && idle());
  };
  /** True when an answer streamed `text` after the event at `from`. */
  const streamed = (text: string, from: number) =>
    events.slice(from).some((event) => event.type === "conversation-delta" && event.delta.includes(text));
  /** Sends a message and waits until its turn streams `marker`. */
  const begin = async (text: string, marker: string) => {
    const from = events.length;
    await runCauseEffect(agents.sendMessage({ agentId: agent(), text }));
    await until(`"${marker}"`, () => streamed(marker, from));
    return until("the turn id", () => events.findLast((event) => event.type === "turn-started"));
  };

  const create = async () => {
    const before = turnsEnded();
    await runCauseEffect(
      agents.createAgent({
        name: "Runner",
        description: "Checks the runner.",
        avatarSeed: "runner",
        avatarHue: null,
        initialMessage: "hello",
        ...(provider === "claude" ? { provider, model: CLAUDE_MODEL } : {}),
      }),
    );
    await until("the first turn", () => turnsEnded() > before && idle());
  };

  const stop = async () => {
    await runCauseEffect(agents.stop());
    if (runner) await Effect.runPromise(runner.close());
    database.close();
  };

  return {
    provider,
    messagesToSend: MESSAGES[provider],
    agents,
    events,
    runner,
    runnerDir,
    runnerLines,
    protocol,
    runnerPid,
    observe,
    until,
    say,
    begin,
    streamed,
    create,
    stop,
    idle,
    agent,
    messages,
    turnsStarted,
    turnsEnded,
    variables,
    store,
  };
}

type Host = Awaited<ReturnType<typeof startHost>>;

const IDS_AND_TIMES = /^(id|.*Id|.*At|revision|seq|sequence|order)$/u;
/** A transcript without what differs between two runs: ids and times. */
function stable(snapshot: Parameters<typeof JSON.stringify>[0]): string {
  const text = JSON.stringify(snapshot, (key, value) => (IDS_AND_TIMES.test(key) ? undefined : value), 2) ?? "";
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, "<uuid>")
    .replace(/(thread|turn|answer|command|call)-[\d-]+/gu, "$1-<n>")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<time>")
    .replaceAll(root, "<root>")
    .replace(/<root>\/(off|on)\b/gu, "<root>/<run>");
}

async function conversation(host: Host) {
  const { work, wait, crash, environment } = host.messagesToSend;
  await host.create();
  await host.say(work);
  host.observe();

  const waited = await host.begin(wait, "waiting");
  const from = host.events.length;
  await runCauseEffect(host.agents.sendMessage({ agentId: host.agent(), text: "go to the left" }));
  await host.until("the steer", () => host.streamed("steered", from));
  const before = host.turnsEnded();
  await runCauseEffect(host.agents.interrupt(host.agent(), waited.turnId));
  await host.until("the interrupt", () => host.turnsEnded() > before && host.idle());

  const crashedPid = host.protocol().findLast((entry) => entry.method === "turn/start")?.pid ?? 0;
  await runCauseEffect(host.agents.sendMessage({ agentId: host.agent(), text: crash }));
  // The one Codex CLI is the client. Claude has a CLI for each chat: its turn goes on in a new one.
  await host.until("the crash", () =>
    host.provider === "codex"
      ? host.events.some((event) => event.type === "error" && event.code === "codex_exited")
      : host.protocol().some((entry) => entry.text?.includes("provider process exited")),
  );
  await host.until("the restart", () => host.idle() && host.agents.getStatus().phase === "ready");

  await host.say(environment);
  host.variables.RUNNER_E2E_VARIANT = "two";
  // The same path as a saved key: the idle client stops and a new one starts with the new values.
  await runCauseEffect(host.agents.changeProviderCredential(host.provider, () => Effect.void));
  await host.say(environment);
  host.observe();

  const snapshot = await host.messages();
  return {
    transcript: stable(snapshot.messages),
    context: stable({ contextStates: host.agents.getRuntimeSnapshot().contextStates }),
    usage: stable(await Effect.runPromise(host.agents.getUsage(host.agent()))),
    deliveries: stable(
      host.agents.listQueue(host.agent()).deliveries.map((entry) => ({ status: entry.status, error: entry.error })),
    ),
    errors: stable(
      host.events.flatMap((event) => (event.type === "error" ? [{ code: event.code, message: event.message }] : [])),
    ),
    methods: [...new Set(host.protocol().flatMap((entry) => (entry.method ? [entry.method] : [])))].sort(),
    answered: host.protocol().flatMap((entry) => (entry.answered ? [entry.answered] : [])),
    starts: host.protocol().filter((entry) => entry.start).length,
    crashedProcessEnded: !alive(crashedPid),
  };
}

type Conversation = Awaited<ReturnType<typeof conversation>>;

const environmentNames = (host: Host) => host.protocol().find((entry) => entry.start)?.names ?? [];
/** The fake logs its path, which differs between runs. */
const parents = (host: Host) => new Set(host.protocol().flatMap((entry) => (entry.start ? [entry.parent] : [])));

const started = performance.now();
const report: {
  checks: typeof checks;
  seconds?: number;
  results: Record<string, { off: Conversation; on: Conversation }>;
  error?: string;
} = {
  checks,
  results: {},
};
const hosts: Host[] = [];
const open: typeof startHost = async (...args) => {
  const host = await startHost(...args);
  hosts.push(host);
  return host;
};

try {
  execFileSync(
    process.execPath,
    ["build", resolve(import.meta.dirname, "pokebots-runner.ts"), "--compile", "--outfile", binary],
    { stdio: "pipe" },
  );
  await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
  await writeFile(fakeClaude, FAKE_CLAUDE, { mode: 0o755 });
  await writeFile(brokenRunner, "#!/bin/sh\nexit 1\n");
  await chmod(brokenRunner, 0o700);
  const compiled = [{ binary }];

  /** The same conversation with the switch off and on, then a runner that is killed in a turn. */
  const compare = async (provider: Provider) => {
    const named = (name: string) => `${provider}: ${name}`;
    const off = await open(`${provider}-off`, { switchOn: false, commands: compiled, provider });
    check(named("switchOffHasNoRunner"), off.runner === null);
    const offResult = await conversation(off);
    const offParents = parents(off);
    await off.stop();

    const on = await open(`${provider}-on`, { switchOn: true, commands: compiled, provider });
    const onResult = await conversation(on);
    report.results[provider] = { off: offResult, on: onResult };
    const onRunner = on.runnerPid();
    check(named("runnerRuns"), onRunner !== null && alive(onRunner));
    check(named("cliLivesInRunner"), parents(on).size === 1 && parents(on).has(onRunner ?? 0));
    check(named("cliLivesInHostWithSwitchOff"), offParents.size === 1 && offParents.has(process.pid));
    const copies = files(join(root, "installed"));
    check(named("runnerStartsFromCopy"), copies.length === 1 && copies[0]?.endsWith("/pokebots-runner") === true);
    for (const [key, value] of Object.entries(offResult)) {
      assert.deepStrictEqual(Object.entries(onResult).find(([name]) => name === key)?.[1], value, `${key} differs`);
    }
    check(named("sameTranscriptUsageAndEvents"), true);
    check(
      named("toolAndApprovalAnswered"),
      provider === "claude" ||
        (onResult.answered.length > 0 && onResult.answered.every((entry) => entry.tool && entry.decision === "accept")),
      onResult.answered,
    );
    check(named("crashEndedProcess"), onResult.crashedProcessEnded);
    check(
      named("sameEnvironmentNames"),
      JSON.stringify(environmentNames(on)) === JSON.stringify(environmentNames(off)),
      [environmentNames(on), environmentNames(off)],
    );
    check(named("hostSecretReachedCli"), on.protocol().find((entry) => entry.start)?.secrets?.[0] === true);
    check(named("newEnvironmentReachedCli"), on.protocol().findLast((entry) => entry.start)?.secrets?.[1] === "two");

    // The runner dies in a turn: the turn ends as with a CLI crash, and the next one gets a new runner.
    const errorsBefore = on.events.filter((event) => event.type === "error").length;
    await on.begin(on.messagesToSend.wait, "waiting");
    const cli = on.protocol().findLast((entry) => entry.method === "turn/start")?.pid ?? 0;
    process.kill(onRunner ?? 0, "SIGKILL");
    await on.until("the lost runner", () => on.events.filter((event) => event.type === "error").length > errorsBefore);
    await on.until("the recovery", () => on.idle() && on.agents.getStatus().phase === "ready" && !alive(cli));
    const lost = on.events.filter((event) => event.type === "error")[errorsBefore];
    check(named("lostRunnerIsAnExit"), lost?.type === "error" && lost.code === `${provider}_exited`, lost);
    check(named("lostRunnerLeavesNoCli"), !alive(cli));
    await on.say(on.messagesToSend.work);
    const nextRunner = on.runnerPid();
    check(named("newRunnerAfterLoss"), nextRunner !== null && nextRunner !== onRunner && alive(nextRunner));
    on.observe();
    await on.stop();
    const leftStop = await ended(seenPids);
    check(named("stopLeavesNoProcess"), leftStop.length === 0, leftStop);
    check(named("stopRemovesRunnerFiles"), !existsSync(join(on.runnerDir, "runner.json")));
  };
  // One after the other: a host of this file reads the environment of this process.
  await compare("codex");
  await compare("claude");

  const none = await open("no-binary", { switchOn: true, commands: [{ binary: join(root, "not-there") }] });
  await none.create();
  check("noBinaryRunsInHost", none.runner === null && parents(none).has(process.pid));
  check("noBinaryLogsOneLine", none.runnerLines.length === 1, none.runnerLines);
  none.observe();
  await none.stop();

  const broken = await open("broken", { switchOn: true, commands: [{ binary: brokenRunner }] });
  await broken.create();
  await broken.say("show environment");
  check("failedStartRunsInHost", parents(broken).size === 1 && parents(broken).has(process.pid));
  check("failedStartLogsOneLine", broken.runnerLines.length === 1, broken.runnerLines);
  broken.observe();
  await broken.stop();

  // A runner that an earlier host left is stopped before the next one starts. It runs as a script.
  const leftDir = join(root, "left", "runner");
  mkdirSync(leftDir, { recursive: true });
  const script = resolve(import.meta.dirname, "pokebots-runner.ts");
  const earlier = spawn(process.execPath, [script, `--dir=${leftDir}`], { stdio: "ignore" });
  const earlierExit = new Promise<void>((done) => earlier.once("exit", () => done()));
  const leftHost = await open("left", { switchOn: false, commands: compiled });
  // The first call can come before the script published its socket, so the next call finds it.
  await leftHost.until("the earlier runner", () => leftHost.runnerPid() === earlier.pid);
  await leftHost.stop();
  const again = await open("left", { switchOn: false, commands: compiled });
  await earlierExit;
  check("leftoverRunnerStopped", !alive(earlier.pid ?? 0));
  await again.stop();

  const development = await open("development", {
    switchOn: true,
    commands: [{ bun: process.execPath, script }],
  });
  await development.create();
  check("scriptRunnerWorks", parents(development).has(development.runnerPid() ?? 0));
  development.observe();
  await development.stop();
  const leftNopr = await ended(seenPids);
  check("noProcessRemains", leftNopr.length === 0, leftNopr);

  const secrets = [HOST_SECRET, PROVIDER_SECRET];
  const holds = (text: string) => secrets.some((secret) => text.includes(secret));
  check("noSecretInArguments", argumentLines.length > 0 && !argumentLines.some(holds));
  check("noSecretInFiles", !files(root).some((path) => holds(readFileSync(path).toString("latin1"))));
  check("noSecretInRunnerEnvironment", !runnerEnvironments.some(holds));
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  for (const host of hosts) await host.stop().catch(() => {});
  for (const pid of seenPids) if (alive(pid)) process.kill(pid, "SIGKILL");
  report.seconds = Math.round((performance.now() - started) / 100) / 10;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify({ checks, seconds: report.seconds, error: report.error })}\n`);
  process.exit(process.exitCode ?? 0);
}
