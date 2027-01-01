// Checks the cards of Claude subagents that `SendMessage` resumes. Runs the real agent service,
// database and `ClaudeAgentClient` on a temporary profile. The Claude Agent SDK connects to a stand-in
// `claude` executable, which sends the frames that this check writes for it. The frames have the shapes
// of the real CLI (2.1.322): a resumed run keeps its `task_id`, gets a new `run_id`, names the
// `SendMessage` call in `task_started` and `task_notification`, and keeps the first `Agent` call in the
// `parent_tool_use_id` of its messages, with the agent in `agent_id`.
// `bun run test:claude-subagent-resume`. Writes .openbot-build/claude-subagent-resume-e2e/report.json.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type ConversationSubagent, defaultProviderModel } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import type { ClaudeCliInfo } from "../src/backend/cli";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import type { ReadProviderHistory } from "../src/backend/provider-history";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-subagent-resume-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-subagent-resume-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const scripts = join(root, "turns");
const pushes = join(root, "push");
const sessionLog = join(root, "session.txt");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");

// Before the service modules load: the stores and the CLI search read these.
process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
for (const folder of [home, scripts, pushes]) mkdirSync(folder, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");

// The stand-in for the Claude CLI. A message with `[[name]]` sends the frames of `turns/name.json` as
// its turn. A file in `push/` sends its frames when no message asked for them, in file name order.
const STAND_IN_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("2.1.322 (Claude Code)\\n");
  process.exit(0);
}
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return null;
  return args[index] === name ? (args[index + 1] ?? null) : args[index].slice(name.length + 1);
};
const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const write = (message) =>
  process.stdout.write(JSON.stringify({ session_id: sessionId, uuid: randomUUID(), ...message }) + "\\n");
const result = () =>
  write({ type: "result", subtype: "success", is_error: false, result: "Done.", duration_ms: 1, duration_api_ms: 1,
    num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, permission_denials: [] });
const answer = () =>
  write({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_" + randomUUID(), type: "message",
    role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "text", text: "Done." }],
    stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
const send = (frames) => {
  for (const frame of frames) {
    if (frame.type === "answer") answer();
    else if (frame.type === "turn-end") result();
    else write(frame);
  }
};
setInterval(() => {
  for (const name of fs.readdirSync(${JSON.stringify(pushes)}).filter((file) => file.endsWith(".json")).sort()) {
    const path = ${JSON.stringify(pushes)} + "/" + name;
    const frames = JSON.parse(fs.readFileSync(path, "utf8"));
    fs.rmSync(path);
    send(frames);
  }
}, 20).unref();
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf("\\n");
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.type === "control_request") {
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
      continue;
    }
    if (message.type !== "user") continue;
    fs.writeFileSync(${JSON.stringify(sessionLog)}, sessionId);
    const name = /\\[\\[([a-z0-9-]+)\\]\\]/.exec(line)?.[1];
    const path = ${JSON.stringify(scripts)} + "/" + name + ".json";
    if (name && fs.existsSync(path)) {
      const frames = JSON.parse(fs.readFileSync(path, "utf8"));
      fs.rmSync(path);
      send(frames);
    }
    answer();
    result();
  }
});
process.stdin.on("end", () => process.exit(0));
`;

// The frames, with the key names of the real CLI.
type Frame = DynamicRecord;
const toolCall = (id: string, name: string, input: Frame): Frame => ({
  type: "assistant",
  parent_tool_use_id: null,
  message: {
    id: `msg_${id}`,
    type: "message",
    role: "assistant",
    model: CLAUDE_MODEL,
    content: [{ type: "tool_use", id, name, input }],
    stop_reason: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  },
});
const toolResult = (id: string, result: Frame, isError = false): Frame => ({
  type: "user",
  parent_tool_use_id: null,
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: id, content: "result", ...(isError ? { is_error: true } : {}) }],
  },
  tool_use_result: result,
});
const level = (...tasks: Frame[]): Frame => ({ type: "system", subtype: "background_tasks_changed", tasks });
const liveAgent = (agentId: string, run: string): Frame => ({
  task_id: agentId,
  run_id: run,
  task_type: "local_agent",
  subagent_type: "explorer",
  description: "Probe worker",
});
const started = (agentId: string, run: string, call: string, description = "Probe worker"): Frame => ({
  type: "system",
  subtype: "task_started",
  task_id: agentId,
  run_id: run,
  tool_use_id: call,
  description,
  subagent_type: "explorer",
  is_backgrounded: true,
  spawn_depth: 1,
  task_type: "local_agent",
  prompt: `Prompt of ${run}`,
});
const notification = (agentId: string, run: string, call: string, status: string, summary: string): Frame => ({
  type: "system",
  subtype: "task_notification",
  task_id: agentId,
  run_id: run,
  tool_use_id: call,
  status,
  summary,
  output_file: "",
});
/** A step of the agent. The CLI names the call of its first run for every run. */
const step = (agentId: string, firstCall: string, text: string): Frame => ({
  type: "assistant",
  parent_tool_use_id: firstCall,
  agent_id: agentId,
  message: {
    id: `msg_${agentId}_${text}`,
    type: "message",
    role: "assistant",
    content: [{ type: "text", text }],
  },
});
const resumed = (agentId: string): Frame => ({
  success: true,
  message: `Resuming agent ${agentId}`,
  resumedAgentId: agentId,
  revivedAgentId: agentId,
});
const sendCall = (call: string, to: string, summary = "Continue the work"): Frame =>
  toolCall(call, "SendMessage", { to, summary, message: `Message of ${call}` });
/** The frames of a resumption, in the order of the real CLI. */
const resumption = (agentId: string, run: string, call: string): Frame[] => [
  sendCall(call, agentId),
  level(liveAgent(agentId, run)),
  started(agentId, run, call),
  toolResult(call, resumed(agentId)),
];
const spawn = (agentId: string, run: string, call: string): Frame[] => [
  toolCall(call, "Agent", {
    description: "Probe worker",
    prompt: "Probe.",
    subagent_type: "explorer",
    run_in_background: true,
  }),
  level(liveAgent(agentId, run)),
  started(agentId, run, call),
  toolResult(call, { isAsync: true, status: "async_launched", agentId, description: "Probe worker" }),
];
/** An end with no turn running, and the turn that the CLI then starts to answer it. */
const ended = (agentId: string, run: string, call: string, status: string, summary: string): Frame[] => [
  { type: "system", subtype: "task_updated", task_id: agentId, run_id: run, patch: { status } },
  notification(agentId, run, call, status, summary),
  level(),
  { type: "answer" },
  { type: "turn-end" },
];

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

/** Each `turn/started` of the client, with the turns that it continues. */
const turnsStarted: { turnId: string; continues: unknown }[] = [];
/** The real Claude client. Only the account, usage and model reads are answered here. */
class ClaudeStandIn extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "claude";
  readonly contextCompaction = "native";
  readonly real: InstanceType<typeof ClaudeAgentClient>;
  readonly readHistory: ReadProviderHistory;

  constructor(cli: ClaudeCliInfo) {
    super();
    this.real = new ClaudeAgentClient(cli);
    this.readHistory = this.real.readHistory;
    this.real.on("notification", (event) => {
      const turnId = isDynamicRecord(event.params) && isDynamicRecord(event.params.turn) ? event.params.turn.id : null;
      if (event.method === "turn/started" && typeof turnId === "string" && isDynamicRecord(event.params))
        turnsStarted.push({ turnId, continues: event.params.continues });
      this.emit("notification", event);
    });
    this.real.on("request", (request) => this.emit("request", request));
    this.real.on("diagnostic", (message) => this.emit("diagnostic", message));
    this.real.on("exit", (error) => this.emit("exit", error));
  }

  get running(): boolean {
    return this.real.running;
  }

  start(): void {
    this.real.start();
  }

  stop() {
    return this.real.stop();
  }

  canReleaseProcess = () => this.real.canReleaseProcess();

  releaseThread(externalThreadId: string, resumes?: boolean) {
    return this.real.releaseThread(externalThreadId, resumes);
  }

  holdsBackgroundWork(externalThreadId: string) {
    return this.real.holdsBackgroundWork(externalThreadId);
  }

  runningBackgroundWork(externalThreadId: string) {
    return this.real.runningBackgroundWork(externalThreadId);
  }

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    if (!this.real.running) return this.real.request(method, params, decoder, timeoutMs);
    switch (method) {
      case "account/read":
        return providerSync(() => decoder({ account: { type: "claude", email: "claude@example.com" } }));
      case "account/rateLimits/read":
        return providerSync(() => decoder({ rateLimits: null, rateLimitsByLimitId: null }));
      case "model/list":
        return providerSync(() => decoder({ data: [{ model: CLAUDE_MODEL, displayName: "Claude" }] }));
      default:
        return this.real.request(method, params, decoder, timeoutMs);
    }
  }

  notify(): void {
    this.real.notify();
  }

  respond(id: RequestId, result: unknown): void {
    this.real.respond(id, result);
  }

  respondError(id: RequestId, error: Parameters<AgentClient["respondError"]>[1]): void {
    this.real.respondError(id, error);
  }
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

function service() {
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const clients: ClaudeStandIn[] = [];
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    clientFactory: (_provider, cli) => {
      const client = new ClaudeStandIn(cli);
      clients.push(client);
      return client;
    },
  });
  return { database, mailbox, clients, agents };
}

async function waitFor<T>(label: string, read: () => Promise<T | null | undefined | false>): Promise<T> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

const report: { steps: string[]; passed: boolean; cards?: ConversationSubagent[]; error?: string } = {
  steps: [],
  passed: false,
};

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
let app = service();
let agentId = "";
let sequence = 0;

/** The cards of the chat, oldest turn first. */
async function cards(): Promise<(ConversationSubagent & { turnId: string })[]> {
  const conversation = await runCauseEffect(app.agents.readConversation(agentId));
  return conversation.messages.flatMap((message) =>
    (message.subagents ?? []).map((card) => ({ ...card, turnId: message.turnId ?? "" })),
  );
}
const card = async (id: string) => (await cards()).find((candidate) => candidate.id === id);
const cardIn = (id: string, status: ConversationSubagent["status"]) =>
  waitFor(`card ${id} to be ${status}`, async () => {
    const found = await card(id);
    return found?.status === status ? found : null;
  });
const session = () => readFileSync(sessionLog, "utf8");
const client = () => {
  const found = app.clients.at(-1);
  assert.ok(found, "The service made no Claude client.");
  return found;
};
const work = () => client().runningBackgroundWork(session());
const atWork = () => (app.agents.getRuntimeSnapshot().subagentTurns ?? []).some((turn) => turn.agentId === agentId);

/** Sends a message whose turn has these frames, and waits until that turn ends. */
async function turn(frames: Frame[]): Promise<void> {
  const name = `turn-${++sequence}`;
  await writeFile(join(scripts, `${name}.json`), JSON.stringify(frames));
  const receipt = await runCauseEffect(app.agents.sendMessage({ agentId, text: `Run [[${name}]]` }));
  const id = receipt.deliveries[0]?.id;
  assert.ok(id, "No delivery for the message.");
  await waitFor(`${name} to end`, async () => app.mailbox.getDelivery(id)?.delivery.status === "completed");
}
/** Frames that the CLI sends with no message. */
async function push(frames: Frame[]): Promise<void> {
  const name = String(++sequence).padStart(4, "0");
  await writeFile(join(pushes, `${name}.json`), JSON.stringify(frames));
}
const passed = (name: string) => report.steps.push(name);

try {
  await runCauseEffect(app.agents.initialize());
  const agent = await runCauseEffect(
    app.agents.createAgent({
      name: "Subagent resume",
      description: "Checks the cards of resumed subagents.",
      avatarSeed: "subagent-resume",
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  agentId = agent.id;
  await waitFor("the first turn", async () =>
    app.agents.listQueue(agentId).deliveries.every((one) => one.status === "completed"),
  );

  await turn(spawn("agent-a", "run-1", "call-agent"));
  await push(ended("agent-a", "run-1", "call-agent", "stopped", "Stopped by the agent."));
  const first = await cardIn("call-agent", "stopped");
  passed("first run stopped");

  await turn(resumption("agent-a", "run-2", "call-send-1"));
  const second = await card("call-send-1");
  assert.ok(second, "A resumed subagent has no card.");
  assert.equal(second.status, "running");
  assert.equal(second.title, "Probe worker");
  assert.equal(second.agentType, "explorer");
  assert.equal(second.background, true);
  assert.notEqual(second.turnId, first.turnId, "The card is in the turn that resumed it.");
  assert.equal((await card("call-agent"))?.status, "stopped", "The old card keeps its end.");
  assert.ok(atWork(), "The resumed worker counts as work.");
  assert.equal(await runCauseEffect(client().holdsBackgroundWork(session())), true);
  assert.deepEqual(work(), [{ kind: "subagent", taskId: "agent-a", toolUseId: "call-send-1", title: "Probe worker" }]);
  passed("resume shows a running card");

  // A message to a worker that runs is queued, an unknown id fails, and neither makes a card.
  await turn([
    sendCall("call-queued", "agent-a"),
    toolResult("call-queued", { success: true, message: "Message queued for delivery to agent-a." }),
    sendCall("call-unknown", "nobody"),
    toolResult("call-unknown", { success: false, message: "No agent named 'nobody' is reachable." }),
    sendCall("call-error", "nobody"),
    toolResult("call-error", { success: false, message: "Refused." }, true),
  ]);
  assert.deepEqual(
    (await cards()).map((one) => one.id),
    ["call-agent", "call-send-1"],
  );
  passed("running worker, unknown id and error result make no card");

  const before = turnsStarted.length;
  await push([
    step("agent-a", "call-agent", "Working again."),
    // A late frame of the first run.
    notification("agent-a", "run-1", "call-agent", "failed", "Late."),
    ...ended("agent-a", "run-2", "call-send-1", "completed", "Second report."),
    notification("agent-a", "run-2", "call-send-1", "failed", "Repeated."),
  ]);
  const done = await cardIn("call-send-1", "completed");
  assert.deepEqual(
    done.steps.map((one) => one.text),
    ["Working again.", "Second report."],
  );
  await waitFor("the CLI's own turn", async () => turnsStarted.length > before);
  assert.deepEqual(turnsStarted.at(-1)?.continues, [done.turnId], "The CLI's turn continues the resuming turn.");
  assert.equal((await card("call-agent"))?.status, "stopped");
  await waitFor("no work", async () => !atWork() && work().length === 0);
  passed("completion reports, and late and repeated ends change nothing");

  await turn(resumption("agent-a", "run-3", "call-send-2"));
  await push(ended("agent-a", "run-3", "call-send-2", "failed", "The worker failed."));
  assert.equal((await cardIn("call-send-2", "failed")).error, "The worker failed.");
  passed("second resume fails");

  // The result alone confirms, and the end comes before the result.
  await turn([sendCall("call-send-3", "agent-a"), toolResult("call-send-3", resumed("agent-a"))]);
  assert.equal((await card("call-send-3"))?.title, "Probe worker");
  await push([
    notification("agent-a", "run-4", "call-send-3", "completed", "Fourth report."),
    { type: "answer" },
    { type: "turn-end" },
  ]);
  await cardIn("call-send-3", "completed");
  await turn([
    sendCall("call-send-4", "agent-a"),
    notification("agent-a", "run-5", "call-send-4", "completed", "Fifth report."),
    toolResult("call-send-4", resumed("agent-a")),
  ]);
  assert.equal((await card("call-send-4"))?.status, "completed");
  passed("third resume, in each order of confirmation and end");

  // An error result after the CLI started the run fails the card.
  await turn([
    sendCall("call-send-5", "agent-a"),
    started("agent-a", "run-6", "call-send-5"),
    toolResult("call-send-5", { success: false, message: "Refused after the start." }, true),
  ]);
  assert.equal((await card("call-send-5"))?.status, "failed");
  passed("error result fails the started card");

  // A restart of the service, then a resume: the CLI keeps the title of the first run.
  await runCauseEffect(app.agents.stop());
  app.database.close();
  app = service();
  await runCauseEffect(app.agents.initialize());
  await turn(resumption("agent-a", "run-7", "call-send-6"));
  assert.equal((await card("call-send-6"))?.title, "Probe worker");
  assert.equal((await card("call-send-6"))?.agentType, "explorer");
  await push([
    step("agent-a", "call-agent", "After the restart."),
    ...ended("agent-a", "run-7", "call-send-6", "completed", "Seventh report."),
  ]);
  assert.deepEqual(
    (await cardIn("call-send-6", "completed")).steps.map((one) => one.text),
    ["After the restart.", "Seventh report."],
  );
  passed("restart keeps the title and takes the steps");

  // An agent with no known first run takes the summary of the message.
  await turn([
    sendCall("call-send-7", "agent-b", "Check the logs"),
    started("agent-b", "run-8", "call-send-7", "(resumed)"),
    toolResult("call-send-7", resumed("agent-b")),
    level(
      liveAgent("agent-b", "run-8"),
      { task_id: "shell-1", task_type: "local_bash", description: "Run the server" },
      { task_id: "watch-1", task_type: "local_bash", description: "Watcher", ambient: true },
    ),
  ]);
  assert.equal((await card("call-send-7"))?.title, "Check the logs");
  assert.deepEqual(work(), [
    { kind: "subagent", taskId: "agent-b", toolUseId: "call-send-7", title: "Check the logs" },
    { kind: "command", taskId: "shell-1", toolUseId: null, title: "Run the server" },
  ]);
  passed("unknown first run and the list of background work");

  await runCauseEffect(client().releaseThread(session(), true));
  const closed = await cardIn("call-send-7", "stopped");
  assert.equal(closed.error, "The Claude process ended before this subagent finished.");
  assert.deepEqual(work(), []);
  assert.equal((await card("call-send-6"))?.status, "completed");
  await waitFor("no work", async () => !atWork());
  passed("close of the runtime stops the card once");

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  if (!report.passed) report.cards = await cards().catch(() => []);
  await runCauseEffect(app.agents.stop()).catch(() => {});
  app.database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
