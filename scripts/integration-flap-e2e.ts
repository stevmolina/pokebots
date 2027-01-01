// Checks what a change of the account integrations does to a Claude session that runs a background
// subagent. Real agent service, database, Claude client, integration access, change check and MCP
// sign-in proxy; a stand-in `claude` executable, account service and MCP servers. No network.
// 1. A health flap off and on keeps the process, and the subagent completes.
// 2. An off that stays closes nothing until the subagent ends; then the session refreshes once.
// 3. A sign-out, an account switch and a removed MCP server close the process at once, and the
//    proxy refuses a call of the old session. An agent without access to that server keeps its work.
// 4. A sign-out during an off acts at once.
// 5. An off with no background work refreshes at once.
// 6. A removed owner grant closes the process at once; a lapsed one does not.
// `bun run test:integration-flap`. Writes .openbot-build/integration-flap-e2e/report.json.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type CentralAuthState, defaultProviderModel } from "@pokebots/contracts/ipc";
import { Effect, Redacted } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { McpOAuthAuthority } from "../src/backend/mcp-oauth-provider";
import { NO_PROVIDER_CREDENTIALS } from "../src/backend/provider-drivers";

const OUT = resolve(import.meta.dirname, "../.openbot-build/integration-flap-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-integration-flap-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const processLog = join(root, "claude-processes.jsonl");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");

// Before the service modules load: the stores and the CLI search read these.
process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { NativeIntegrationAccess } = await import("../src/main/native-integration-access");
const { createNativeIntegrationCheck } = await import("../src/main/native-integration-changes");

// The stand-in for the Claude CLI. A message with "start the worker" starts one background
// subagent; a `finish-<pid>` file completes it. It logs its start, its MCP servers and its exit.
const STAND_IN_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("2.1.302 (Claude Code)\\n");
  process.exit(0);
}
if (args[0] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "claude@example.com" }) + "\\n");
  process.exit(0);
}
const values = (name) => args.flatMap((arg, index) =>
  arg === name ? [args[index + 1]] : arg.startsWith(name + "=") ? [arg.slice(name.length + 1)] : []);
const resume = values("--resume")[0] ?? null;
const sessionId = resume ?? values("--session-id")[0] ?? randomUUID();
const log = (entry) => fs.appendFileSync(${JSON.stringify(processLog)}, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
const servers = {};
for (const value of values("--mcp-config")) {
  const text = value.startsWith("{") ? value : fs.readFileSync(value, "utf8");
  Object.assign(servers, JSON.parse(text).mcpServers);
}
let logged = false;
let exited = false;
const exit = () => {
  if (exited) return;
  exited = true;
  log({ event: "exit" });
  process.exit(0);
};
process.on("SIGTERM", exit);
const write = (message) => process.stdout.write(JSON.stringify({ session_id: sessionId, uuid: randomUUID(), ...message }) + "\\n");
const say = (content) => write({ type: "assistant", parent_tool_use_id: null,
  message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content, stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
const result = () => write({ type: "result", subtype: "success", is_error: false, result: "Done.", duration_ms: 1,
  duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, permission_denials: [] });
const tool = "toolu_" + process.pid;
const task = "task-" + process.pid;
let running = false;
const turn = (start) => {
  if (start) {
    running = true;
    say([{ type: "tool_use", id: tool, name: "Agent",
      input: { description: "Worker", prompt: "Work.", subagent_type: "general-purpose", run_in_background: true } }]);
    write({ type: "system", subtype: "task_started", task_id: task, tool_use_id: tool, is_backgrounded: true,
      description: "Worker", task_type: "local_agent" });
    write({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: task, task_type: "local_agent" }] });
  }
  say([{ type: "text", text: "Done." }]);
  result();
};
setInterval(() => {
  if (!running || !fs.existsSync(${JSON.stringify(root)} + "/finish-" + process.pid)) return;
  running = false;
  write({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: tool, status: "completed",
    summary: "Worker done.", output_file: "" });
  write({ type: "system", subtype: "background_tasks_changed", tasks: [] });
  say([{ type: "text", text: "The worker is done." }]);
  result();
}, 25).unref();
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
    if (message.type === "control_request")
      process.stdout.write(JSON.stringify({ type: "control_response",
        response: { subtype: "success", request_id: message.request_id, response: {
          models: [{ value: "default", resolvedModel: ${JSON.stringify(CLAUDE_MODEL)}, displayName: "Claude", description: "" }],
          commands: [], account: { email: "claude@example.com" } } } }) + "\\n");
    else if (message.type === "user") {
      // Probe queries for models and usage get no message, so only chat sessions are logged.
      if (!logged) log({ event: "start", resume, sessionId, cwd: process.cwd(), servers });
      logged = true;
      turn(line.includes("start the worker"));
    }
  }
});
process.stdin.on("end", exit);
`;

// The upstream MCP servers. The proxy calls the global `fetch`, so no socket is needed for them.
let upstreamCalls = 0;
const realFetch = globalThis.fetch;
const UPSTREAMS = ["https://brain.mcpbox.dev", "https://rooms.mcpbox.dev", "https://notes.example.com"];
const stub = createServer((_request, response) => response.writeHead(404).end());
globalThis.fetch = Object.assign(
  (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!UPSTREAMS.includes(url.origin)) return realFetch(input, init);
    upstreamCalls += 1;
    return Promise.resolve(Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
  },
  { preconnect: realFetch.preconnect },
);

// The account: who is signed in, what the service says about integrations, and an owner's grant.
const signedIn = (id: string): CentralAuthState => ({
  status: "signed_in",
  user: { id, email: `${id}@example.com`, name: id, avatarUrl: null },
});
let state: CentralAuthState = signedIn("user_a");
let healthy = true;
let owner: { memberId: string; accountId: string } | null = null;
let grant: "none" | "live" | "lapsed" | "removed" = "none";
const access = new NativeIntegrationAccess({
  auth: {
    getState: () => state,
    integrationAccountsAvailable: () => healthy,
    requestIntegrationBearer: (userId: string) => Effect.succeed(Redacted.make(`token-${userId}`)),
  },
  owner: () => owner,
  joined: () => ({
    hasMemberGrant: () => grant === "live",
    memberGrantRevoked: () => grant === "removed",
    credentialForMember: (_member, request) => ({
      audience: request.audience,
      bearer: Effect.succeed(Redacted.make("token-owner")),
    }),
  }),
});

const signedInRows = new Set(["https://notes.example.com/mcp"]);
const oauth: McpOAuthAuthority = {
  accessToken: (url) => Effect.succeed(signedInRows.has(url) ? "token-notes" : null),
  refreshAccessToken: () => Effect.succeed(null),
  signIn: () => null,
  cancelSignIn: () => false,
  signInLink: () => null,
  signedIn: (url) => signedInRows.has(url),
  needsSignIn: () => false,
  hasSignIn: (url) => signedInRows.has(url),
  signInOffer: () => Effect.succeed("none"),
  signOut: (url) => Effect.sync(() => void signedInRows.delete(url)),
  forget: (url) => Effect.sync(() => void signedInRows.delete(url)),
  signInApp: () => null,
  saveSignInApp: () => Effect.succeed(false),
  removeSignInApp: () => Effect.succeed(false),
  redirectUrl: "openbot://mcp-auth",
};

interface Entry {
  pid: number;
  event: "start" | "exit";
  resume: string | null;
  cwd: string;
  servers: Record<string, { url?: string; headers?: Record<string, string> }>;
}
function entries(): Entry[] {
  try {
    return readFileSync(processLog, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}
const exited = (pid: number) => entries().some((entry) => entry.pid === pid && entry.event === "exit");

async function waitFor<T>(
  label: string,
  read: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

const report: { steps: string[]; passed: boolean; error?: string } = { steps: [], passed: false };
const passed = (name: string) => {
  report.steps.push(name);
  process.stdout.write(`ok - ${name}\n`);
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

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
const database = new PokebotsDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const withoutServer = new Set<string>();
const agents: InstanceType<typeof AgentService> = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "claude",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
  nativeIntegrations: access,
  mcpAgentAccess: (_server, agentId) => agentId === null || !withoutServer.has(agentId),
  credentials: {
    ...NO_PROVIDER_CREDENTIALS,
    mcpServers: (_agentId, audience) => agents.enabledMcpServers(undefined, audience),
    mcpOAuth: oauth,
  },
});
const check = createNativeIntegrationCheck({ access, agents });
const changed = async () => {
  const work = check();
  if (work) await runCauseEffect(work);
};

interface Chat {
  agentId: string;
  cwd: string;
}
const startsOf = (chat: Chat) => entries().filter((entry) => entry.event === "start" && entry.cwd === chat.cwd);
const subagents = async (chat: Chat) =>
  (await runCauseEffect(agents.readConversation(chat.agentId))).messages.flatMap((message) => message.subagents ?? []);
const idle = (chat: Chat) =>
  !agents
    .listQueue(chat.agentId)
    .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));

async function createChat(name: string, initialMessage: string): Promise<Chat> {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Checks integration changes.",
      avatarSeed: name,
      avatarHue: null,
      initialMessage,
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const chat = { agentId: agent.id, cwd: agent.workspacePath };
  await waitFor(`${name} to start`, () => startsOf(chat).length === 1);
  await waitFor(`${name} to end its first turn`, () => idle(chat));
  return chat;
}
/** A chat whose first turn left a background subagent. */
async function workingChat(name: string): Promise<{ chat: Chat; worker: Entry }> {
  const chat = await createChat(name, "Please start the worker.");
  await waitFor(`the card of ${name}`, async () => (await subagents(chat)).some((card) => card.status === "running"));
  const worker = startsOf(chat).at(-1);
  assert.ok(worker);
  return { chat, worker };
}
async function send(chat: Chat, text: string): Promise<void> {
  const receipt = await runCauseEffect(agents.sendMessage({ agentId: chat.agentId, text }));
  const id = receipt.deliveries[0]?.id ?? "";
  await waitFor(`"${text}" to complete`, () => mailbox.getDelivery(id)?.delivery.status === "completed");
}
async function finishWorker(chat: Chat, worker: Entry): Promise<void> {
  writeFileSync(join(root, `finish-${worker.pid}`), "");
  await waitFor("the card to complete", async () =>
    (await subagents(chat)).some((card) => card.status === "completed"),
  );
}
/** Whether the sign-in proxy passes a call of the session of `entry` on to the server. */
async function proxyAccepts(entry: Entry, server: string): Promise<boolean> {
  const config = entry.servers[server];
  assert.ok(config?.url && config.headers, `No ${server} server in the session.`);
  const before = upstreamCalls;
  const response = await realFetch(config.url, {
    method: "POST",
    headers: { ...config.headers, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  await response.text();
  return upstreamCalls > before;
}
async function reset(): Promise<void> {
  state = signedIn("user_a");
  healthy = true;
  owner = null;
  grant = "none";
  await changed();
}

try {
  await runCauseEffect(agents.initialize());

  {
    const { chat, worker } = await workingChat("flap");
    assert.equal(await proxyAccepts(worker, "second-brain"), true);
    healthy = false;
    await changed();
    assert.equal(exited(worker.pid), false, "An unavailable integration closed the process.");
    assert.equal(await proxyAccepts(worker, "second-brain"), false, "A call passed with no account.");
    healthy = true;
    await changed();
    assert.equal(exited(worker.pid), false);
    assert.equal(await proxyAccepts(worker, "second-brain"), true);
    await finishWorker(chat, worker);
    await send(chat, "Answer.");
    assert.deepEqual(
      startsOf(chat).map((entry) => entry.pid),
      [worker.pid],
      "A flap started a new process.",
    );
    passed("a flap keeps the process, and the subagent completes");
  }

  {
    await reset();
    const { chat, worker } = await workingChat("stays-off");
    healthy = false;
    await changed();
    assert.equal(exited(worker.pid), false);
    await finishWorker(chat, worker);
    await send(chat, "Answer.");
    assert.equal(exited(worker.pid), true);
    await send(chat, "Answer again.");
    assert.equal(startsOf(chat).length, 2, "The session refreshed more than once.");
    assert.equal(startsOf(chat)[1]?.resume !== null, true);
    passed("an off that stays refreshes once, after the subagent ends");
  }

  for (const [name, revoke] of [
    ["sign-out", () => ({ status: "signed_out" }) as const],
    ["switch", () => signedIn("user_b")],
  ] as const) {
    await reset();
    const { chat, worker } = await workingChat(name);
    assert.equal(await proxyAccepts(worker, "second-brain"), true);
    state = revoke();
    await changed();
    await waitFor(`the process to close on ${name}`, () => exited(worker.pid), 2_000);
    assert.equal(await proxyAccepts(worker, "second-brain"), false, `A call of the old session passed: ${name}.`);
    assert.ok((await subagents(chat)).every((card) => card.status === "stopped"));
    passed(`${name} closes the process at once and refuses the old session`);
  }

  {
    await reset();
    const saved = await runCauseEffect(
      agents.saveMcpServer({
        config: {
          id: "",
          name: "notes",
          transport: "http",
          enabled: true,
          command: "",
          args: [],
          env: [],
          envPassthrough: [],
          workingDirectory: "",
          url: "https://notes.example.com/mcp",
          headers: [],
        },
      }),
    );
    const { worker } = await workingChat("removed");
    const bystander = await workingChat("bystander");
    withoutServer.add(bystander.chat.agentId);
    assert.equal(await proxyAccepts(worker, "notes"), true);
    await runCauseEffect(agents.removeMcpServer({ mcpServerId: saved.find((row) => row.name === "notes")?.id ?? "" }));
    await waitFor("the process to close on a removed server", () => exited(worker.pid), 2_000);
    assert.equal(await proxyAccepts(worker, "notes"), false);
    assert.equal(exited(bystander.worker.pid), false, "An agent that lost nothing lost its subagent.");
    await finishWorker(bystander.chat, bystander.worker);
    passed("a removed server closes at once, and an agent without it keeps its work");
  }

  {
    await reset();
    const { worker } = await workingChat("escalation");
    healthy = false;
    await changed();
    assert.equal(exited(worker.pid), false);
    state = { status: "signed_out" };
    await changed();
    await waitFor("the process to close on escalation", () => exited(worker.pid), 2_000);
    passed("a sign-out during an off acts at once");
  }

  {
    await reset();
    const chat = await createChat("no-background", "Answer.");
    const session = startsOf(chat)[0];
    assert.ok(session);
    healthy = false;
    await changed();
    await waitFor("the idle process to close", () => exited(session.pid), 2_000);
    passed("an off with no background work refreshes at once");
  }

  {
    state = { status: "signed_out" };
    healthy = true;
    owner = { memberId: "member_owner", accountId: "user_owner" };
    grant = "live";
    await changed();
    const { worker } = await workingChat("owner-grant");
    grant = "lapsed";
    await changed();
    assert.equal(exited(worker.pid), false, "A lapsed grant closed the process.");
    assert.equal(await proxyAccepts(worker, "second-brain"), false);
    grant = "live";
    await changed();
    assert.equal(exited(worker.pid), false);
    grant = "removed";
    await changed();
    await waitFor("the process to close on a removed grant", () => exited(worker.pid), 2_000);
    passed("a lapsed owner grant waits, a removed one acts at once");
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  stub.close();
  globalThis.fetch = realFetch;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
