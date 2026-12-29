/**
 * A restart into an update during a turn with `POKEBOTS_RUNNER=codex` or `claude`: the real agent
 * service in separate host processes (one ends, the next starts), the compiled runner and a fake
 * CLI of the provider. The turn must go on in the next host, with no lost text, no second turn, and
 * each tool effect one time. Also the cards that wait for a person, background work, and the cases
 * where the next host cannot adopt the turn. Most cases run for both providers.
 * No provider account and no network. Report: `.openbot-build/runner-restart-e2e/report.json`.
 */
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { AGENT_PROVIDERS, type AgentEvent, defaultProviderModel } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { VaultItems } from "../src/backend/vault-items";

const OUT = resolve(import.meta.dirname, "../.openbot-build/runner-restart-e2e");
const DEADLINE_MS = 30_000;
/** Each host loads the whole service, so only some cases run at one time. */
const PARALLEL = 10;
/** Marks the lines of the protocol between the test and a host; the host also logs on stdout. */
const MARK = "@@host ";
const TOKENS_PER_TURN = 1200;

const CLAUDE_MODEL = defaultProviderModel("claude");
type Provider = "codex" | "claude";

/**
 * A message with `run:<base64url>` holds the script of its turn: a list of steps. A gate is a file
 * that the test writes. Each other message gets one short answer. Base64 keeps the script whole where
 * the app puts a message inside other text, as for a channel.
 */
const READ_SCRIPT = `(text) => {
  const found = [...text.matchAll(/run:([A-Za-z0-9_-]+)/g)].at(-1);
  return found ? JSON.parse(Buffer.from(found[1], "base64url").toString()) : [["delta", "ok"]];
}`;

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const folder = path.dirname(process.env.FAKE_CODEX_LOG);
const log = (entry) => fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
let threadCount = 0;
let turns = 0;
let requests = 0;
const replies = new Map();
const steers = new Map();
const spent = new Map();
const script = ${READ_SCRIPT};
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

/**
 * The stand-in for the Claude CLI: the stream-json protocol of the SDK, with the tools of the app
 * over `mcp_message` and a question over `can_use_tool`. It runs the same steps as the fake Codex.
 */
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("2.1.322 (Claude Code)\\n");
  process.exit(0);
}
if (args[0] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "claude@example.com" }) + "\\n");
  process.exit(0);
}
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return null;
  return args[index] === name ? (args[index + 1] ?? null) : args[index].slice(name.length + 1);
};
const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const folder = path.dirname(process.env.FAKE_CLAUDE_LOG);
const log = (entry) => fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify({ session_id: sessionId, uuid: randomUUID(), ...message }) + "\\n");
const script = ${READ_SCRIPT};
const gate = (name) => new Promise((done) => {
  const look = () => fs.existsSync(path.join(folder, "gate-" + name)) ? done() : setTimeout(look, 10);
  look();
});
const replies = new Map();
let requests = 0;
const ask = (request) => new Promise((done) => {
  const id = "request-" + (++requests);
  replies.set(id, done);
  write({ type: "control_request", request_id: id, request });
});
let rpc = 0;
const connected = new Set();
const mcp = async (server, method, params, id) => {
  const response = await ask({ subtype: "mcp_message", server_name: server, message: { jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params } });
  return response.response && response.response.mcp_response;
};
const callTool = async (tool, input) => {
  // Claude gets most browser tools through the call tool of the app's own server.
  const server = "openbot";
  if (!connected.has(server)) {
    connected.add(server);
    await mcp(server, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } }, ++rpc);
    void mcp(server, "notifications/initialized", {});
  }
  const reply = await mcp(server, "tools/call", { name: "tool_call", arguments: { name: "openbot_browser." + tool, arguments: input } }, ++rpc);
  const result = (reply && reply.result) || {};
  return { success: result.isError !== true, contentItems: (result.content || []).map((part) => ({ text: part.text })) };
};
const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 400, cache_creation_input_tokens: 0 };
let spent = 0;
let turns = 0;
const assistant = (id, text) => write({ type: "assistant", parent_tool_use_id: null, message: { id, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "text", text }], stop_reason: null, usage } });
const stream = (event) => write({ type: "stream_event", parent_tool_use_id: null, event });
const finish = (extra) => {
  spent += 1;
  write({ type: "result", subtype: "success", is_error: false, result: "", duration_ms: 1, duration_api_ms: 1, num_turns: 1, permission_denials: [], usage, total_cost_usd: 0.01 * spent,
    modelUsage: { [${JSON.stringify(CLAUDE_MODEL)}]: { inputTokens: 1000 * spent, outputTokens: 200 * spent, cacheReadInputTokens: 400 * spent, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0.01 * spent, contextWindow: 200000, maxOutputTokens: 8000 } }, ...extra });
};
const begin = () => {
  const message = "msg_" + randomUUID();
  let answer = "";
  stream({ type: "message_start", message: { id: message } });
  stream({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  return {
    delta(value) {
      answer += value;
      stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: value } });
    },
    end() {
      assistant(message, answer);
      finish();
    },
  };
};
const live = { task_id: "agent-a", run_id: "run-1", task_type: "local_agent", subagent_type: "explorer", description: "Probe worker" };
let current = null;
async function turn(text) {
  const turnId = "turn-" + process.pid + "-" + (++turns);
  const running = { steers: [], stopped: false };
  current = running;
  log({ turn: turnId, text });
  const out = begin();
  let background = null;
  for (const [step, value, args] of script(text)) {
    if (running.stopped) return;
    if (step === "delta") out.delta(value);
    else if (step === "gate") {
      log({ waits: value });
      await gate(value);
    } else if (step === "tool" || step === "call") {
      log({ toolResult: value, result: await callTool(step === "tool" ? "click" : value, step === "tool" ? { tabId: value } : args) });
    } else if (step === "question") {
      const reply = await ask({ subtype: "can_use_tool", tool_name: "AskUserQuestion", tool_use_id: "toolu_" + turnId, input: { questions: [{ question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "Red." }, { label: "Blue", description: "Blue." }] }] } });
      log({ answered: JSON.stringify(reply.response) });
    } else if (step === "steers") {
      for (const steer of running.steers) out.delta("[" + steer + "]");
    } else if (step === "background") {
      background = value;
      write({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_agent", type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "tool_use", id: "call-agent", name: "Agent", input: { description: "Probe worker", prompt: "Probe", subagent_type: "explorer", run_in_background: true } }], stop_reason: null, usage } });
      write({ type: "system", subtype: "background_tasks_changed", tasks: [live] });
      write({ type: "system", subtype: "task_started", task_id: "agent-a", run_id: "run-1", tool_use_id: "call-agent", description: "Probe worker", subagent_type: "explorer", is_backgrounded: true, spawn_depth: 1, task_type: "local_agent", prompt: "Probe" });
      write({ type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "call-agent", content: "result" }] }, tool_use_result: { isAsync: true, status: "async_launched", agentId: "agent-a", description: "Probe worker" } });
    }
  }
  if (running.stopped) return;
  out.end();
  current = null;
  log({ completed: turnId });
  if (!background) return;
  log({ waits: background });
  await gate(background);
  write({ type: "system", subtype: "task_updated", task_id: "agent-a", run_id: "run-1", patch: { status: "completed" } });
  write({ type: "system", subtype: "task_notification", task_id: "agent-a", run_id: "run-1", tool_use_id: "call-agent", status: "completed", summary: "Done.", output_file: "" });
  write({ type: "system", subtype: "background_tasks_changed", tasks: [] });
  const own = begin();
  own.delta("the subagent ended");
  own.end();
}
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "control_response") return replies.get(message.response.request_id)?.(message.response);
  if (message.type === "control_request") {
    const response = message.request.subtype === "initialize" ? { commands: [], models: [{ value: ${JSON.stringify(CLAUDE_MODEL)}, displayName: "Claude", description: "Claude." }], account: {} } : {};
    write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } });
    if (message.request.subtype !== "interrupt" || !current) return;
    log({ interrupted: "claude" });
    current.stopped = true;
    current = null;
    return finish({ terminal_reason: "aborted_streaming" });
  }
  if (message.type !== "user") return;
  const content = message.message.content;
  const text = typeof content === "string" ? content : content.map((part) => part.text || "").join("\\n");
  if (current) {
    current.steers.push(text.split("\\n").filter(Boolean).at(-1));
    return log({ steer: text });
  }
  void turn(text);
}).on("close", () => process.exit(0));
`;

type Step =
  | ["delta" | "gate" | "tool" | "background", string]
  | ["call", string, DynamicRecord]
  | ["approval" | "steers" | "question" | "stray"];
const run = (...steps: Step[]) => `run:${Buffer.from(JSON.stringify(steps)).toString("base64url")}`;

// ---------------------------------------------------------------------------------------------------
// The host process: one app start. It runs one command of the test for each line of stdin.
// ---------------------------------------------------------------------------------------------------

async function hostProcess(folder: string, binary: string, provider: Provider): Promise<void> {
  const home = join(folder, "home");
  const userData = join(folder, "user-data");
  const resumeFile = join(userData, "agent-resume.json");
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { OpenBotDatabase } = await import("../src/backend/openbot-database");
  const { RunnerConnection } = await import("../src/backend/runner-client/runner-connection");
  const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");
  const { openProviderRunner } = await import("../src/backend/runner-client/provider-runner");
  const { openAgentResume, writeAgentResume } = await import("../src/main/agent-resume-file");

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

  const runner = await Effect.runPromise(
    openProviderRunner({
      environment: { POKEBOTS_RUNNER: provider },
      flags: process.env.TEST_RUNNER_FLAGS?.split(" "),
      dir: join(folder, "runner"),
      installRoot: join(folder, "installed"),
      build: "e2e",
      commands: [{ binary }],
    }),
  );
  assert.ok(runner, "The runner is on.");
  const database = new OpenBotDatabase(userData);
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
    credentials: { ...NO_PROVIDER_CREDENTIALS, providerRunner: runner },
  });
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
      await Effect.runPromise(runner.close());
      database.close();
    },
    quit: async () => {
      await runCauseEffect(agents.stop());
      await Effect.runPromise(runner.close());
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

interface State {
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

interface Entry {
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

async function until<T>(what: string, read: () => Promise<T> | T): Promise<Exclude<T, false | null | undefined>> {
  const deadline = Date.now() + DEADLINE_MS;
  for (;;) {
    const value = await read();
    // The falsy results mean "not yet".
    if (isDone(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}.`);
    await Bun.sleep(15);
  }
}

const startedPids = new Set<number>();
const gaps: number[] = [];

function alive(pid: number): boolean {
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

async function testCase(
  root: string,
  build: { binary: string; host: string },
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
  const runnerPid = (): number | null => {
    try {
      const value = JSON.parse(readFileSync(join(folder, "runner", "runner.json"), "utf8"));
      return isDynamicRecord(value) && isNumber(value.pid) ? value.pid : null;
    } catch {
      return null;
    }
  };

  const start = async () => {
    const child: ChildProcess = spawn(process.execPath, [build.host, "host", folder, build.binary, provider], {
      env: {
        ...process.env,
        HOME: home,
        CODEX_HOME: join(home, ".codex"),
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        ANTHROPIC_API_KEY: "",
        OPENBOT_CODEX_PATH: clis.codex,
        OPENBOT_CLAUDE_PATH: clis.claude,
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
    answer,
    finished,
    waits,
    interrupted,
    output,
  };
}

type Case = Awaited<ReturnType<typeof testCase>>;
type Host = Awaited<ReturnType<Case["start"]>>;
type Result = Record<string, number | string | boolean>;

/** The tokens that the database counts for all turns of the chat of the agent. */
const tokens = async (_test: Case, host: Host, agentId: string) => Number(await host.call("usage", { agentId }));

/** A turn that streams over `restarts` restarts. With none, it is the run to compare with. */
async function stream(test: Case, restarts: number): Promise<Result> {
  const parts = ["Héllo ", "wörld 🌍. ", "Third part. ", "Fourth part."] as const;
  const gates = ["a", "b", "c"];
  let host = await test.start();
  const agent = await host.create("Stream");
  await host.call("send", {
    agentId: agent,
    text: run(
      ["delta", parts[0]],
      ["gate", "a"],
      ["delta", parts[1]],
      ["gate", "b"],
      ["delta", parts[2]],
      ["gate", "c"],
      ["delta", parts[3]],
      ["gate", "end"],
    ),
  });
  let expected = parts[0];
  await test.answer(host, agent, expected);
  for (const [index, gate] of gates.entries()) {
    await test.waits(gate);
    if (index < restarts) {
      // The next part comes while no host is there.
      await host.restart(() => {});
      test.open(gate);
      host = await test.start();
    } else test.open(gate);
    expected += parts[index + 1] ?? "";
    await test.answer(host, agent, expected);
  }
  test.open("end");
  const state = await test.finished(host, agent);
  assert.equal(state.text.at(-1), expected);
  assert.equal(test.turns().length, 2, "No second turn/start.");
  const usage = await tokens(test, host, agent);
  await host.quit();
  assert.ok(usage > 0, "The usage is counted.");
  assertRecordGone(test.folder);
  assert.ok(!test.output.some((line) => line.includes(parts[0]) || line.includes("$map")), "No record in the log.");
  return {
    restarts,
    text: state.text.at(-1) ?? "",
    usage,
    interrupted: test.interrupted(state),
    lostCharacters: expected.length - (state.text.at(-1)?.length ?? 0),
  };
}

/** The turn ends while no host is there. */
async function endsInGap(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Gap");
  await host.call("send", { agentId: agent, text: run(["delta", "one "], ["gate", "a"], ["delta", "two"]) });
  await test.answer(host, agent, "one ");
  await test.waits("a");
  await host.restart();
  test.open("a");
  await until(
    "the end of the turn with no host",
    () => test.protocol().filter((entry) => entry.completed).length === 2,
  );
  host = await test.start();
  const state = await test.finished(host, agent);
  assert.equal(state.text.at(-1), "one two");
  assert.equal(test.turns().length, 2);
  const usage = await tokens(test, host, agent);
  await host.quit();
  return { usage, interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A restart while a tool call runs, before or after its effect. */
async function toolCall(test: Case, at: "before" | "after"): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Tool");
  if (at === "after") test.open("before-t");
  await host.call("send", { agentId: agent, text: run(["delta", "start "], ["tool", "t"], ["delta", "end"]) });
  await until("the tool", () => test.toolLog().includes(at === "before" ? "start t" : "effect t"));
  // Before the effect, the tool finishes while the old host stops. After it, the old host ends
  // with the call open, so the answer is lost and the next host must not run the tool again.
  await host.restart(() => {
    if (at !== "before") return;
    test.open("before-t");
    test.open("after-t");
  });
  host = await test.start();
  const result = await until("the tool result", () => test.protocol().find((entry) => entry.toolResult === "t"));
  const state = await test.finished(host, agent);
  const effects = test.toolLog().filter((line) => line === "effect t").length;
  assert.equal(effects, 1, "The effect happens one time.");
  assert.equal(test.toolLog().filter((line) => line === "start t").length, 1);
  assert.equal(result.result?.success, at === "before", JSON.stringify(result.result));
  if (at === "after") assert.match(result.result?.contentItems?.[0]?.text ?? "", /result is unknown/u);
  assert.equal(state.text.at(-1), "start end");
  assert.equal(test.turns().length, 2);
  await host.quit();
  return { effects, interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A restart while an approval waits for the person. */
async function openApproval(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Approval");
  await host.call("send", { agentId: agent, text: run(["delta", "ask "], ["approval"], ["delta", "done"]) });
  await until("the card", async () => (await host.state(agent)).approvals.length === 1);
  await host.restart();
  host = await test.start();
  const [requestId] = await until("the card again", async () => {
    const { approvals } = await host.state(agent);
    return approvals.length > 0 && approvals;
  });
  await host.call("approve", { requestId: requestId ?? "" });
  const state = await test.finished(host, agent);
  assert.equal(state.approvals.length, 1, "One card.");
  const decisions = test.protocol().filter((entry) => entry.decision);
  assert.deepEqual(
    decisions.map((entry) => entry.decision),
    ["accept"],
    "One answer.",
  );
  assert.equal(state.text.at(-1), "ask done");
  await host.quit();
  return { cards: state.approvals.length, interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A restart while a card waits for the person: one card, one answer, and the tool is not refused. */
async function openCard(test: Case, kind: "question" | "vault" | "takeover"): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Card");
  if (kind === "takeover") {
    const { threadId } = await host.state(agent);
    writeFileSync(
      join(test.folder, "tabs.json"),
      JSON.stringify([{ id: "t", ownerAgentId: agent, ownerThreadId: threadId, url: "https://example.com" }]),
    );
  }
  const step: Step =
    kind === "question"
      ? ["question"]
      : kind === "vault"
        ? ["call", "request_vault_item", { kind: "login", title: "A login" }]
        : ["call", "request_takeover", { tabId: "t" }];
  await host.call("send", { agentId: agent, text: run(["delta", "ask "], step, ["delta", "done"]) });
  const cards = (state: State) =>
    kind === "question" ? state.questions : kind === "vault" ? state.blocks : state.takeovers;
  await until("the card", async () => cards(await host.state(agent)).length === 1);
  await host.restart();
  host = await test.start();
  const [requestId = ""] = await until("the card again", async () => {
    const open = cards(await host.state(agent));
    return open.length > 0 && open;
  });
  if (kind === "takeover") await host.call("takeover", { requestId: String(requestId) });
  else
    await host.call("respond", {
      requestId: String(requestId),
      answers: JSON.stringify(kind === "question" ? { [await questionId(test)]: ["Blue"] } : {}),
    });
  const state = await test.finished(host, agent);
  assert.equal(cards(state).length, 1, "One card.");
  const results = test.protocol().filter((entry) => entry.answered || entry.toolResult);
  assert.equal(results.length, 1, "One answer.");
  if (kind === "question") assert.match(results[0]?.answered ?? "", /Blue/u);
  else assert.equal(results[0]?.result?.success, true, JSON.stringify(results[0]?.result));
  assert.ok(state.text.includes("ask done"), JSON.stringify(state.text));
  await host.quit();
  return { cards: cards(state).length, interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** The id of the only question of the fake CLI: Claude's SDK form names it by its text. */
const questionId = async (test: Case) => (test.provider === "codex" ? "color" : "question-0");

/** A tool ends while the old host stops, and the socket loses its answer: the next host has it. */
async function lostAnswer(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Lost");
  await host.call("send", { agentId: agent, text: run(["delta", "start "], ["tool", "t"], ["delta", "end"]) });
  await until("the tool", () => test.toolLog().includes("start t"));
  await host.call("loseAnswers");
  await host.restart(() => {
    test.open("before-t");
    test.open("after-t");
  });
  host = await test.start();
  const result = await until("the tool result", () => test.protocol().find((entry) => entry.toolResult === "t"));
  const state = await test.finished(host, agent);
  assert.equal(test.toolLog().filter((line) => line === "effect t").length, 1);
  assert.equal(result.result?.success, true, JSON.stringify(result.result));
  assert.equal(state.text.at(-1), "start end");
  await host.quit();
  return { effects: 1, interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A turn in a channel. */
async function channelTurn(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Member");
  await host.call("channel", {
    agentId: agent,
    channelId: "room",
    text: run(["delta", "in the "], ["gate", "a"], ["delta", "room"]),
  });
  await test.waits("a");
  await host.restart();
  test.open("a");
  host = await test.start();
  const channel = await until("the end of the channel task", async () => {
    const value = await host.call("channelState", { channelId: "room" });
    return isDynamicRecord(value) && Array.isArray(value.tasks) && value.tasks.includes("completed") && value;
  });
  assert.ok(Array.isArray(channel.text) && channel.text.includes("in the room"), JSON.stringify(channel.text));
  assert.equal(test.turns().filter((entry) => entry.text?.includes("run:")).length, 1, "No second turn/start.");
  await host.quit();
  return { interrupted: 0, lostCharacters: 0 };
}

/** A background subagent of Claude runs after its turn, over the restart, and then wakes the agent. */
async function backgroundSubagent(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Background");
  await host.call("send", { agentId: agent, text: run(["background", "sub"], ["delta", "started"]) });
  await test.waits("sub");
  await until("the background work", async () => {
    const value = await host.state(agent);
    return value.activeTurnId === null && value.backgroundWork > 0;
  });
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  host = await test.start();
  assert.ok(alive(cli), "The CLI with the subagent stays.");
  await until("the background work again", async () => (await host.state(agent)).backgroundWork > 0);
  test.open("sub");
  const state = await test.answer(host, agent, "the subagent ended");
  await until("no background work", async () => (await host.state(agent)).backgroundWork === 0);
  await host.quit();
  return { interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A turn of the runner that no chat knows is stopped by the next host. */
async function strayTurn(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Stray");
  await host.call("send", {
    agentId: agent,
    text: run(["stray"], ["delta", "mine "], ["gate", "a"], ["delta", "end"]),
  });
  await test.answer(host, agent, "mine ");
  await host.restart();
  host = await test.start();
  await until("the stop of the stray turn", () => test.protocol().some((entry) => entry.interrupted === "stray-turn"));
  test.open("a");
  const state = await test.finished(host, agent);
  assert.equal(state.text.at(-1), "mine end");
  await host.quit();
  return { interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A turn that passed the size limit cannot be sent again, so the update resume continues it. */
async function notReplayable(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Large");
  await host.call("send", {
    agentId: agent,
    text: run(["delta", "before "], ["gate", "a"], ["delta", "x".repeat(40_000)], ["delta", "tail"], ["gate", "end"]),
  });
  await test.answer(host, agent, "before ");
  await test.waits("a");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  test.open("a");
  await test.waits("end");
  host = await test.start();
  await until("the continuation turn", () => test.turns().length === 3);
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  await host.quit();
  return { resumed: true, interrupted: test.interrupted(state) };
}

/** A message that waits in the queue, and a steer that the turn did not take yet. */
async function queueAndSteer(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Queue");
  await host.call("send", { agentId: agent, text: run(["delta", "work "], ["gate", "a"], ["steers"]) });
  await test.answer(host, agent, "work ");
  const { activeTurnId } = await host.state(agent);
  await host.call("send", { agentId: agent, text: "go left" });
  const queued = (await host.state(agent)).queue.filter((entry) => entry.status === "queued");
  await host.call("steer", {
    agentId: agent,
    deliveryId: queued[0]?.id ?? "",
    expectedTurnId: activeTurnId ?? "",
  });
  await host.call("send", { agentId: agent, text: run(["delta", "queued answer"]) });
  await host.restart();
  host = await test.start();
  test.open("a");
  const state = await until("both answers", async () => {
    const value = await host.state(agent);
    return value.text.at(-1) === "queued answer" && value.activeTurnId === null && value;
  });
  assert.equal(state.text.at(-2), "work [go left]", JSON.stringify(state.text));
  assert.equal(test.protocol().filter((entry) => entry.steer).length, 1, "One steer.");
  assert.equal(test.turns().length, 3, "The queued message runs one time.");
  await host.quit();
  return { interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** Two agents and one side thread run turns at the same time. */
async function parallelTurns(test: Case): Promise<Result> {
  let host = await test.start();
  const first = await host.create("First");
  const second = await host.create("Second");
  const script = (name: string) =>
    run(["delta", `${name} `], ["gate", "a"], ["delta", `${name} again`], ["gate", "end"]);
  await host.call("send", { agentId: first, text: script("first") });
  await host.call("send", { agentId: second, text: script("second") });
  const task = await host.call("task", { agentId: first, text: script("side") });
  assert.ok(isDynamicRecord(task) && isString(task.threadId), "The side thread.");
  const chats = [
    [first, "", "first"],
    [second, "", "second"],
    [first, task.threadId, "side"],
  ] as const;
  for (const [agent, thread, name] of chats) await test.answer(host, agent, `${name} `, thread);
  await host.restart();
  host = await test.start();
  test.open("a");
  for (const [agent, thread, name] of chats) await test.answer(host, agent, `${name} ${name} again`, thread);
  test.open("end");
  for (const [agent, thread] of chats)
    await until("an idle chat", async () => (await host.state(agent, thread)).activeTurnId === null);
  const states = await Promise.all(chats.map(([agent, thread]) => host.state(agent, thread)));
  // The side thread also asks the provider for its title, in a turn of its own.
  const scripted = test
    .turns()
    .filter((entry) =>
      test.provider === "codex"
        ? entry.text?.startsWith("run:")
        : entry.text?.includes("run:") && !entry.text.startsWith("Write a concise"),
    );
  assert.equal(scripted.length, 3, "No second turn/start.");
  await host.quit();
  return {
    turns: 3,
    interrupted: states.reduce((sum, state) => sum + test.interrupted(state), 0),
    lostCharacters: 0,
  };
}

/** A host that is killed wrote no record: the turn is cut, as today. */
async function killedHost(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Killed");
  await host.call("send", { agentId: agent, text: run(["delta", "before "], ["gate", "a"], ["delta", "after"]) });
  await test.answer(host, agent, "before ");
  const cli = test.turns().at(-1)?.pid ?? 0;
  const oldRunner = test.runnerPid();
  await host.kill();
  host = await test.start();
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  assert.equal(oldRunner !== null && alive(oldRunner), false, "The old runner ended.");
  assert.ok(test.interrupted(state) > 0, "The turn is interrupted.");
  assert.equal(test.turns().length, 2, "No second turn/start.");
  await host.quit();
  return { stoppedAsToday: true };
}

/** The runner dies between the two hosts: the update resume runs. */
async function killedRunner(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Runner");
  await host.call("send", { agentId: agent, text: run(["delta", "before "], ["gate", "a"], ["delta", "after"]) });
  await test.answer(host, agent, "before ");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  const pid = test.runnerPid();
  assert.ok(pid, "The runner stayed.");
  process.kill(pid, "SIGKILL");
  host = await test.start();
  await until("the continuation turn", () => test.turns().length === 3);
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  assert.equal(state.text.at(-1), "ok");
  await host.quit();
  return { resumed: true };
}

/** The rows of the record of a restart, in the database of a stopped or running app. */
function handoffRows(folder: string): number {
  const database = new Database(join(folder, "user-data", "openbot.db"));
  try {
    const row = database
      .query(
        `SELECT
           (SELECT count(*) FROM orchestration_events WHERE aggregate_type = 'runner-handoff') +
           (SELECT count(*) FROM orchestration_command_receipts WHERE command_id = 'runner-handoff') AS total`,
      )
      .get();
    return isDynamicRecord(row) && isNumber(row.total) ? row.total : -1;
  } finally {
    database.close();
  }
}

/** After the app quit: no row, and the text of the record is in no file of its data. */
function assertRecordGone(folder: string): void {
  assert.equal(handoffRows(folder), 0, "No row of the record.");
  const userData = join(folder, "user-data");
  for (const name of readdirSync(userData).filter((file) => file.startsWith("openbot.db")))
    assert.equal(readFileSync(join(userData, name)).includes("$map"), false, `The record stays in ${name}.`);
}

/** Changes a turn in the record, as an app with another shape would have written it. */
function changeRecord(folder: string, change: (turn: DynamicRecord) => void): void {
  const database = new Database(join(folder, "user-data", "openbot.db"));
  try {
    const row = database
      .query("SELECT result_json FROM orchestration_command_receipts WHERE command_id = 'runner-handoff'")
      .get();
    assert.ok(isDynamicRecord(row) && isString(row.result_json), "The record is there.");
    const record = JSON.parse(row.result_json);
    const turns = JSON.parse(record.sessions[0].turns);
    change(turns.running.$map[0][1]);
    record.sessions[0].turns = JSON.stringify(turns);
    database
      .query("UPDATE orchestration_command_receipts SET result_json = ? WHERE command_id = 'runner-handoff'")
      .run(JSON.stringify(record));
  } finally {
    database.close();
  }
}

/** A record that does not fit is refused: the CLI ends, then the update resume continues the turn. */
async function refusedRecord(test: Case, change: (turn: DynamicRecord) => void): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Refused");
  await host.call("send", { agentId: agent, text: run(["delta", "before "], ["gate", "a"], ["delta", "after"]) });
  await test.answer(host, agent, "before ");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  changeRecord(test.folder, change);
  host = await test.start();
  await until("the continuation turn", () => test.turns().length === 3);
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  assert.equal(state.text.at(-1), "ok");
  await host.quit();
  assertRecordGone(test.folder);
  return { refused: true };
}

async function main(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pokebots-runner-restart-"));
  const clis = { codex: join(root, "codex"), claude: join(root, "claude") };
  const binary = join(root, "pokebots-runner");
  const started = performance.now();
  // One bundle for all hosts: each would else compile the whole service again at its start.
  const host = join(OUT, "host.js");
  const report: { cases: Record<string, Result | string>; seconds?: number; gapMs?: number[]; totals?: Result } = {
    cases: {},
  };
  const cases: Case[] = [];
  try {
    await writeFile(clis.codex, FAKE_CODEX);
    await writeFile(clis.claude, FAKE_CLAUDE);
    for (const cli of Object.values(clis)) await chmod(cli, 0o755);
    execFileSync(
      process.execPath,
      ["build", resolve(import.meta.dirname, "pokebots-runner.ts"), "--compile", "--outfile", binary],
      { stdio: "pipe" },
    );
    execFileSync(process.execPath, ["build", import.meta.filename, "--target=bun", "--outfile", host], {
      stdio: "pipe",
    });
    const both: Record<string, (test: Case) => Promise<Result>> = {
      "stream with no restart": (test) => stream(test, 0),
      "stream over one restart": (test) => stream(test, 1),
      "stream over three restarts": (test) => stream(test, 3),
      "turn that ends with no host": endsInGap,
      "tool call before its effect": (test) => toolCall(test, "before"),
      "tool call after its effect": (test) => toolCall(test, "after"),
      "answer that the socket loses": lostAnswer,
      "open question": (test) => openCard(test, "question"),
      "open vault request": (test) => openCard(test, "vault"),
      "open browser takeover": (test) => openCard(test, "takeover"),
      "queued message and steer": queueAndSteer,
      "two turns and a side thread": parallelTurns,
      "channel turn": channelTurn,
      "killed host": killedHost,
      "killed runner": killedRunner,
      "turn that cannot be sent again": notReplayable,
    };
    const scenarios: [string, Provider, (test: Case) => Promise<Result>][] = [
      ...(["codex", "claude"] as const).flatMap((provider) =>
        Object.entries(both).map(([name, scenario]): [string, Provider, typeof scenario] => [
          `${provider}: ${name}`,
          provider,
          scenario,
        ]),
      ),
      ["codex: open approval", "codex", openApproval],
      ["codex: turn that no chat knows", "codex", strayTurn],
      [
        "codex: record with a missing field",
        "codex",
        (test) => refusedRecord(test, (turn) => Reflect.deleteProperty(turn, "unprompted")),
      ],
      [
        "codex: record with an extra field",
        "codex",
        (test) => refusedRecord(test, (turn) => Object.assign(turn, { extra: true })),
      ],
      [
        "codex: record with a wrong type",
        "codex",
        (test) => refusedRecord(test, (turn) => Object.assign(turn, { startedAt: "now" })),
      ],
      ["claude: background subagent", "claude", backgroundSubagent],
    ];
    const only = process.argv[2];
    const waiting = scenarios.filter(([name]) => !only || name.includes(only));
    const work = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const [name, provider, scenario] = next;
        const flags = name.endsWith("cannot be sent again") ? "--turn-limit-bytes=20000" : "";
        const test = await testCase(root, { binary, host }, clis, name.replaceAll(/[: ]+/gu, "-"), provider, flags);
        cases.push(test);
        try {
          report.cases[name] = await scenario(test);
        } catch (error) {
          report.cases[name] = `FAILED: ${String(error instanceof Error ? error.stack : error)}`;
          writeFileSync(
            join(OUT, `${name.replaceAll(/[: ]+/gu, "-")}.log`),
            [...test.output, ...test.protocol().map((entry) => JSON.stringify(entry))].join("\n"),
          );
          process.stderr.write(
            `--- ${name}\n${report.cases[name]}\n${test.output.slice(-25).join("\n")}\n${JSON.stringify(test.protocol().slice(-8))}`,
          );
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    const results = Object.values(report.cases);
    assert.ok(!results.some((result) => typeof result === "string"), "A case failed.");
    const plain = report.cases["stream with no restart"];
    for (const name of ["stream over one restart", "stream over three restarts"]) {
      const restarted = report.cases[name];
      if (!isDynamicRecord(plain) || !isDynamicRecord(restarted)) continue;
      assert.equal(restarted.text, plain.text, "The text is the same as with no restart.");
      assert.equal(restarted.usage, plain.usage, "The usage counts one time.");
    }
    const sum = (key: string) =>
      results.reduce<number>((total, result) => total + (isDynamicRecord(result) ? Number(result[key] ?? 0) : 0), 0);
    report.totals = { interrupted: sum("interrupted"), lostCharacters: sum("lostCharacters") };
    assert.deepEqual(report.totals, { interrupted: 0, lostCharacters: 0 });
  } finally {
    report.seconds = Math.round((performance.now() - started) / 100) / 10;
    report.gapMs = gaps;
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    // Only the processes that this test started: its hosts, and the runners and CLIs of its folders.
    for (const test of cases) {
      const pids = [test.runnerPid(), ...test.protocol().map((entry) => entry.pid)];
      for (const pid of pids) if (pid !== null && alive(pid)) startedPids.add(pid);
    }
    for (const pid of startedPids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It ended.
      }
    }
    await rm(root, { recursive: true, force: true });
    await rm(host, { force: true });
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[2] === "host")
  await hostProcess(process.argv[3] ?? "", process.argv[4] ?? "", process.argv[5] === "claude" ? "claude" : "codex");
else {
  await main();
  process.exit(0);
}
