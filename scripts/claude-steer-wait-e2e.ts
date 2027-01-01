// Checks a message that is steered into a Claude turn while a long step runs, and the action that ends
// the step so that Claude reads the message now. Runs the real agent service on a temporary profile, with
// the busy-message mode "steer". Claude is the real `ClaudeAgentClient`, which the Claude Agent SDK
// connects to a stand-in `claude` executable. Like the real CLI (2.1.309 and 2.1.358), the stand-in keeps
// a message that arrives during a tool call, reports it with `command_lifecycle`, names it in the receipt
// of an interrupt, and then runs it in a turn of its own. Each chat checks one case:
// - the step ends by itself: the wait shows and ends, and one turn answers both messages;
// - "Send now" with two waiting messages, in the agent's own chat and in a side thread;
// - "Send now" on an older CLI, which reports no messages and gives no receipt;
// - "Send now" when Claude read the message just before the interrupt;
// - a Claude process that ends during "Send now";
// - Stop during a wait.
// Each message must run one time, and the chat must show it one time, also after the next start imports
// the session history.
// `bun run test:claude-steer-wait`. Writes .openbot-build/claude-steer-wait-e2e/report.json.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS, defaultProviderModel } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import type { ClaudeCliInfo } from "../src/backend/cli";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import type { ReadProviderHistory } from "../src/backend/provider-history";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-steer-wait-e2e");
const root = await mkdtemp(join(tmpdir(), "pokebots-claude-steer-wait-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const runLog = join(root, "runs.jsonl");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");
/** What the stand-in does for a chat, from the words in its first message. */
const CASES = ["ends-itself", "send-now", "side-thread", "older-cli", "read-before", "process-ends", "stop"] as const;
type Case = (typeof CASES)[number];

// Before the service modules load: the stores and the CLI search read these. The history reader
// finds the transcript in CLAUDE_CONFIG_DIR, as Bun's `homedir()` does not follow HOME.
process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
mkdirSync(projectsDir, { recursive: true });

mkdirSync(join(root, "ends"), { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");

// The stand-in for the Claude CLI. It speaks enough of the stream-json protocol for a turn, a tool call
// and an interrupt, and saves each user and assistant entry as the CLI's session transcript does.
const STAND_IN_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("2.1.309 (Claude Code)\\n");
  process.exit(0);
}
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return null;
  return args[index] === name ? (args[index + 1] ?? null) : args[index].slice(name.length + 1);
};
const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const transcript = join(${JSON.stringify(projectsDir)}, sessionId + ".jsonl");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
let parentUuid = null;
const save = (entry) => {
  fs.appendFileSync(transcript, JSON.stringify({ ...entry, parentUuid, sessionId, timestamp: new Date().toISOString(), isSidechain: false }) + "\\n");
  parentUuid = entry.uuid;
};
const frame = (message) => ({ ...message, parent_tool_use_id: null, session_id: sessionId });
const textOf = (message) => {
  const content = message.message.content;
  return typeof content === "string" ? content : content.map((block) => block.text ?? "").join("\\n");
};
let older = false;
const lifecycle = (message, state) => {
  if (!older) write({ type: "command_lifecycle", command_uuid: message.uuid, state, uuid: randomUUID(), session_id: sessionId });
};
/** The model reads these messages. */
const read = (messages) => {
  for (const message of messages) {
    lifecycle(message, "started");
    save({ type: "user", uuid: message.uuid, message: message.message });
    fs.appendFileSync(${JSON.stringify(runLog)}, JSON.stringify({ pid: process.pid, uuid: message.uuid, text: textOf(message) }) + "\\n");
  }
};
const names = (messages) => (older ? {} : { user_message_uuid: messages[0].uuid, user_message_uuids: messages.map((message) => message.uuid) });
const start = (messages) =>
  write(frame({ type: "stream_event", uuid: randomUUID(), ...names(messages),
    event: { type: "message_start", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", content: [] } } }));
const result = (messages, fields) =>
  write(frame({ type: "result", uuid: randomUUID(), duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0,
    usage: { input_tokens: 1, output_tokens: 1 }, permission_denials: [], ...names(messages), ...fields }));
const assistant = (content, stop) => {
  const uuid = randomUUID();
  const reply = { id: "msg_" + uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [content], stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply }));
};
const answer = (messages) => {
  const last = textOf(messages.at(-1)).trim().split("\\n").at(-1);
  start(messages);
  assistant({ type: "text", text: "Answer: " + last }, "end_turn");
  result(messages, { subtype: "success", is_error: false, result: "Answer: " + last });
  for (const message of messages) lifecycle(message, "completed");
};
/** The turn whose command still runs, with its messages, and the messages that wait for its end. */
let running = null;
let waiting = [];
const takeWaiting = () => {
  const taken = waiting;
  waiting = [];
  read(taken);
  return taken;
};
const toolResult = (isError, text) => {
  const message = { role: "user", content: [{ type: "tool_result", tool_use_id: running.tool, is_error: isError, content: text }] };
  const uuid = randomUUID();
  save({ type: "user", uuid, message });
  write(frame({ type: "user", uuid, message }));
};
const endStep = () => {
  toolResult(false, "ok");
  const messages = [...running.messages, ...takeWaiting()];
  running = null;
  answer(messages);
};
const interrupt = (requestId) => {
  const answerRequest = (response) =>
    write({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
  if (!running) return answerRequest({ still_queued: [] });
  if (running.mode === "process-ends") process.exit(1);
  if (running.mode === "read-before") running.messages.push(...takeWaiting());
  answerRequest(older ? {} : { still_queued: waiting.map((message) => message.uuid) });
  toolResult(true, "The user doesn't want to proceed with this tool use.");
  const stopped = running.messages;
  running = null;
  result(stopped, { subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_tools", errors: ["Request interrupted"] });
  for (const message of stopped) lifecycle(message, "cancelled");
  // The older CLI also keeps its queue, so Pokebots must close it before it runs the messages itself.
  setTimeout(() => { if (waiting.length > 0) answer(takeWaiting()); }, older ? 300 : 0);
};
const receive = (message) => {
  // The app asks for the title of a side thread in a session of its own. That is not a message of the chat.
  if (textOf(message).includes("Output only the title")) return answer([message]);
  if (running) {
    waiting.push(message);
    lifecycle(message, "queued");
    return;
  }
  const mode = /case:([a-z-]+)/.exec(textOf(message))?.[1] ?? null;
  older = mode === "older-cli";
  read([message]);
  if (!mode) return answer([message]);
  running = { messages: [message], tool: "toolu_" + randomUUID(), mode };
  start([message]);
  assistant({ type: "tool_use", id: running.tool, name: "Bash", input: { command: "sleep 600" } }, "tool_use");
  const end = join(${JSON.stringify(join(root, "ends"))}, mode);
  const timer = setInterval(() => {
    if (!running) return clearInterval(timer);
    if (!fs.existsSync(end)) return;
    clearInterval(timer);
    endStep();
  }, 20);
};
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
    if (message.type === "user") receive(message);
    else if (message.type === "control_request" && message.request?.subtype === "interrupt") interrupt(message.request_id);
    else if (message.type === "control_request")
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

/**
 * The real Claude client. Only the account, usage and model reads are answered here: the real ones
 * run `claude auth status` or a probe query. Sessions, turns, history and events go to the real client.
 */
class ClaudeStandIn extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "claude";
  readonly contextCompaction = "native";
  readonly #real: InstanceType<typeof ClaudeAgentClient>;
  readonly readHistory: ReadProviderHistory;

  constructor(cli: ClaudeCliInfo) {
    super();
    this.#real = new ClaudeAgentClient(cli);
    this.readHistory = this.#real.readHistory;
    this.#real.on("notification", (notification) => this.emit("notification", notification));
    this.#real.on("request", (request) => this.emit("request", request));
    this.#real.on("diagnostic", (message) => this.emit("diagnostic", message));
    this.#real.on("exit", (error) => this.emit("exit", error));
  }

  get running(): boolean {
    return this.#real.running;
  }

  start(): void {
    this.#real.start();
  }

  stop() {
    return this.#real.stop();
  }

  canReleaseProcess = () => this.#real.canReleaseProcess();

  releaseThread(externalThreadId: string) {
    return this.#real.releaseThread(externalThreadId);
  }

  releaseIdleThreads() {
    return this.#real.releaseIdleThreads();
  }

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    if (!this.#real.running) return this.#real.request(method, params, decoder, timeoutMs);
    switch (method) {
      case "account/read":
        return providerSync(() => decoder({ account: { type: "claude", email: "claude@example.com" } }));
      case "account/rateLimits/read":
        return providerSync(() => decoder({ rateLimits: null, rateLimitsByLimitId: null }));
      case "model/list":
        return providerSync(() => decoder({ data: [{ model: CLAUDE_MODEL, displayName: "Claude" }] }));
      default:
        return this.#real.request(method, params, decoder, timeoutMs);
    }
  }

  notify(): void {
    this.#real.notify();
  }

  respond(id: RequestId, result: unknown): void {
    this.#real.respond(id, result);
  }

  respondError(id: RequestId, error: Parameters<AgentClient["respondError"]>[1]): void {
    this.#real.respondError(id, error);
  }
}

interface CaseReport {
  /** The status of each message of the chat after its last turn, by its text. */
  deliveries: Record<string, { status: string; ownTurn: boolean }>;
  /** How many times the model read each message. */
  reads: Record<string, number>;
  /** How many times the chat shows each message, live and after the next start. */
  shown: Record<string, number>;
  shownAfterImport?: Record<string, number>;
  /** From "Send now" to the time when the model read the message. */
  sendNowMs?: number;
}

const report: { cases: Partial<Record<Case, CaseReport>>; waitEvents: number; passed: boolean; error?: string } = {
  cases: {},
  waitEvents: 0,
  passed: false,
};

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

/** Waits for a state of the service, of its database or of the stand-in. */
async function waitFor<T>(label: string, read: () => T | null | undefined | false, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

/** One run of the service on the profile, as one start of the app. */
function startService() {
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    busyMessageMode: () => "steer",
    clientFactory: (_provider, cli) => new ClaudeStandIn(cli),
  });
  agents.on("event", (event) => {
    if (event.type === "steer-waits-changed") report.waitEvents += 1;
  });
  let connection: DatabaseSync | null = null;
  /** How many times the chat holds a message of the person with this text. */
  const shown = (threadId: string, text: string) => {
    connection ??= new DatabaseSync(database.path);
    const row = connection
      .prepare(
        `SELECT COUNT(*) AS count FROM projection_thread_messages
         WHERE thread_id = ? AND author = 'user' AND json_extract(message_json, '$.text') = ?`,
      )
      .get(threadId, text);
    return Number(row?.count ?? 0);
  };
  const stop = async () => {
    await runCauseEffect(agents.stop()).catch(() => {});
    connection?.close();
    database.close();
  };
  return { database, store, mailbox, agents, shown, stop };
}

interface Run {
  uuid: string;
  text: string;
}
function runs(): Run[] {
  if (!existsSync(runLog)) return [];
  return readFileSync(runLog, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line): Run => JSON.parse(line));
}
const readsOf = (text: string) => runs().filter((run) => run.text.includes(text)).length;

type Service = ReturnType<typeof startService>;

interface Chat {
  name: Case;
  agentId: string;
  taskId: string | null;
  threadId: string;
  first: { text: string; deliveryId: string };
  steers: { text: string; deliveryId: string }[];
}

/** Starts a chat whose first turn runs a long command, and steers messages into it. */
async function openChat({ agents, store, mailbox }: Service, name: Case, steers = 1): Promise<Chat> {
  const text = `case:${name}`;
  const side = name === "side-thread";
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Checks a waiting steer.",
      avatarSeed: name,
      avatarHue: null,
      initialMessage: side ? "Hello." : text,
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const task = side ? await runCauseEffect(agents.startTask({ agentId, text })) : null;
  const taskId = task?.id ?? null;
  await waitFor(`the step of ${name}`, () => readsOf(text) > 0);
  const threadId = task?.threadId ?? store.list().find((agent) => agent.id === agentId)?.threadId;
  assert.ok(threadId);
  const first = await waitFor(`the first message of ${name}`, () =>
    mailbox
      .unresolvedDeliveries()
      .find(({ delivery }) => delivery.recipientAgentId === agentId && delivery.text === text),
  );
  const chat: Chat = { name, agentId, taskId, threadId, first: { text, deliveryId: first.delivery.id }, steers: [] };
  for (let index = 1; index <= steers; index += 1) {
    const steer = `Steer ${index} of ${name}.`;
    const receipt = await runCauseEffect(
      agents.sendMessage({ agentId, text: steer, ...(taskId === null ? {} : { taskId }) }),
    );
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId);
    chat.steers.push({ text: steer, deliveryId });
  }
  await waitFor(`the waits of ${name}`, () => waitsOf(agents, chat).length === steers);
  for (const wait of waitsOf(agents, chat)) {
    assert.equal(wait.taskId, taskId, "The wait names its chat.");
    assert.ok(Date.now() - Date.parse(wait.since) < 20_000, "The wait says since when the message waits.");
  }
  return chat;
}

const waitsOf = (agents: Service["agents"], chat: Chat) =>
  agents.listSteerWaits().filter(({ agentId }) => agentId === chat.agentId);

async function sendNow({ agents }: Service, chat: Chat): Promise<void> {
  const wait = waitsOf(agents, chat)[0];
  assert.ok(wait);
  await runCauseEffect(
    agents.sendSteerNow({ agentId: chat.agentId, deliveryId: wait.deliveryId, expectedTurnId: wait.turnId }),
  );
}

/** Waits for the end of all work of the chat, and saves what happened to its messages. */
async function finish({ agents, database, mailbox, shown }: Service, chat: Chat): Promise<CaseReport> {
  const open = () =>
    [chat.first, ...chat.steers].some(({ deliveryId }) =>
      ["queued", "starting", "running"].includes(mailbox.getDelivery(deliveryId)?.delivery.status ?? "queued"),
    ) || database.readActiveTurnId(chat.agentId, chat.threadId) !== null;
  await waitFor(`the end of ${chat.name}`, () => !open());
  assert.equal(waitsOf(agents, chat).length, 0, `${chat.name}: no message waits after the end.`);
  const messages = [chat.first, ...chat.steers];
  const result: CaseReport = { deliveries: {}, reads: {}, shown: {} };
  for (const { text, deliveryId } of messages) {
    const delivery = mailbox.getDelivery(deliveryId)?.delivery;
    result.deliveries[text] = { status: delivery?.status ?? "missing", ownTurn: delivery?.turnId !== firstTurn(chat) };
    result.reads[text] = readsOf(text);
    result.shown[text] = shown(chat.threadId, text);
  }
  report.cases[chat.name] = result;
  return result;

  function firstTurn({ first }: Chat): string | null {
    return mailbox.getDelivery(first.deliveryId)?.delivery.turnId ?? null;
  }
}

/** Each message ran one time, and the chat shows it one time. */
function assertOnce(name: Case, result: CaseReport, repeated: readonly string[] = []): void {
  for (const [text, reads] of Object.entries(result.reads))
    assert.equal(reads, repeated.includes(text) ? 2 : 1, `${name}: "${text}" ran ${reads} times.`);
  for (const [text, shown] of Object.entries(result.shown))
    assert.equal(shown, 1, `${name}: the chat shows "${text}" ${shown} times.`);
}

/** The first turn stopped, and the steers ran to their end in another turn. */
function assertSentNow(chat: Chat, result: CaseReport, repeated: readonly string[] = []): void {
  assertOnce(chat.name, result, repeated);
  assert.equal(result.deliveries[chat.first.text]?.status, "interrupted", `${chat.name}: the first turn stopped.`);
  for (const { text } of chat.steers)
    assert.deepEqual(result.deliveries[text], { status: "completed", ownTurn: true }, `${chat.name}: "${text}" ran.`);
}

async function checkSendNow(service: Service, name: Case, steers = 1, repeated = false): Promise<Chat> {
  const chat = await openChat(service, name, steers);
  const sentAt = Date.now();
  await sendNow(service, chat);
  const steer = chat.steers[0];
  assert.ok(steer);
  await waitFor(`${name} to read the steer`, () => readsOf(steer.text) > 0);
  const sendNowMs = Date.now() - sentAt;
  const result = await finish(service, chat);
  result.sendNowMs = sendNowMs;
  assertSentNow(chat, result, repeated ? [steer.text] : []);
  return chat;
}

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
let service: Service | null = startService();
try {
  const first = service;
  await runCauseEffect(first.agents.initialize());
  const chats: Chat[] = [];

  const natural = await openChat(first, "ends-itself");
  const natureWait = waitsOf(first.agents, natural)[0];
  assert.ok(natureWait);
  await writeFile(join(root, "ends", "ends-itself"), "");
  const ended = await finish(first, natural);
  assertOnce("ends-itself", ended);
  for (const { status, ownTurn } of Object.values(ended.deliveries))
    assert.deepEqual([status, ownTurn], ["completed", false], "One turn answers both messages.");
  // The message was read, so a late "Send now" does nothing.
  await runCauseEffect(
    first.agents.sendSteerNow({
      agentId: natural.agentId,
      deliveryId: natureWait.deliveryId,
      expectedTurnId: natureWait.turnId,
    }),
  );
  chats.push(natural);

  chats.push(await checkSendNow(first, "send-now", 2));
  chats.push(await checkSendNow(first, "side-thread"));
  chats.push(await checkSendNow(first, "older-cli"));
  // The stopped turn took the message with no answer, so the message runs again and is not lost.
  chats.push(await checkSendNow(first, "read-before", 1, true));

  const crashed = await openChat(first, "process-ends");
  await sendNow(first, crashed);
  const crash = await finish(first, crashed);
  assertOnce("process-ends", crash);
  assert.equal(
    crash.deliveries[crashed.steers[0]?.text ?? ""]?.status,
    "completed",
    "The steer runs in a new process.",
  );
  chats.push(crashed);

  const stopped = await openChat(first, "stop");
  const stopWait = waitsOf(first.agents, stopped)[0];
  assert.ok(stopWait);
  await runCauseEffect(first.agents.interrupt(stopped.agentId, stopWait.turnId));
  const stop = await finish(first, stopped);
  assert.equal(stop.deliveries[stopped.first.text]?.status, "interrupted", "Stop still ends the turn.");
  assert.ok(report.waitEvents >= CASES.length * 2, "Each start and end of a wait sends an event.");

  await first.stop();
  service = null;
  // The next start imports the session history.
  const second = startService();
  service = second;
  const restartedAt = new Date().toISOString();
  await runCauseEffect(second.agents.initialize());
  for (const chat of chats) {
    const sessions = second.database.listProviderSessions(chat.threadId).map((session) => session.id);
    await waitFor(`the history import of ${chat.name}`, () =>
      sessions.every((id) => {
        const imported = second.database.providerHistoryImport(id);
        return imported?.state === "complete" && imported.updatedAt >= restartedAt;
      }),
    );
    const shown = Object.fromEntries(
      [chat.first, ...chat.steers].map(({ text }) => [text, second.shown(chat.threadId, text)]),
    );
    const result = report.cases[chat.name];
    if (result) result.shownAfterImport = shown;
    for (const [text, count] of Object.entries(shown))
      assert.equal(count, 1, `${chat.name}: after the import, the chat shows "${text}" ${count} times.`);
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await service?.stop();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
