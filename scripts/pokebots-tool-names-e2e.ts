// Checks that the tool names from before the Pokebots rename still work beside the new ones. The real
// Claude Code program (the one the Agent SDK ships) talks to a stand-in model API on localhost, which
// calls tools by name. No request leaves the computer.
//
// 1. This release: the model is offered only `pokebots` tools. A session from before the update calls
//    `mcp__openbot__…` and `mcp__openbot_browser__…`, and a saved routine or skill gives `openbot.…`
//    to `tool_call`. The real agent service answers each call.
// 2. A runner of an earlier release with this host: it serves the tools as `openbot`.
// 3. A host of an earlier release with this runner: it declares `openbot`, and gets `openbot` back.
// 4. A saved transcript with the old names reads as it did.
//
// 5. The old copies of the built-in skills and the saved Codex approvals move to the new names.
//
// `bun run test:tool-names`. Writes .openbot-build/pokebots-tool-names-e2e/report.json.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentSummary, defaultProviderModel } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { LEGACY_TOOL_NAMESPACE, legacyToolNamespace } from "@pokebots/contracts/tool-names";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import type { ClaudeCliInfo } from "../src/backend/cli";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../src/backend/protocol";
import { decodeRecordResponse } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import type { ReadProviderHistory } from "../src/backend/provider-history";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pokebots-tool-names-e2e");
const root = await mkdtemp(join(tmpdir(), "pokebots-tool-names-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const workspace = join(root, "workspace");
for (const folder of [home, workspace]) mkdirSync(folder, { recursive: true });
const CLAUDE_MODEL = defaultProviderModel("claude");
const claudeExecutable = createRequire(import.meta.url).resolve(
  `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
);

interface Call {
  name: string;
  input: DynamicRecord;
}

/** What the stand-in model does in one chat: these calls, one per request, then a short answer. */
interface Scenario {
  calls: readonly Call[];
  /** The tool names of the first request, and the result of each call. */
  offered: string[];
  results: { call: string; failed: boolean; text: string }[];
}

let scenario: Scenario | null = null;

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const blocks = (messages: unknown[]): DynamicRecord[] =>
  messages.flatMap((message) => (isDynamicRecord(message) ? list(message.content).filter(isDynamicRecord) : []));

/** The model's next step for one Messages API request of the chat. */
function nextStep(body: DynamicRecord, current: Scenario): Call | null {
  const results = blocks(list(body.messages)).filter((block) => block.type === "tool_result");
  current.results = results.map((block, index) => ({
    call: current.calls[index]?.name ?? "?",
    failed: block.is_error === true,
    text: JSON.stringify(block.content).slice(0, 300),
  }));
  return current.calls[results.length] ?? null;
}

const api = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 1 }));
      return;
    }
    const body = decodeRecordResponse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const names = list(body.tools).flatMap((tool) => (isDynamicRecord(tool) && isString(tool.name) ? [tool.name] : []));
    // Claude Code also asks small side questions, such as a chat title. Those have no Pokebots tools.
    const chat = scenario !== null && names.some((name) => /^mcp__(?:openbot|pokebots)/u.test(name));
    if (chat && scenario && scenario.offered.length === 0) scenario.offered = names;
    const call = chat && scenario ? nextStep(body, scenario) : null;
    const content = call
      ? { type: "tool_use", id: `toolu_${Math.random().toString(36).slice(2)}`, name: call.name, input: call.input }
      : { type: "text", text: "Done." };
    const message = {
      id: `msg_${Math.random().toString(36).slice(2)}`,
      type: "message",
      role: "assistant",
      model: body.model,
      stop_reason: call ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    if (body.stream !== true) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ...message, content: [content] }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: DynamicRecord) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message: { ...message, content: [], stop_reason: null } });
    send("content_block_start", {
      index: 0,
      content_block: call ? { ...content, input: {} } : { type: "text", text: "" },
    });
    send("content_block_delta", {
      index: 0,
      delta: call
        ? { type: "input_json_delta", partial_json: JSON.stringify(call.input) }
        : { type: "text_delta", text: "Done." },
    });
    send("content_block_stop", { index: 0 });
    send("message_delta", {
      delta: { stop_reason: message.stop_reason, stop_sequence: null },
      usage: { output_tokens: 1 },
    });
    send("message_stop", {});
    response.end();
  });
});
await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
const address = api.address();
assert.ok(address && typeof address === "object");

// Before the service modules load: the stores and the CLI search read these. Nothing of the computer's
// own setup comes in, such as an account, a gateway or the agent screens of a server.
for (const name of Object.keys(process.env))
  if (/^(?:OPENBOT|POKEBOTS|ANTHROPIC|CLAUDE)_?/u.test(name)) delete process.env[name];
process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${address.port}`;
process.env.ANTHROPIC_API_KEY = "sk-ant-stand-in-not-a-key";
process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { visibleDynamicTools } = await import("../src/backend/agent/tool-catalog");
const { pokebotsTool } = await import("../src/backend/agent/thread-items");
const { isNoUpdateToolCall } = await import("../src/backend/agent/routine-quiet-runs");
const { readCodexMcpConfig } = await import("../src/backend/agent/codex-mcp-config");
const { ManagedSkillService, DATA_SKILL_SLUG } = await import("../src/main/managed-skill-service");

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

/** The names that a host of an earlier release declares. */
function earlierNames(params: DynamicRecord): DynamicRecord {
  const dynamicTools = list(params.dynamicTools).map((entry) =>
    isDynamicRecord(entry) && isString(entry.name) ? { ...entry, name: legacyToolNamespace(entry.name) } : entry,
  );
  return "dynamicTools" in params ? { ...params, dynamicTools } : params;
}

/** What the host and the chat saw of one run. */
const seen: { calls: string[]; items: string[] } = { calls: [], items: [] };

/**
 * The real Claude client in the real service. Only the account, usage and model reads are answered
 * here. With `earlierRunner`, it serves the tools under the names that a runner of an earlier release
 * uses, and sends those names to this host.
 */
class Claude extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "claude";
  readonly contextCompaction = "native";
  readonly #real: InstanceType<typeof ClaudeAgentClient>;
  readonly #earlierRunner: boolean;
  readonly readHistory: ReadProviderHistory;

  constructor(cli: ClaudeCliInfo, earlierRunner: boolean) {
    super();
    this.#real = new ClaudeAgentClient(cli);
    this.#earlierRunner = earlierRunner;
    this.readHistory = this.#real.readHistory;
    this.#real.on("notification", (notification) => {
      const item = isDynamicRecord(notification.params) ? notification.params.item : null;
      if (notification.method === "item/started" && isDynamicRecord(item) && item.type === "toolCall")
        seen.items.push(String(item.name));
      this.emit("notification", notification);
    });
    this.#real.on("request", (request) => {
      const params = request.params;
      if (request.method === "item/tool/call" && isDynamicRecord(params))
        seen.calls.push(`${String(params.namespace)}.${String(params.tool)}`);
      this.emit("request", request);
    });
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
    switch (method) {
      case "account/read":
        return providerSync(() => decoder({ account: { type: "claude", email: "claude@example.com" } }));
      case "account/rateLimits/read":
        return providerSync(() => decoder({ rateLimits: null, rateLimitsByLimitId: null }));
      case "model/list":
        return providerSync(() => decoder({ data: [{ model: CLAUDE_MODEL, displayName: "Claude" }] }));
      default:
        return this.#real.request(
          method,
          this.#earlierRunner && isDynamicRecord(params) ? earlierNames(params) : params,
          decoder,
          timeoutMs,
        );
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

const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: () =>
    Effect.succeed({ success: true, contentItems: [{ type: "inputText" as const, text: "No open tabs." }] }),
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

async function waitFor(label: string, read: () => boolean, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!read()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

const call = (name: string, input: DynamicRecord = {}): Call => ({ name, input });
const toolCall = (prefix: string, name: string) => call(`${prefix}tool_call`, { name, arguments: {} });

/** One start of the app with one new agent, whose first turn makes the calls. */
async function runService(label: string, calls: readonly Call[], earlierRunner: boolean) {
  const current: Scenario = { calls, offered: [], results: [] };
  scenario = current;
  seen.calls = [];
  seen.items = [];
  const data = join(userData, label);
  const database = new PokebotsDatabase(data);
  const store = new AgentStore(data, home, database);
  const agents = new AgentService({
    store,
    mailbox: new MailboxStore(data, store.sharedRoot, store.database),
    browser,
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    clientFactory: (_provider, cli) => new Claude(cli, earlierRunner),
  });
  try {
    await runCauseEffect(agents.initialize());
    await runCauseEffect(
      agents.createAgent({
        name: "Names",
        description: "Checks the tool names.",
        avatarSeed: "names",
        avatarHue: null,
        initialMessage: "Check the tools.",
        provider: "claude",
        model: CLAUDE_MODEL,
      }),
    );
    await waitFor(`${label}: every call to have a result`, () => current.results.length === calls.length);
  } finally {
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
  }
  return { ...current, calls: seen.calls, items: seen.items };
}

/** The runner alone, with a host that declares the old names and only records what it receives. */
async function runRunnerForEarlierHost(calls: readonly Call[]) {
  const current: Scenario = { calls, offered: [], results: [] };
  scenario = current;
  const client = new ClaudeAgentClient({ executable: claudeExecutable, version: "bundled" });
  const received: string[] = [];
  const items: string[] = [];
  let completed = false;
  client.on("request", (request) => {
    const params = request.params;
    if (request.method !== "item/tool/call" || !isDynamicRecord(params))
      return client.respond(request.id, { decision: "accept" });
    received.push(`${String(params.namespace)}.${String(params.tool)}`);
    client.respond(request.id, { success: true, contentItems: [{ type: "inputText", text: "ran" }] });
  });
  client.on("notification", (notification) => {
    const item = isDynamicRecord(notification.params) ? notification.params.item : null;
    if (notification.method === "item/started" && isDynamicRecord(item) && item.type === "toolCall")
      items.push(String(item.name));
    if (notification.method === "turn/completed") completed = true;
  });
  client.start();
  try {
    const threadId = await runCauseEffect(
      client.request(
        "thread/start",
        earlierNames({
          cwd: workspace,
          model: CLAUDE_MODEL,
          developerInstructions: "You are a test agent.",
          dynamicTools: visibleDynamicTools("claude"),
        }),
        (value) => {
          assert.ok(isDynamicRecord(value) && isDynamicRecord(value.thread) && isString(value.thread.id));
          return value.thread.id;
        },
      ),
    );
    await runCauseEffect(
      client.request("turn/start", { threadId, input: [{ type: "text", text: "Check." }] }, (value) => value),
    );
    await waitFor("the earlier host's turn to end", () => completed);
  } finally {
    await runCauseEffect(client.stop()).catch(() => {});
  }
  return { ...current, calls: received, items };
}

/** Codex's user configuration file, as its app server reads and writes it. */
class CodexFiles extends Claude {
  files: DynamicRecord = {};
  edits: unknown;

  override request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    if (method === "config/batchWrite") {
      this.edits = isDynamicRecord(params) ? params.edits : null;
      return providerSync(() => decoder({}));
    }
    const layers = [{ name: { type: "user", file: "config.toml" }, version: "1", config: this.files }];
    return providerSync(() => decoder({ config: this.files, layers }));
  }
}

function skillsAgent(workspacePath: string): AgentSummary {
  return {
    id: "agent-skills",
    name: "Skills",
    title: "",
    description: "Owns a workspace.",
    notifications: false,
    provider: "claude",
    model: CLAUDE_MODEL,
    reasoningEffort: "medium",
    threadId: "thread-skills",
    workspacePath,
    preview: "",
    updatedAt: "2027-01-01T00:00:00.000Z",
    avatarSeed: "skills",
    avatarHue: null,
    avatarUrl: null,
  };
}

const report: { passed: boolean; passes: string[]; runs: DynamicRecord[]; error?: string | undefined } = {
  passed: false,
  passes: [],
  runs: [],
};
const pass = (text: string) => {
  report.passes.push(text);
  process.stdout.write(`PASS ${text}\n`);
};

try {
  const now = await runService(
    "this-release",
    [
      call("mcp__openbot__list_agents"),
      call("mcp__openbot_browser__list_tabs"),
      toolCall("mcp__pokebots__", "openbot.list_agents"),
      call("mcp__pokebots__list_agents"),
    ],
    false,
  );
  report.runs.push({ run: "this release", ...now });
  assert.deepEqual(
    now.offered.filter((name) => name.includes("openbot")),
    [],
    "the model is offered an old name",
  );
  assert.ok(now.offered.some((name) => name.startsWith("mcp__pokebots__")));
  assert.ok(now.offered.some((name) => name.startsWith("mcp__pokebots_browser__")));
  pass("the model is offered only pokebots and pokebots_browser tools");
  assert.deepEqual(
    now.results.filter((result) => result.failed),
    [],
  );
  assert.deepEqual(now.calls, [
    "pokebots.list_agents",
    "pokebots_browser.list_tabs",
    "pokebots.tool_call",
    "pokebots.list_agents",
  ]);
  assert.match(now.results[0]?.text ?? "", /Names/u);
  assert.match(now.results[1]?.text ?? "", /No open tabs/u);
  assert.match(now.results[2]?.text ?? "", /Names/u);
  pass("mcp__openbot__list_agents from an old session runs the pokebots tool");
  pass("mcp__openbot_browser__list_tabs from an old session runs the browser tool");
  pass("tool_call with openbot.list_agents, as a saved routine or skill writes it, runs");
  pass("the new name mcp__pokebots__list_agents runs");

  const earlierRunner = await runService(
    "earlier-runner",
    [
      call("mcp__openbot__list_agents"),
      toolCall("mcp__openbot__", "openbot.list_agents"),
      call("mcp__openbot_browser__list_tabs"),
    ],
    true,
  );
  report.runs.push({ run: "earlier runner", ...earlierRunner });
  assert.deepEqual(earlierRunner.calls, ["openbot.list_agents", "openbot.tool_call", "openbot_browser.list_tabs"]);
  assert.deepEqual(
    earlierRunner.results.filter((result) => result.failed),
    [],
  );
  assert.match(earlierRunner.results[0]?.text ?? "", /Names/u);
  assert.match(earlierRunner.results[1]?.text ?? "", /Names/u);
  pass("a runner of an earlier release sends openbot calls, and this host answers them");

  const earlierHost = await runRunnerForEarlierHost([
    call("mcp__openbot__list_agents"),
    toolCall("mcp__openbot__", "openbot.list_agents"),
    call("mcp__openbot_browser__list_tabs"),
  ]);
  report.runs.push({ run: "earlier host", ...earlierHost });
  assert.ok(earlierHost.offered.some((name) => name.startsWith("mcp__openbot__")));
  assert.deepEqual(
    earlierHost.offered.filter((name) => name.includes("pokebots")),
    [],
  );
  assert.deepEqual(earlierHost.calls, ["openbot.list_agents", "openbot.tool_call", "openbot_browser.list_tabs"]);
  assert.equal(earlierHost.items[0], `mcp__${LEGACY_TOOL_NAMESPACE}__list_agents`);
  assert.deepEqual(
    earlierHost.results.filter((result) => result.failed),
    [],
  );
  pass("for a host of an earlier release, this runner serves, calls and reports the openbot names");

  const saved = [
    { id: "1", type: "toolCall", name: "mcp__openbot__list_agents" },
    { id: "2", type: "dynamicToolCall", namespace: "openbot", tool: "list_agents" },
    { id: "3", type: "mcpToolCall", server: "openbot", tool: "list_agents" },
    { id: "4", type: "toolCall", name: "mcp__openbot__tool_call", arguments: { name: "openbot.list_agents" } },
  ];
  for (const item of saved) assert.equal(pokebotsTool(item), "list_agents", `transcript item ${item.id}`);
  assert.equal(isNoUpdateToolCall({ id: "5", type: "toolCall", name: "mcp__openbot__routine_no_update" }), true);
  assert.equal(pokebotsTool({ id: "6", type: "mcpToolCall", server: "docs", tool: "list_agents" }), null);
  pass("a saved transcript with the old names is read as before, and another server's tool is not taken for ours");

  // The app removes the old copies that it wrote, and nothing else.
  const skills = join(root, "skills-workspace");
  const old = join(skills, ".claude", "skills", "openbot-data");
  const ownOld = join(skills, ".agents", "skills", "openbot-data");
  const marker = `${JSON.stringify({ managedBy: "openbot", slug: "openbot-data", version: 1 })}\n`;
  for (const folder of [old, ownOld]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "---\nname: openbot-data\n---\n");
  }
  writeFileSync(join(old, ".openbot-managed.json"), marker);
  const source = resolve(import.meta.dirname, "../resources/managed-skills/pokebots-data/SKILL.md");
  const service = new ManagedSkillService(source, undefined, undefined, DATA_SKILL_SLUG);
  const synced = await runCauseEffect(service.syncAgent(skillsAgent(skills)));
  assert.equal(synced, true);
  assert.equal(existsSync(old), false, "the copy that the app wrote stays");
  assert.equal(existsSync(join(ownOld, "SKILL.md")), true, "the user's own skill is gone");
  assert.equal(existsSync(join(skills, ".claude", "skills", "pokebots-data", "SKILL.md")), true);
  pass("the old built-in skill copy is replaced, and a user's skill of the same name stays");

  // Codex keeps tool approvals beside a disabled placeholder of each server.
  const approvals = { search: { approval_mode: "approve" } };
  const placeholder = { command: "openbot-mcp", enabled: false, tools: approvals };
  const codex = new CodexFiles({ executable: claudeExecutable, version: "bundled" }, false);
  codex.files = { mcp_servers: { openbot_docs: placeholder } };
  await runCauseEffect(
    readCodexMcpConfig(codex, () => ({ pokebots_docs: { command: "docs-server", args: [], env: {}, enabled: true } })),
  );
  assert.deepEqual(codex.edits, [
    { keyPath: "mcp_servers.pokebots_docs", value: { ...placeholder, enabled: false }, mergeStrategy: "replace" },
  ]);
  pass("saved Codex approvals are copied to the new server key, and the old entry stays");

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  report.runs.push({ run: "failed", scenario, seen });
  process.stdout.write(`${report.error}\n`);
  process.exitCode = 1;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  api.closeAllConnections();
  api.close();
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
process.exit();
