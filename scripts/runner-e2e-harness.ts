/**
 * The harness of the `pokebots-runner` E2E checks: the real agent service in a host process (one app
 * start), a fake Codex CLI, and one folder, profile and runner for each case.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { AGENT_PROVIDERS, type AgentEvent } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isNumber } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { VaultItems } from "../src/backend/vault-items";
import { CLAUDE_MODEL, READ_SCRIPT, SIDE_EFFECT } from "./runner-fake-claude";
import { OPENCODE_MODEL } from "./runner-fake-opencode";

const DEADLINE_MS = 30_000;
/** Marks the lines of the protocol between the test and a host; the host also logs on stdout. */
const MARK = "@@host ";
const TOKENS_PER_TURN = 1200;

/** What a host writes when its sign-in proxy starts to listen. */
export const PROXY_STARTS = "The sign-in proxy starts.";
/** What the bearer of the test proxy is, and what a host writes when that proxy holds a call. */
export const PROXY_SECRET = "local-port-secret";
export const PROXY_HOLDS = "A call is held.";

export type Provider = "codex" | "claude" | "opencode";

/** Also Grok, which `pokebots-runner` does not hold: its CLI is always a child of the app. */
export type HostProvider = Provider | "grok";

/** The provider of a host from its argument. */
export function providerArgument(value: string | undefined): Provider {
  return value === "claude" || value === "opencode" ? value : "codex";
}

export const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const folder = path.dirname(process.env.FAKE_CODEX_LOG);
const log = (entry) => fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ pid: process.pid, parent: process.ppid, ...entry }) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
let threadCount = 0;
let turns = 0;
let requests = 0;
const replies = new Map();
const steers = new Map();
const spent = new Map();
const script = ${READ_SCRIPT};
const sideEffect = ${SIDE_EFFECT};
const gate = (name) => new Promise((done) => {
  const look = () => fs.existsSync(path.join(folder, "gate-" + name)) ? done() : setTimeout(look, 10);
  look();
});
const ask = (method, params) => new Promise((done) => {
  const id = ++requests;
  replies.set(id, done);
  write({ id, method, params });
});
async function turn(threadId, turnId, text) {
  const ids = { threadId, turnId };
  const itemId = "answer-" + turnId;
  const steps = script(text);
  let answer = "";
  const delta = (value) => {
    answer += value;
    write({ method: "item/agentMessage/delta", params: { ...ids, itemId, delta: value } });
  };
  write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
  write({ method: "item/started", params: { ...ids, item: { type: "agentMessage", id: itemId, text: "", phase: "final_answer" } } });
  let command = null;
  for (const [step, value, args] of steps) {
    if (sideEffect(step, value)) continue;
    if (step === "delta") delta(value);
    else if (step === "gate") {
      log({ waits: value });
      await gate(value);
    } else if (step === "tool" || step === "call") {
      const tool = step === "tool" ? "click" : value;
      const input = step === "tool" ? { tabId: value } : args;
      const reply = await ask("item/tool/call", { ...ids, callId: "call-" + tool + turnId, namespace: "openbot_browser", tool, arguments: input });
      log({ toolResult: value, result: reply.result });
    } else if (step === "question") {
      const reply = await ask("item/tool/requestUserInput", { ...ids, itemId: "question-" + turnId, questions: [{ id: "color", header: "Color", question: "Which color?", options: [{ label: "Red", description: "Red." }, { label: "Blue", description: "Blue." }] }] });
      log({ answered: JSON.stringify(reply.result) });
    } else if (step === "stray") {
      write({ method: "turn/started", params: { threadId: "stray-thread", turn: { id: "stray-turn" } } });
    } else if (step === "approval") {
      command = { type: "commandExecution", id: "command-" + turnId, command: "true", cwd: "/", status: "inProgress", commandActions: [] };
      write({ method: "item/started", params: { ...ids, item: command } });
      const reply = await ask("item/commandExecution/requestApproval", { ...ids, itemId: command.id, command: "true", cwd: "/" });
      log({ decision: reply.result && reply.result.decision });
      write({ method: "item/completed", params: { ...ids, item: { ...command, status: "completed", exitCode: 0, aggregatedOutput: "done" } } });
    } else if (step === "steers") {
      for (const steer of steers.get(turnId) || []) delta("[" + steer + "]");
    }
  }
  write({ method: "item/completed", params: { ...ids, item: { type: "agentMessage", id: itemId, text: answer, phase: "final_answer" } } });
  const last = { totalTokens: ${TOKENS_PER_TURN}, inputTokens: 1000, cachedInputTokens: 400, outputTokens: 200, reasoningOutputTokens: 50 };
  // The total counts all turns of the thread, as Codex counts it.
  const count = (spent.get(threadId) || 0) + 1;
  spent.set(threadId, count);
  const total = Object.fromEntries(Object.entries(last).map(([key, value]) => [key, value * count]));
  write({ method: "thread/tokenUsage/updated", params: { ...ids, tokenUsage: { total, last, modelContextWindow: 100000 } } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
  log({ completed: turnId });
}
const answer = (message) => {
  const params = message.params || {};
  const reply = (result) => write({ id: message.id, result });
  const lastText = () => (params.input || []).map((part) => part.text || "").at(-1) || "";
  switch (message.method) {
    case "initialize": return reply({});
    case "account/read": return reply({ account: { type: "chatgpt", email: "codex@example.com" } });
    case "account/rateLimits/read": return reply({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return reply({ data: [{ model: "gpt-5.5", displayName: "GPT-5.5" }] });
    case "plugin/list": return reply({ marketplaces: [] });
    case "config/read": return reply(config);
    case "config/batchWrite": return reply({});
    case "thread/start": return reply({ thread: { id: "thread-" + process.pid + "-" + (++threadCount), turns: [] } });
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
      log({ turn: turnId, text: lastText() });
      void turn(params.threadId, turnId, lastText());
      return;
    }
    case "turn/steer":
      reply({ turnId: params.expectedTurnId });
      log({ steer: lastText() });
      steers.set(params.expectedTurnId, [...(steers.get(params.expectedTurnId) || []), lastText()]);
      return;
    case "turn/interrupt":
      log({ interrupted: params.turnId });
      reply({});
      write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
      return;
    default:
      return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (!message.method) return replies.get(message.id)?.(message);
  if (message.id !== undefined) answer(message);
}).on("close", () => process.exit(0));
`;

// ---------------------------------------------------------------------------------------------------
// The host process: one app start. It runs one command of the test for each line of stdin.
// ---------------------------------------------------------------------------------------------------

export async function hostProcess(folder: string, script: string, provider: HostProvider): Promise<void> {
  const home = join(folder, "home");
  const userData = join(folder, "user-data");
  const resumeFile = join(userData, "agent-resume.json");
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
  const { RUNNER_PROVIDERS, RunnerConnection } = await import("../src/backend/runner-client/runner-connection");
  const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");
  const { openProviderRunner } = await import("../src/backend/runner-client/provider-runner");
  const { openAgentResume, writeAgentResume } = await import("../src/main/agent-resume-file");
  const { openLoopbackListener } = await import("../src/backend/runner-client/runner-front");
  const { openRunnerKeeper } = await import("../src/backend/runner-client/runner-keeper");

  const say = (value: unknown) => process.stdout.write(`${MARK}${JSON.stringify(value)}\n`);
  const unused = () => Effect.die(new Error("Not used by this check."));
  const browser: AgentBrowserHost = {
    listTabs: () => {
      const file = join(folder, "tabs.json");
      return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
    },
    beginTakeover: () => Effect.void,
    endTakeover: () => {},
    userControlTabFor: () => null,
    awaitUserControlRelease: unused,
    resolveUploadTarget: unused,
    // The tool with an effect: one line in a file. `tabId` names the gates before and after it.
    handleDynamicTool: (params) =>
      Effect.promise(async () => {
        const name = isDynamicRecord(params.arguments) ? String(params.arguments.tabId) : "";
        const gate = async (at: string) => {
          while (!existsSync(join(folder, `gate-${at}-${name}`))) await Bun.sleep(10);
        };
        appendFileSync(join(folder, "tool.log"), `start ${name}\n`);
        await gate("before");
        appendFileSync(join(folder, "tool.log"), `effect ${name}\n`);
        await gate("after");
        return { success: true, contentItems: [{ type: "inputText" as const, text: `did ${name}` }] };
      }),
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

  // Saves nothing: a card of the Vault only needs it to be there.
  const vaultItems: VaultItems = {
    ready: () => true,
    apiKeys: () => [],
    sharedApiKeys: () => [],
    hasCards: () => false,
    hasContacts: () => false,
    listForAgent: () => ({ logins: [], cards: [], contacts: [] }),
    cardSecret: () => null,
    cardFillApproved: () => false,
    approveCardFill: unused,
    save: unused,
    delete: unused,
    saveLogin: unused,
    saveApiKey: unused,
    removeAgentApiKey: unused,
    addEntered: unused,
  };

  // As the app of a Docker server with a keeper (`scripts/keeper-e2e.ts`).
  const keeper = process.env.TEST_KEEPER_DIR;
  const runner = await Effect.runPromise(
    openProviderRunner({
      ...(keeper ? { server: true, keeper: openRunnerKeeper(keeper) } : {}),
      environment: { POKEBOTS_RUNNER: provider === "grok" ? RUNNER_PROVIDERS.join() : provider },
      flags: process.env.TEST_RUNNER_FLAGS?.split(" ") ?? [],
      dir: join(folder, "runner"),
      installRoot: process.env.TEST_INSTALL_ROOT ?? join(folder, "installed"),
      build: "e2e",
      command: { bun: process.execPath, script },
    }),
  );
  // With a keeper that does not answer there is no runner, and the providers run in the app.
  assert.ok(runner || keeper, "The runner is on.");
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: provider,
    offProviders: AGENT_PROVIDERS.filter((other) => other !== provider),
    busyMessageMode: () => "queue",
    vaultItems,
    credentials: {
      ...NO_PROVIDER_CREDENTIALS,
      ...(runner ? { providerRunner: runner } : {}),
      // Read when the sign-in proxy starts to listen.
      mcpOAuthProxySettings: {
        read: () => {
          process.stderr.write(`${PROXY_STARTS}\n`);
          return null;
        },
        write: () => Effect.void,
      },
    },
  });
  // A loopback proxy of the app, as `mcp-oauth` and `github` are: its answer names the app's build.
  let proxy: Awaited<ReturnType<typeof openLoopbackListener>> | null = null;
  const released = Promise.withResolvers<void>();
  const portFile = join(folder, "proxy-port");
  const events: AgentEvent[] = [];
  agents.on("event", (event: AgentEvent) => events.push(event));

  await runCauseEffect(agents.initialize({ continueTurns: openAgentResume(resumeFile, () => {}) }));

  const commands: Record<string, (args: Record<string, string>) => unknown> = {
    create: async ({ name }) => {
      await runCauseEffect(
        agents.createAgent({
          name: name ?? "",
          description: "Checks the restart.",
          avatarSeed: "runner",
          avatarHue: null,
          initialMessage: "hello",
          ...(provider === "claude" ? { provider, model: CLAUDE_MODEL } : {}),
          // The fake of OpenCode speaks for Grok too.
          ...(provider === "opencode" || provider === "grok" ? { provider, model: OPENCODE_MODEL } : {}),
        }),
      );
      return agents.listAgents().find((agent) => agent.name === name)?.id;
    },
    send: ({ agentId = "", text = "" }) => runCauseEffect(agents.sendMessage({ agentId, text })),
    task: ({ agentId = "", text = "" }) => runCauseEffect(agents.startTask({ agentId, text })),
    steer: ({ agentId = "", deliveryId = "", expectedTurnId = "" }) =>
      runCauseEffect(agents.steerQueuedMessage({ agentId, deliveryId, expectedTurnId })),
    approve: ({ requestId = "" }) => runCauseEffect(agents.respondToApproval({ requestId, decision: "accept" })),
    state: ({ agentId = "", threadId }) => {
      const agent = agents.listAgents().find((candidate) => candidate.id === agentId);
      const snapshot = database.readConversation(agentId, threadId || (agent?.threadId ?? null));
      return {
        text: snapshot.messages.filter((message) => message.author === "assistant").map((message) => message.text),
        messages: snapshot.messages.map((message) => ({ author: message.author, status: message.status })),
        activeTurnId: snapshot.activeTurnId,
        queue: agents.listQueue(agentId).deliveries.map((entry) => ({ id: entry.id, status: entry.status })),
        approvals: events.flatMap((event) => (event.type === "approval" ? [event.approval.requestId] : [])),
        threadId: agent?.threadId ?? null,
        questions: events.flatMap((event) => (event.type === "prompt" ? [event.requestId] : [])),
        takeovers: events.flatMap((event) =>
          event.type === "browser-takeover-requested" ? [event.request.requestId] : [],
        ),
        blocks: snapshot.messages.flatMap((message) =>
          message.uiBlock && message.questionPrompt ? [message.questionPrompt.requestId] : [],
        ),
        backgroundWork: (agents.getRuntimeSnapshot().subagentTurns ?? []).filter((turn) => turn.agentId === agentId)
          .length,
      };
    },
    /** What holds a restart, and what holds an automatic update, which keeps the runner's turns. */
    work: () => ({ all: agents.hasActiveWork(), update: agents.hasActiveWork({ besidesRunnerTurns: true }) }),
    usage: ({ agentId = "" }) => {
      const agent = agents.listAgents().find((candidate) => candidate.id === agentId);
      const { messages } = database.readConversation(agentId, agent?.threadId ?? null);
      return [...new Set(messages.flatMap((message) => message.turnId ?? []))].reduce(
        (sum, turnId) =>
          sum + (database.usage.readTurnTotals(agentId, turnId, "1970-01-01T00:00:00.000Z")?.tokens ?? 0),
        0,
      );
    },
    respond: ({ requestId = "", answers = "{}" }) =>
      runCauseEffect(agents.respondToPrompt({ requestId, answers: JSON.parse(answers) })),
    takeover: ({ requestId = "" }) =>
      runCauseEffect(agents.respondToBrowserTakeover({ requestId, decision: "complete" })),
    channel: async ({ agentId = "", channelId = "", text = "" }) => {
      const actor = { id: "person", name: "Person" };
      await runCauseEffect(
        agents.channels.command(
          {
            type: "save",
            operationId: `save-${channelId}`,
            channelId,
            draft: { name: "Room", title: "", instructions: "", members: [{ agentId }], leadAgentId: agentId },
          },
          actor,
        ),
      );
      await runCauseEffect(
        agents.channels.command(
          {
            type: "send",
            operationId: `send-${channelId}`,
            channelId,
            text,
            recipientAgentId: agentId,
            replyToMessageId: null,
            attachmentDraftIds: [],
          },
          actor,
        ),
      );
    },
    channelState: ({ channelId = "" }) => ({
      tasks: agents.channels.store.tasks(channelId).map((task) => task.state),
      text: agents.channels.page(channelId).messages.map((entry) => entry.message.text),
    }),
    // From here on the socket loses each answer that the app sends, as it can while the app stops.
    listen: async () => {
      proxy = await openLoopbackListener({
        name: "github",
        port: existsSync(portFile) ? Number(readFileSync(portFile, "utf8")) : null,
        secret: () => PROXY_SECRET,
        fronts: runner?.fronts,
        handle: async (request, response) => {
          if (request.url === "/hold") {
            process.stderr.write(`${PROXY_HOLDS}\n`);
            await released.promise;
          }
          response.end(basename(script));
        },
      });
      writeFileSync(portFile, String(proxy.port));
      proxy.ready();
      return proxy.port;
    },
    /** Lets the calls that the proxy holds end. */
    release: () => released.resolve(),
    loseAnswers: () => {
      const { send } = RunnerConnection.prototype;
      RunnerConnection.prototype.send = function (message) {
        if (message.type !== "respond") send.call(this, message);
      };
    },
    restart: async () => {
      agents.continueTurnsAfterStop(true);
      writeAgentResume(resumeFile, agents.restartSnapshot());
      const stopped = runCauseEffect(agents.stop());
      say({ event: "stopping" });
      await stopped;
      // As the app: its proxies stop before the runner does.
      await proxy?.close();
      if (runner) await Effect.runPromise(runner.close());
      database.close();
    },
    quit: async () => {
      await runCauseEffect(agents.stop());
      await proxy?.close();
      if (runner) await Effect.runPromise(runner.close());
      database.close();
    },
  };

  say({ event: "ready" });
  createInterface({ input: process.stdin }).on("line", async (line) => {
    const { id, command, args } = JSON.parse(line);
    try {
      say({ id, result: await commands[command]?.(args) });
    } catch (error) {
      say({ id, error: String(error instanceof Error ? error.stack : error) });
    }
    if (command === "restart" || command === "quit") process.exit(0);
  });
}

// ---------------------------------------------------------------------------------------------------
// The test: cases that run side by side, each with its own folder, profile and runner.
// ---------------------------------------------------------------------------------------------------

/** What a command of a host gives. */
type HostResult = object | string | number | null | undefined;

export interface State {
  text: string[];
  messages: { author: string; status?: string }[];
  activeTurnId: string | null;
  queue: { id: string; status: string }[];
  approvals: string[];
  threadId: string | null;
  /** The ids of the cards that the app showed, one for each time that one opened. */
  questions: (string | number)[];
  takeovers: (string | number)[];
  blocks: (string | number)[];
  backgroundWork: number;
}

function isState(value: unknown): value is State {
  return isDynamicRecord(value) && Array.isArray(value.text) && Array.isArray(value.queue);
}

export interface Entry {
  /** The pid of the process that started the CLI. */
  parent?: number;
  pid: number;
  waits?: string;
  turn?: string;
  text?: string;
  steer?: string;
  completed?: string;
  decision?: string;
  interrupted?: string;
  answered?: string;
  toolResult?: string;
  result?: { success?: boolean; contentItems?: { text?: string }[] };
}

const isDone = <T>(value: T): value is Exclude<T, false | null | undefined> => Boolean(value);

export async function until<T>(
  what: string,
  read: () => Promise<T> | T,
): Promise<Exclude<T, false | null | undefined>> {
  const deadline = Date.now() + DEADLINE_MS;
  for (;;) {
    const value = await read();
    // The falsy results mean "not yet".
    if (isDone(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}.`);
    await Bun.sleep(15);
  }
}

export const startedPids = new Set<number>();
export const gaps: number[] = [];
/** How many processes had the database open, at each start of a host. */
export const databaseOwners: number[] = [];

/** The processes that have `path` open. Linux only: elsewhere there is no number. */
function countOwners(path: string): number | null {
  if (process.platform !== "linux") return null;
  const target = realpathSync(path);
  return readdirSync("/proc").filter((pid) => {
    if (!/^\d+$/u.test(pid)) return false;
    try {
      return readdirSync(`/proc/${pid}/fd`).some((fd) => {
        try {
          return readlinkSync(`/proc/${pid}/fd/${fd}`) === target;
        } catch {
          return false;
        }
      });
    } catch {
      // Another user, or a process that ended.
      return false;
    }
  }).length;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    // A child that ended and was not waited for is still in the table.
    return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)])
      .toString()
      .startsWith("Z");
  } catch {
    return false;
  }
}

/** One build of the app: the host and its runner script. */
export interface Build {
  host: string;
  script: string;
}

export async function testCase(
  root: string,
  build: Build,
  clis: Record<Provider, string>,
  name: string,
  provider: Provider,
  runnerFlags: string,
) {
  const folder = join(root, name);
  const home = join(folder, "home");
  mkdirSync(home, { recursive: true });
  const logPath = join(folder, "protocol.jsonl");
  const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);
  const protocol = (): Entry[] => lines(logPath).map((line): Entry => JSON.parse(line));
  const turns = () => protocol().filter((entry) => entry.turn);
  const toolLog = () => lines(join(folder, "tool.log"));
  const open = (gate: string) => writeFileSync(join(folder, `gate-${gate}`), "");
  const output: string[] = [];
  /** The runner of one of the two folders of the profile, as its endpoint file says. */
  const runnerPid = (slot = "runner"): number | null => {
    try {
      const value = JSON.parse(readFileSync(join(folder, slot, "runner.json"), "utf8"));
      return isDynamicRecord(value) && isNumber(value.pid) ? value.pid : null;
    } catch {
      return null;
    }
  };
  const runnerPids = () => ["runner", "runner-2"].flatMap((slot) => runnerPid(slot) ?? []);

  const start = async (app: Build = build) => {
    const child: ChildProcess = spawn(process.execPath, [app.host, "host", folder, app.script, provider], {
      env: {
        ...process.env,
        HOME: home,
        CODEX_HOME: join(home, ".codex"),
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        ANTHROPIC_API_KEY: "",
        OPENBOT_CODEX_PATH: clis.codex,
        OPENBOT_CLAUDE_PATH: clis.claude,
        OPENBOT_OPENCODE_PATH: clis.opencode,
        FAKE_OPENCODE_LOG: logPath,
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_DATA_HOME: join(home, ".local", "share"),
        XDG_CACHE_HOME: join(home, ".cache"),
        XDG_STATE_HOME: join(home, ".local", "state"),
        FAKE_CODEX_LOG: logPath,
        FAKE_CLAUDE_LOG: logPath,
        ...(runnerFlags ? { TEST_RUNNER_FLAGS: runnerFlags } : {}),
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (child.pid) startedPids.add(child.pid);
    const replies = new Map<number, (value: { result?: HostResult; error?: string }) => void>();
    const seen = new Set<string>();
    let gone = false;
    const exited = new Promise<void>((done) => child.once("exit", () => done())).then(() => {
      gone = true;
      for (const reply of replies.values()) reply({ error: "The host ended." });
    });
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on("line", (line) => {
        if (!line.startsWith(MARK)) {
          output.push(line);
          const gap = /gapMs\D+(\d+)/u.exec(line)?.[1];
          if (gap) gaps.push(Number(gap));
          return;
        }
        const message = JSON.parse(line.slice(MARK.length));
        if (message.event) seen.add(message.event);
        else replies.get(message.id)?.(message);
      });
    }
    let commandId = 0;
    const call = (command: string, args: Record<string, string> = {}): Promise<HostResult> => {
      const id = ++commandId;
      return new Promise<HostResult>((done, fail) => {
        if (gone) return fail(new Error("The host ended."));
        replies.set(id, ({ result, error }) => (error ? fail(new Error(error)) : done(result)));
        child.stdin?.write(`${JSON.stringify({ id, command, args })}\n`);
      });
    };
    await until(`${name}: the host is ready\n${output.slice(-20).join("\n")}`, () => {
      if (gone) throw new Error(`${name}: the host ended.\n${output.slice(-30).join("\n")}`);
      return seen.has("ready");
    });
    const owners = countOwners(join(folder, "user-data", "openbot.db"));
    if (owners !== null) databaseOwners.push(owners);
    const state = async (agentId: string, threadId = "") => {
      const value = await call("state", { agentId, threadId });
      assert.ok(isState(value), JSON.stringify(value));
      return value;
    };
    return {
      call,
      state,
      /** Restarts into an update. `during` runs while the old host stops. */
      async restart(during?: () => void) {
        const done = call("restart");
        await until(`${name}: the stop`, () => seen.has("stopping"));
        during?.();
        await done;
        await exited;
      },
      async kill() {
        child.kill("SIGKILL");
        await exited;
      },
      async quit() {
        await call("quit");
        await exited;
      },
      async create(agent: string) {
        const id = String(await call("create", { name: agent }));
        await until(`${name}: the first turn of ${agent}`, async () => (await idle(await state(id))) && id);
        return id;
      },
    };
  };
  const idle = (value: State) =>
    value.activeTurnId === null &&
    value.queue.every((entry) => !["queued", "starting", "running"].includes(entry.status));
  type Running = Awaited<ReturnType<typeof start>>;
  /** Waits until the last answer of the chat is `expected`, byte for byte. */
  const answer = (host: Running, agentId: string, expected: string, threadId = "") =>
    until(`${name}: the answer "${expected}"`, async () => {
      const value = await host.state(agentId, threadId);
      return value.text.at(-1) === expected && value;
    });
  const finished = (host: Running, agentId: string) =>
    until(`${name}: an idle chat`, async () => {
      const value = await host.state(agentId);
      return idle(value) && value;
    });
  const waits = (gate: string) =>
    until(`${name}: the turn at ${gate}`, () => protocol().some((entry) => entry.waits === gate));
  const interrupted = (value: State) =>
    value.messages.filter((message) => message.status === "interrupted").length +
    value.queue.filter((entry) => entry.status === "interrupted").length;

  return {
    folder,
    provider,
    protocol,
    turns,
    toolLog,
    open,
    start,
    runnerPid,
    runnerPids,
    answer,
    finished,
    waits,
    interrupted,
    output,
  };
}

export type Case = Awaited<ReturnType<typeof testCase>>;
export type Host = Awaited<ReturnType<Case["start"]>>;

/** Kills each process that the cases started: their hosts, and the runners and CLIs of their folders. */
export function killStarted(cases: readonly Case[]): void {
  for (const test of cases) {
    const pids = [...test.runnerPids(), ...test.protocol().map((entry) => entry.pid)];
    for (const pid of pids) if (alive(pid)) startedPids.add(pid);
  }
  for (const pid of startedPids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It ended.
    }
  }
}
