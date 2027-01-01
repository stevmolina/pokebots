// Checks that the text of a Claude turn shows as it arrives, before Claude Code says whether it is a
// progress note or the answer. Runs the real agent service on a temporary profile. Claude is the real
// `ClaudeAgentClient`, which the Claude Agent SDK connects to a stand-in `claude` executable.
// The stand-in writes each reply in parts and stops in the middle until this script has seen the text.
// It also saves the session history as the real CLI does, so the script starts the service again and
// checks that the import keeps each text one time, under the ID and the type that it had live.
// `bun run test:claude-live-text`. Writes .openbot-build/claude-live-text-e2e/report.json.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS, type AgentEvent, defaultProviderModel } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import type { ClaudeCliInfo } from "../src/backend/cli";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import type { ReadProviderHistory } from "../src/backend/provider-history";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-live-text-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-live-text-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
/** The stand-in writes `holding-<scenario>`, and goes on when `go-<scenario>` exists. */
const gates = join(root, "gates");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");
const THINKING = "Secret thinking of the model.";

// Before the service modules load: the stores and the CLI search read these. The history reader
// finds the transcript in CLAUDE_CONFIG_DIR, as Bun's `homedir()` does not follow HOME.
process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
mkdirSync(projectsDir, { recursive: true });
mkdirSync(gates, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");

// The stand-in for the Claude CLI. It speaks enough of the stream-json protocol for a turn to end,
// and saves each user and assistant entry as the CLI's session transcript does.
const STAND_IN_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("2.1.302 (Claude Code)\\n");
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
const event = (value, extra) => write(frame({ type: "stream_event", uuid: randomUUID(), event: value, ...extra }));
/** Starts one reply of the model. The first one of a turn names the message that it answers. */
const begin = (id, prompt) =>
  event({ type: "message_start", message: { id, type: "message", role: "assistant", content: [] } },
    prompt ? { user_message_uuid: prompt.uuid, user_message_uuids: [prompt.uuid] } : {});
const text = (value) => event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: value } });
const reply = (id, content) => {
  const uuid = randomUUID();
  const message = { id, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content,
    stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message });
  write(frame({ type: "assistant", uuid, message }));
};
/** Claude Code marks the entries that it adds itself with isMeta in its history. */
const user = (content, isMeta) => {
  const uuid = randomUUID();
  save({ type: "user", uuid, message: { role: "user", content }, ...(isMeta ? { isMeta } : {}) });
  write(frame({ type: "user", uuid, message: { role: "user", content } }));
};
const result = (value, extra) =>
  write(frame({ type: "result", subtype: "success", is_error: false, result: value, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [], ...extra }));
let interrupted = false;
const gate = async (name) => {
  fs.writeFileSync(join(${JSON.stringify(gates)}, "holding-" + name), "");
  while (!interrupted && !fs.existsSync(join(${JSON.stringify(gates)}, "go-" + name))) await new Promise((done) => setTimeout(done, 20));
};
const turn = async (message) => {
  save({ type: "user", uuid: message.uuid, message: message.message });
  const prompt = JSON.stringify(message.message);
  const id = "msg_" + message.uuid;
  interrupted = false;
  if (prompt.includes("scenario-tools")) {
    begin(id, message);
    event({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } });
    event({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: ${JSON.stringify(THINKING)} } });
    text("I read ");
    await gate("note");
    text("the file.");
    const tool = { type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "/tmp/file" } };
    event({ type: "content_block_start", index: 2, content_block: { ...tool, input: {} } });
    reply(id, [{ type: "thinking", thinking: ${JSON.stringify(THINKING)}, signature: "s" }, { type: "text", text: "I read the file." }, tool]);
    user([{ type: "tool_result", tool_use_id: "toolu_1", content: "42" }]);
    begin(id + "_2");
    text("The answer ");
    await gate("answer");
    text("is 42.");
    reply(id + "_2", [{ type: "text", text: "The answer is 42." }]);
    result("The answer is 42.");
  } else if (prompt.includes("scenario-redo")) {
    begin(id, message);
    text("Blocked draft.");
    reply(id, [{ type: "text", text: "Blocked draft." }]);
    user("Stop hook feedback:\\nWrite it again.", true);
    begin(id + "_2");
    text("Second reply.");
    reply(id + "_2", [{ type: "text", text: "Second reply." }]);
    result("Second reply.");
  } else if (prompt.includes("scenario-lost")) {
    // The stream lost a part, and the complete message has it.
    begin(id, message);
    text("Lost here.");
    await gate("lost");
    reply(id, [{ type: "text", text: "Lost nothing here." }]);
    result("Lost nothing here.");
  } else if (prompt.includes("scenario-whole")) {
    reply(id, [{ type: "text", text: "Whole reply." }]);
    result("Whole reply.");
  } else if (prompt.includes("scenario-stop")) {
    begin(id, message);
    text("Stopped in the mid");
    await gate("stop");
    reply(id, [{ type: "text", text: "Stopped in the mid" }]);
    result("", { subtype: "error_during_execution", is_error: true, errors: ["Request interrupted by user"] });
  } else {
    begin(id, message);
    text("Ready.");
    reply(id, [{ type: "text", text: "Ready." }]);
    result("Ready.");
  }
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
    if (message.request?.subtype === "interrupt") interrupted = true;
    if (message.type === "control_request")
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
    else if (message.type === "user") void turn(message);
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

interface StoredText {
  id: string;
  turnId: string;
  type: string;
  status: string;
  text: string;
}

const report: { live: StoredText[]; afterImport: StoredText[]; passed: boolean; error?: string } = {
  live: [],
  afterImport: [],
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
  let connection: DatabaseSync | null = null;
  const sqlite = () => {
    connection ??= new DatabaseSync(database.path);
    return connection;
  };
  /** The stored text of the agent, in the order the chat shows it. */
  const texts = (threadId: string): StoredText[] =>
    sqlite()
      .prepare(
        `SELECT message_json FROM projection_thread_messages
         WHERE thread_id = ? AND author = 'assistant' ORDER BY created_at, ordinal`,
      )
      .all(threadId)
      .flatMap((row) => {
        const message = JSON.parse(String(row.message_json));
        if (!["agentMessage", "commentary"].includes(message.itemType) || !message.text) return [];
        const { id, turnId, itemType: type, status, text } = message;
        return [{ id, turnId, type, status, text }];
      });
  const idle = (agentId: string) =>
    !agents
      .listQueue(agentId)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
  const stop = async () => {
    await runCauseEffect(agents.stop()).catch(() => {});
    connection?.close();
    database.close();
  };
  return { database, store, agents, texts, idle, stop };
}

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
let service: ReturnType<typeof startService> | null = startService();
try {
  const first = service;
  const events: AgentEvent[] = [];
  first.agents.on("event", (event) => events.push(event));
  await runCauseEffect(first.agents.initialize());
  const agent = await runCauseEffect(
    first.agents.createAgent({
      name: "Live text",
      description: "Checks the text of a Claude turn.",
      avatarSeed: "live-text",
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const threadId = await waitFor("the thread", () => first.store.list().find((item) => item.id === agent.id)?.threadId);
  const ended = async (text: string) => {
    await waitFor(`"${text}" to end`, () =>
      first.texts(threadId).some((entry) => entry.text === text && entry.status !== "streaming"),
    );
    await waitFor("the turn to end", () => first.idle(agent.id));
  };
  await ended("Ready.");
  const send = async (text: string) => {
    events.length = 0;
    await runCauseEffect(first.agents.sendMessage({ agentId: agent.id, text }));
  };
  const go = (name: string) => writeFileSync(join(gates, `go-${name}`), "");
  /** The live text events that a client gets, by message. */
  const live = () => {
    const shown = new Map<string, { text: string; type: string | undefined }>();
    for (const event of events) {
      if (event.type !== "conversation-delta") continue;
      const text = (shown.get(event.messageId)?.text ?? "") + event.delta;
      shown.set(event.messageId, { text, type: event.itemType });
    }
    return shown;
  };
  /** Waits until a client has this text while the stand-in still writes the reply. */
  const arrives = async (gate: string, text: string) => {
    await waitFor(`the stand-in to hold at ${gate}`, () => existsSync(join(gates, `holding-${gate}`)));
    return waitFor(`"${text}" to arrive`, () => {
      const found = [...live()].find(([, entry]) => entry.text === text);
      return found && { id: found[0], type: found[1].type };
    });
  };

  await send("scenario-tools");
  const note = await arrives("note", "I read ");
  assert.equal(note.type, "agentMessage", "The text shows before Claude Code names it as a note.");
  const thinking = [...live()].filter(([, entry]) => entry.text.includes(THINKING));
  assert.deepEqual(
    thinking.map(([, entry]) => entry.type),
    ["commentary"],
    "The thinking is never sent as an answer.",
  );
  go("note");
  const answer = await arrives("answer", "The answer ");
  assert.equal(answer.type, "agentMessage");
  assert.notEqual(answer.id, note.id, "The answer is a message of its own.");
  go("answer");
  await ended("The answer is 42.");

  await send("scenario-redo");
  await ended("Second reply.");
  await send("scenario-lost");
  await arrives("lost", "Lost here.");
  go("lost");
  await ended("Lost nothing here.");
  await send("scenario-whole");
  await ended("Whole reply.");
  await send("scenario-stop");
  await arrives("stop", "Stopped in the mid");
  const turnId = events.find((event) => event.type === "conversation-delta")?.turnId;
  assert.ok(turnId, "The running turn has an ID.");
  await runCauseEffect(first.agents.interrupt(agent.id, turnId));
  await ended("Stopped in the mid");

  report.live = first.texts(threadId);
  const texts = (entries: StoredText[]) => entries.map(({ type, text }) => `${type}: ${text}`);
  const expected = [
    "agentMessage: Ready.",
    `commentary: ${THINKING}`,
    "commentary: I read the file.",
    "agentMessage: The answer is 42.",
    "commentary: Blocked draft.",
    "agentMessage: Second reply.",
    "agentMessage: Lost nothing here.",
    "agentMessage: Whole reply.",
    "agentMessage: Stopped in the mid",
  ];
  assert.deepEqual(texts(report.live), expected, "The live chat has each text one time, with its type.");
  assert.equal(report.live.find((entry) => entry.text === "I read the file.")?.id, note.id, "The note keeps its ID.");
  assert.equal(
    report.live.find((entry) => entry.text === "The answer is 42.")?.id,
    answer.id,
    "The answer keeps its ID.",
  );
  const sessions = first.database.listProviderSessions(threadId).map((session) => session.id);
  assert.equal(sessions.length, 1, "The chat has one Claude session.");
  await first.stop();
  service = null;

  // The next start imports the session history.
  const second = startService();
  service = second;
  const restartedAt = new Date().toISOString();
  await runCauseEffect(second.agents.initialize());
  await waitFor("the history import", () => {
    const imported = second.database.providerHistoryImport(sessions[0] ?? "");
    return imported?.state === "complete" && imported.updatedAt >= restartedAt;
  });
  report.afterImport = second.texts(threadId);
  assert.deepEqual(
    report.afterImport.map(({ id, type, text }) => ({ id, type, text })),
    report.live.map(({ id, type, text }) => ({ id, type, text })),
    "The import adds no second copy and keeps the IDs and the types.",
  );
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
