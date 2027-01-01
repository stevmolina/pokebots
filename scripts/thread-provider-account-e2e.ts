// Checks that one side thread can run on its own provider account, apart from its agent and the other threads.
// Runs the real agent service, account store and Team API on a temporary profile. A Codex app-server fixture
// logs the account folder of the process that runs each turn, so the check sees which account did the work.
// Run: bun scripts/thread-provider-account-e2e.ts
// Report: .openbot-build/thread-provider-account-e2e/report.json
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentTask, isAgentTask, isAgentTasksSnapshot } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { TEAM_APP_VERSION_HEADER, TEAM_PROTOCOL_VERSION_HEADER } from "@pokebots/contracts/team-protocol";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import {
  AGENT_THREAD_ACCOUNT_CAPABILITY,
  AGENT_THREAD_ACCOUNT_ROUTES,
  decodeAgentThreadAccounts,
} from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import { AGENT_THREAD_PENDING_RUNTIME_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import { AGENT_THREAD_RUNTIME_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import { optionalTeamEvent } from "@pokebots/contracts/team-protocol/optional-events";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { plugin } from "bun";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const OUT = resolve(import.meta.dirname, "../.openbot-build/thread-provider-account-e2e");
const HOST_VERSION = "0.0.0-e2e";
const fixtureRoot = process.env.OPENBOT_THREAD_ACCOUNT_FIXTURE_ROOT;
if (!fixtureRoot) {
  const root = await mkdtemp(join(tmpdir(), "openbot-thread-account-"));
  const home = join(root, "home");
  try {
    // Bun resolves os.homedir() at startup. The host and the provider adapters must see the fixture home.
    const child = Bun.spawn([process.execPath, import.meta.path], {
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENBOT_THREAD_ACCOUNT_FIXTURE_ROOT: root },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    process.exitCode = await child.exited;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  process.exit(process.exitCode ?? 0);
}
const root = fixtureRoot;
const userData = join(root, "user-data");
const home = join(root, "home");
const accountsRoot = join(root, "provider-accounts");
const ownHome = join(home, ".codex");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
process.env.CODEX_HOME = ownHome;
process.env.OPENBOT_CODEX_PATH = fakeCodex;

// The main process imports Electron for its windows and IPC. No check here opens a window.
plugin({
  name: "thread-account-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => HOST_VERSION, isPackaged: false, on: () => undefined },
        BrowserWindow: Object.assign(class extends Inert {}, { getAllWindows: () => [] }),
        MessageChannelMain: class extends Inert {},
        Notification: Object.assign(class extends Inert {}, { isSupported: () => false }),
        clipboard: {},
        dialog: {},
        ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: {},
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});

const { TeamApiServer } = await import("../src/main/team-api-server");
const { ProviderAccountsHost } = await import("../src/main/provider-accounts-host");
const { AGENT_ACCESS_FILE, AgentAccessStore } = await import("../src/main/agent-access-store");
const { agentTasksWireSnapshot } = await import("../src/main/team-api/agent-tasks-summary");
const { TeamStore } = await import("../src/main/team-store");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");

const MODEL = "gpt-6-luna";
const OTHER_MODEL = "gpt-6-sol";

/** A turn whose text has `HOLD <tag>` runs until the file `release-<tag>` is there. Each turn logs its account folder. */
const FAKE_CODEX = `#!/usr/bin/env node
const { appendFileSync, existsSync } = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const home = process.env.CODEX_HOME;
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
process.stdout.on("error", () => process.exit(0));
let count = 0;
const finish = (threadId, turnId) => {
  const item = { type: "agentMessage", id: "message-" + turnId, text: "Done.", phase: "final_answer" };
  write({ method: "item/completed", params: { threadId, turnId, item } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
};
const id = (kind) => kind + "-" + process.pid + "-" + ++count;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (!message.method || message.id === undefined) return;
  const params = message.params || {};
  const respond = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": return respond({});
    case "account/read": return respond({ account: { type: "chatgpt", email: home.split("/").at(-1).replace(".", "") + "@example.invalid" } });
    case "account/rateLimits/read": return respond({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return respond({ data: [{ model: ${JSON.stringify(MODEL)}, displayName: "Luna" }, { model: ${JSON.stringify(OTHER_MODEL)}, displayName: "Sol" }] });
    case "plugin/list": return respond({ marketplaces: [] });
    case "config/read": return respond({ config: { mcp_servers: {} }, layers: [] });
    case "config/batchWrite": return respond({});
    case "thread/start": return respond({ thread: { id: id("thread"), turns: [] } });
    case "thread/resume":
    case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "thread/unsubscribe": return respond({ status: "Unsubscribed" });
    case "thread/turns/list":
    case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "turn/interrupt":
      respond({});
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    case "turn/start": {
      const turnId = id("turn");
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      const tag = [...text.matchAll(/(HOLD|RUN) ([A-Z0-9-]+)/g)].at(-1);
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
      if (tag) appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify({ tag: tag[2], home, pid: process.pid, model: params.model ?? null }) + "\\n");
      if (!tag || tag[1] === "RUN") return setTimeout(() => finish(params.threadId, turnId), 20);
      const timer = setInterval(() => {
        if (!existsSync(${JSON.stringify(join(root, "release-"))} + tag[2])) return;
        clearInterval(timer);
        finish(params.threadId, turnId);
      }, 20);
      return;
    }
    default: return write({ id: message.id, error: { code: -32601, message: "Method not found" } });
  }
});
`;

const unused = () => Effect.die(new Error("Not used by this check."));
const agentBrowser: AgentBrowserHost = {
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
const teamBrowser: TeamApiBrowser = {
  listTabs: () => [],
  getControlState: () => ({ sessions: [] }),
  open: unused,
  activate: unused,
  navigate: unused,
  reload: unused,
  stop: unused,
  setColorScheme: unused,
  takeUserControl: unused,
  startTeach: unused,
  stopTeach: () => [],
  releaseUserControl: () => {},
  releaseUserControlHeldBy: () => {},
  releaseUserControlRefused: () => {},
  close: unused,
  capturePreview: unused,
  setVisible: unused,
  getDisplayState: () => ({ tabs: [], activeTabId: null }),
  loadUrl: unused,
  isPrivate: () => false,
  startView: unused,
  dispatchViewInput: unused,
  copyViewSelection: unused,
  importSignIn: unused,
};

const owner = { username: "test-owner", password: "e2e-owner-password" };
const member = { username: "test-member", password: "e2e-member-password" };
const accountsPath = join(userData, "openbot-provider-accounts-v1.json");

/** One run of the host on the profile. A second one after `stop` is a restart. */
async function startHost() {
  const accounts = new ProviderAccountStore(accountsPath, accountsRoot);
  await runCauseEffect(accounts.load());
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  const team = new TeamStore(join(userData, "team.json"));
  const agentAccess = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
  const agents = new AgentService({
    store,
    mailbox,
    browser: agentBrowser,
    sidebarLayout,
    providerAccounts: accounts,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    memoryReviewInterval: () => 0,
  });
  const base = {
    store: team,
    agents,
    mailbox,
    browser: teamBrowser,
    sidebarLayout,
    appVersion: HOST_VERSION,
    hiddenAgents: agents,
    agentAccess,
    agentTasks: agents,
    channels: agents.channels,
  };
  const server = new TeamApiServer({
    ...base,
    providerAccounts: new ProviderAccountsHost({
      service: agents,
      browser: { openPrivate: unused, privateTab: () => null, close: () => Effect.void },
    }),
  });
  await runCauseEffect(team.initialize());
  await runCauseEffect(agentAccess.load());
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(agents.initialize());
  return {
    accounts,
    agents,
    database,
    server,
    store,
    team,
    async stop() {
      await runCauseEffect(server.stop());
      await runCauseEffect(agents.stop());
      database.close();
    },
  };
}

let port = 0;
async function call(
  path: string,
  expected: number,
  token?: string,
  body?: TeamProtocolV2Json,
  capabilities: readonly string[] = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10),
): Promise<TeamProtocolV2Json> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
      [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
      ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, capabilities),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  assert.equal(response.status, expected, `${path} returned ${response.status}: ${text}`);
  return text ? decodeTeamProtocolV2Json(JSON.parse(text)) : null;
}

async function login(credentials: typeof owner): Promise<string> {
  const session = await call(TEAM_API_ROUTES.auth.login, 200, undefined, credentials);
  assert.ok(isDynamicRecord(session) && isString(session.sessionToken));
  return session.sessionToken;
}

async function waitFor<T>(name: string, read: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < deadline, `Timed out waiting for ${name}.`);
    await Bun.sleep(25);
  }
}

const turnEntry = z.object({ tag: z.string(), home: z.string(), pid: z.number(), model: z.string().nullable() });
async function turns() {
  const log = await readFile(fakeLog, "utf8").catch(() => "");
  return log
    .split("\n")
    .slice(0, -1)
    .map((line) => turnEntry.parse(JSON.parse(line)));
}
const turn = (tag: string) =>
  waitFor(`the turn ${tag}`, async () => (await turns()).find((entry) => entry.tag === tag));
const release = (tag: string) => writeFile(join(root, `release-${tag}`), "");

const checks: string[] = [];
const report: { passed: boolean; checks: string[]; turns?: { tag: string; account: string }[]; error?: string } = {
  passed: false,
  checks,
};
const pass = (name: string) => {
  checks.push(name);
  process.stdout.write(`ok ${name}\n`);
};

let host: Awaited<ReturnType<typeof startHost>> | undefined;
const names = new Map<string, string>([[ownHome, "own sign-in"]]);
try {
  await mkdir(userData, { recursive: true });
  await mkdir(ownHome, { recursive: true });
  await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
  const setup = new ProviderAccountStore(accountsPath, accountsRoot);
  await runCauseEffect(setup.load());
  const makeAccount = async (label: string) => {
    const account = await runCauseEffect(setup.create("codex"));
    assert.ok(account);
    await runCauseEffect(setup.rename("codex", account.id, label));
    names.set(setup.home(account), label);
    return { id: account.id, home: setup.home(account) };
  };
  const work = await makeAccount("Work");
  const usa = await makeAccount("USA");

  host = await startHost();
  let { agents, store } = host;
  await runCauseEffect(host.team.configure("Thread account E2E", owner.username, owner.password));
  port = await runCauseEffect(host.server.start());
  const agent = await runCauseEffect(
    agents.createAgentProfile({
      name: "Writer",
      description: "",
      avatarSeed: "writer",
      avatarHue: null,
      provider: "codex",
      model: MODEL,
    }),
  );
  const agentId = agent.id;
  let ownerToken = await login(owner);
  const invite = await runCauseEffect(host.team.createInvite("member"));
  await call(TEAM_API_ROUTES.join.server, 201, undefined, { inviteToken: invite.token, ...member });
  let memberToken = await login(member);

  const runtime = { provider: "codex", model: MODEL, reasoningEffort: "medium" } as const;
  const start = async (text: string, accountId: string) => {
    const task = await call(AGENT_THREAD_ACCOUNT_ROUTES.start, 200, ownerToken, {
      agentId,
      text,
      attachmentDraftIds: [],
      ...runtime,
      providerAccountId: accountId,
    });
    assert.ok(isAgentTask(task));
    return task.id;
  };
  const send = (taskId: string, text: string) =>
    call(AGENT_TASKS_ROUTES.send, 202, ownerToken, { agentId, taskId, text });
  const task = (taskId: string): AgentTask => {
    const found = agents.listTasks(agentId).tasks.find(({ id }) => id === taskId);
    assert.ok(found);
    return found;
  };
  const idle = (taskId: string) =>
    waitFor(`${taskId} to be idle`, () => (task(taskId).state === "idle" ? task(taskId) : undefined));
  const update = (taskId: string, accountId: string | null, status = 200, token = ownerToken) =>
    call(AGENT_THREAD_ACCOUNT_ROUTES.update, status, token, {
      agentId,
      taskId,
      ...runtime,
      providerAccountId: accountId,
    });
  const listed = async () =>
    decodeAgentThreadAccounts(await call(AGENT_THREAD_ACCOUNT_ROUTES.list, 200, ownerToken, { agentIds: [agentId] }));

  // Two threads and a sibling that follows the agent, all at the same time.
  const workTask = await start("HOLD WORK-1", work.id);
  const usaTask = await start("HOLD USA-1", usa.id);
  const siblingStart = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, { agentId, text: "HOLD SIBLING-1" });
  assert.ok(isAgentTask(siblingStart));
  const sibling = siblingStart.id;
  const [workTurn, usaTurn, siblingTurn] = await Promise.all([turn("WORK-1"), turn("USA-1"), turn("SIBLING-1")]);
  assert.equal(workTurn.home, work.home);
  assert.equal(usaTurn.home, usa.home);
  assert.equal(siblingTurn.home, ownHome);
  assert.equal(new Set([workTurn.pid, usaTurn.pid, siblingTurn.pid]).size, 3);
  const threads = [workTask, usaTask, sibling];
  await waitFor("all three turns at once", () => threads.every((id) => task(id).activeTurnId) || undefined);
  pass("two threads run at the same time on two accounts, and a sibling runs on the agent's");
  assert.equal(store.get(agentId)?.providerAccountId, undefined);
  assert.equal(task(sibling).runtime ?? null, null);
  pass("the agent and the sibling keep their own choice");

  // Another member sees the model of the threads and no account.
  const accountIds = [work.id, usa.id];
  assert.deepEqual(new Set((await listed()).map((entry) => entry.accountId)), new Set(accountIds));
  await call(AGENT_THREAD_ACCOUNT_ROUTES.list, 403, memberToken, { agentIds: [agentId] });
  await update(sibling, work.id, 403, memberToken);
  await call(AGENT_THREAD_ACCOUNT_ROUTES.start, 403, memberToken, {
    agentId,
    text: "RUN MEMBER",
    attachmentDraftIds: [],
    ...runtime,
    providerAccountId: work.id,
  });
  for (const token of [memberToken, ownerToken])
    for (const path of [
      AGENT_TASKS_ROUTES.list,
      AGENT_THREAD_RUNTIME_ROUTES.list,
      AGENT_THREAD_PENDING_RUNTIME_ROUTES.list,
    ]) {
      const answer = JSON.stringify(await call(path, 200, token, { agentId }));
      for (const id of accountIds) assert.ok(!answer.includes(id), `${path} names an account.`);
    }
  const taskEvent = { type: "agent-tasks-changed", snapshot: agentTasksWireSnapshot(agents.listTasks(agentId)) };
  assert.ok(JSON.stringify(taskEvent).includes(work.id));
  const sentEvent = JSON.stringify(optionalTeamEvent(taskEvent, { agentTaskActivity: true }));
  assert.ok(sentEvent.includes(workTask));
  for (const id of accountIds) assert.ok(!sentEvent.includes(id), "The task event names an account.");
  const answers = JSON.stringify(await listed());
  assert.ok(!answers.includes(accountsRoot) && !answers.includes("example.invalid"));
  pass("a member cannot read or choose an account, and the released routes and events name none");

  // The released route keeps its shape: it refuses the new field, and a model change keeps the account.
  await call(AGENT_THREAD_RUNTIME_ROUTES.update, 400, ownerToken, {
    agentId,
    taskId: workTask,
    ...runtime,
    providerAccountId: usa.id,
  });
  await call(
    AGENT_THREAD_ACCOUNT_ROUTES.list,
    400,
    ownerToken,
    { agentIds: [agentId] },
    teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10).filter((value) => value !== AGENT_THREAD_ACCOUNT_CAPABILITY),
  );
  pass("the released routes and a client without the capability work as before");

  // A choice during a turn waits for its end.
  await update(sibling, usa.id);
  assert.equal(task(sibling).pendingRuntime?.providerAccountId, usa.id);
  await send(sibling, "RUN SIBLING-2");
  for (const tag of ["WORK-1", "USA-1", "SIBLING-1"]) await release(tag);
  assert.equal((await turn("SIBLING-2")).home, usa.home);
  await Promise.all([workTask, usaTask, sibling].map(idle));
  pass("an account chosen during a turn applies to the next message");

  await call(AGENT_THREAD_RUNTIME_ROUTES.update, 200, memberToken, { agentId, taskId: workTask, model: OTHER_MODEL });
  assert.equal(task(workTask).runtime?.providerAccountId, work.id);
  await send(workTask, "RUN WORK-MODEL");
  const modelTurn = await turn("WORK-MODEL");
  assert.equal(modelTurn.home, work.home);
  assert.equal(modelTurn.model, OTHER_MODEL);
  await idle(workTask);
  pass("a model change through the released route keeps the account of the thread");

  await update(workTask, "a0000000000000000", 409);
  assert.equal(task(workTask).runtime?.providerAccountId, work.id);
  pass("an unknown account is refused and changes nothing");

  // An agent on an account: a thread that names the own sign-in stays on the own sign-in.
  await runCauseEffect(agents.updateAgent({ agentId, providerAccountId: usa.id }));
  const ownTask = await start("RUN OWN-1", "default");
  assert.equal((await turn("OWN-1")).home, ownHome);
  await idle(ownTask);
  await send(workTask, "RUN WORK-2");
  assert.equal((await turn("WORK-2")).home, work.home);
  await idle(workTask);
  assert.equal(store.get(agentId)?.providerAccountId, usa.id);
  await runCauseEffect(agents.updateAgent({ agentId, providerAccountId: null }));
  pass("an agent that changes its account does not move the threads that chose theirs");

  // The choice is in the database, so it survives a restart.
  await host.stop();
  host = await startHost();
  ({ agents, store } = host);
  port = await runCauseEffect(host.server.start());
  ownerToken = await login(owner);
  memberToken = await login(member);
  assert.equal(task(workTask).runtime?.providerAccountId, work.id);
  assert.equal(task(usaTask).runtime?.providerAccountId, usa.id);
  await Promise.all([send(workTask, "HOLD WORK-3"), send(usaTask, "HOLD USA-3")]);
  assert.equal((await turn("WORK-3")).home, work.home);
  assert.equal((await turn("USA-3")).home, usa.home);
  pass("both threads keep their accounts after a restart");

  await assert.rejects(runCauseEffect(agents.removeProviderAccount("codex", work.id)));
  assert.ok(host.accounts.get("codex", work.id));
  await release("WORK-3");
  await release("USA-3");
  await Promise.all([workTask, usaTask].map(idle));
  pass("an account that a running thread uses cannot be removed");

  // "Use the agent's model" gives the thread back to its agent.
  await call(AGENT_THREAD_RUNTIME_ROUTES.update, 200, ownerToken, { agentId, taskId: usaTask, inherit: true });
  assert.equal(task(usaTask).runtime ?? null, null);
  await send(usaTask, "RUN USA-INHERITED");
  assert.equal((await turn("USA-INHERITED")).home, ownHome);
  await idle(usaTask);
  await update(usaTask, usa.id);
  await update(usaTask, null);
  await send(usaTask, "RUN USA-CLEARED");
  assert.equal((await turn("USA-CLEARED")).home, ownHome);
  await idle(usaTask);
  assert.ok(!(await listed()).some((entry) => entry.taskId === usaTask));
  pass("a reset returns the thread to the account of its agent");

  // A removed account runs nothing: no other account does the work of the thread.
  await runCauseEffect(agents.removeProviderAccount("codex", work.id));
  const before = (await turns()).length;
  await call(AGENT_TASKS_ROUTES.send, 202, ownerToken, { agentId, taskId: workTask, text: "RUN REMOVED" });
  await waitFor("the refusal", () => {
    const { state, outcome, error, hold } = task(workTask);
    return state === "idle" && (outcome === "failed" || error || hold) ? true : undefined;
  });
  assert.equal((await turns()).length, before);
  await update(workTask, usa.id);
  await send(workTask, "RUN RECOVERED");
  assert.equal((await turn("RECOVERED")).home, usa.home);
  pass("a thread of a removed account does not run on another one until the person chooses it");

  const snapshot = await call(AGENT_TASKS_ROUTES.list, 200, memberToken, { agentId });
  assert.ok(isAgentTasksSnapshot(snapshot));
  report.turns = (await turns()).map((entry) => ({ tag: entry.tag, account: names.get(entry.home) ?? "unknown" }));
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await host?.stop().catch(() => undefined);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
