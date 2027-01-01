// Runs the real host, its agent service and its Team API on a temporary profile, with a Codex app-server
// fixture. Checks that the host archives idle side threads by itself (`thread-auto-archive-v1`): after
// the idle time, when the linked GitHub pull requests are merged, and to make room for a new thread. A
// busy thread stays open. The setting route is checked through the Team API.
// Run: bun scripts/thread-auto-archive-e2e.ts. Report: .openbot-build/thread-auto-archive-e2e/report.json.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_PROVIDERS,
  type AgentTask,
  CONVERSATION_PLAN_ITEM_TYPE,
  isAgentTask,
  isAgentTasksSnapshot,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { TEAM_APP_VERSION_HEADER, TEAM_PROTOCOL_VERSION_HEADER } from "@pokebots/contracts/team-protocol";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_READS_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import { MESSAGE_PINS_ROUTES } from "@pokebots/contracts/team-protocol/message-pins-v1";
import {
  THREAD_AUTO_ARCHIVE_CAPABILITY,
  THREAD_AUTO_ARCHIVE_ROUTES,
} from "@pokebots/contracts/team-protocol/thread-auto-archive-v1";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { sourceText } from "@pokebots/i18n/source";
import { plugin } from "bun";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const OUT = resolve(import.meta.dirname, "../.openbot-build/thread-auto-archive-e2e");
const HOST_VERSION = "0.0.0-e2e";
const DAY_MS = 24 * 60 * 60_000;
const fixtureRoot = process.env.OPENBOT_THREAD_AUTO_ARCHIVE_FIXTURE_ROOT;
if (!fixtureRoot) {
  const root = await mkdtemp(join(tmpdir(), "openbot-thread-auto-archive-"));
  const home = join(root, "home");
  try {
    // Bun resolves os.homedir() at startup. The host and provider adapters must see the fixture home.
    const child = Bun.spawn([process.execPath, import.meta.path], {
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENBOT_THREAD_AUTO_ARCHIVE_FIXTURE_ROOT: root },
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
const fakeCodex = join(root, "codex");
await mkdir(home, { recursive: true });
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;

// The main process imports Electron for its windows and IPC. No check here opens a window.
plugin({
  name: "thread-auto-archive-electron-boundary",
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
const { AGENT_ACCESS_FILE, AgentAccessStore } = await import("../src/main/agent-access-store");
const { TeamStore } = await import("../src/main/team-store");
const { createThreadAutoArchiveControl, GitHubPullRequestStates, ThreadAutoArchiveScheduler } = await import(
  "../src/main/thread-auto-archive"
);
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { AgentThreadStore } = await import("../src/backend/agent-threads/agent-thread-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");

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

// "RUN <tag>" ends the turn at once. "HOLD <tag>" keeps it running until the test writes release-<tag>.
const FAKE_CODEX = `#!/usr/bin/env node
const { existsSync, watchFile, unwatchFile } = require("node:fs");
const { createInterface } = require("node:readline");
const { join } = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
let threads = 0;
let turns = 0;
const background = new Set();
const pendingCalls = new Map();
const finish = (threadId, turnId, text, status = "completed") => {
  if (text) write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" } } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const pending = pendingCalls.get(message.id);
  if (!message.method && pending) {
    pendingCalls.delete(message.id);
    return finish(pending.threadId, pending.turnId, JSON.stringify(message.result || message.error));
  }
  const respond = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": return respond({});
    case "account/read": return respond({ account: { type: "chatgpt", email: "fixture@example.test" } });
    case "account/rateLimits/read": return respond({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return respond({ data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] });
    case "plugin/list": return respond({ marketplaces: [] });
    case "config/read": return respond({
      config: { mcp_servers: {} },
      layers: [{ name: { type: "user", file: join(process.env.CODEX_HOME, "config.toml") }, version: "fixture", config: {} }],
    });
    case "hooks/list": return respond({ data: [] });
    case "config/batchWrite":
    case "thread/name/set":
    case "thread/archive": return respond({});
    case "thread/start": return respond({ thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } });
    case "thread/unsubscribe":
      respond({ status: "unsubscribed" });
      return write({ method: "thread/closed", params: { threadId: params.threadId } });
    case "thread/turns/list":
    case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "thread/backgroundTerminals/list": return respond({ data: background.has(params.threadId) ? [{}] : [], nextCursor: null });
    case "thread/resume":
    case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "turn/start": {
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      const work = [...text.matchAll(/^(RUN|HOLD|BACKGROUND|STARTTASK) ([A-Z0-9-]+)/gm)].at(-1);
      if (work?.[1] === "BACKGROUND") {
        background.add(threadId);
        return setImmediate(() => finish(threadId, turnId, "Background terminal started."));
      }
      if (work?.[1] === "STARTTASK") {
        const id = "tool-" + turnId;
        pendingCalls.set(id, { threadId, turnId });
        return write({ id, method: "item/tool/call", params: {
          threadId, turnId, callId: id, namespace: "openbot", tool: "start_task",
          arguments: { title: "Started by agent", brief: "RUN STARTED-BY-AGENT" },
        } });
      }
      if (!work || work[1] === "RUN") return setImmediate(() => finish(threadId, turnId, "Done."));
      const file = join(${JSON.stringify(root)}, "release-" + work[2]);
      const release = () => {
        if (!existsSync(file)) return;
        unwatchFile(file, release);
        finish(threadId, turnId, "Done.");
      };
      watchFile(file, { interval: 50 }, release);
      return;
    }
    case "turn/interrupt":
      respond({});
      return finish(params.threadId, params.turnId, null, "interrupted");
    default:
      if (message.id !== undefined) write({ id: message.id, error: { code: -32601, message: "Method not found" } });
  }
});
`;
await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });

const database = new PokebotsDatabase(userData);
const store = new AgentStore(userData, home, database);
const threads = new AgentThreadStore(database);
const mailbox = new MailboxStore(userData, store.sharedRoot, database);
const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "team.json"));
const agentAccess = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
const preferencePath = join(userData, "openbot-thread-auto-archive-v1.json");
const threadAutoArchive = createThreadAutoArchiveControl(preferencePath);
const owner = { username: "test-owner", password: "e2e-owner-password" };
const member = { username: "test-member", password: "e2e-member-password" };

const agents = new AgentService({
  store,
  mailbox,
  browser: agentBrowser,
  sidebarLayout,
  preferredProvider: "codex",
  requestTimeoutMs: 2500,
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  memoryReviewInterval: () => 0,
  hostTurnLimits: { turnLimit: () => "unlimited", agentTaskLimit: () => 8 },
});
const server = new TeamApiServer({
  store: team,
  agents,
  mailbox,
  browser: teamBrowser,
  sidebarLayout,
  appVersion: HOST_VERSION,
  hiddenAgents: agents,
  agentAccess,
  agentTasks: agents,
  admin: { threadAutoArchive },
});

// GitHub: pull request 7 is merged, 8 is open. Each request is recorded, with whether it had the token.
const githubRequests: Array<{ path: string; authorized: boolean }> = [];
const fixtureToken = "ghu_fixture_connection_token";
const githubFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  githubRequests.push({ path: url.pathname, authorized: headers.get("authorization") === `Bearer ${fixtureToken}` });
  if (url.pathname === "/repos/acme/widgets/pulls/7")
    return Response.json({ state: "closed", merged: true, merged_at: "2026-11-20T10:00:00Z" });
  if (url.pathname === "/repos/acme/widgets/pulls/8") return Response.json({ state: "open", merged: false });
  return new Response("{}", { status: 404 });
};
let clock = Date.now();
const scheduler = new ThreadAutoArchiveScheduler({
  preference: () => threadAutoArchive.get(),
  sweep: (policy) => agents.autoArchiveThreads(policy),
  pullRequests: new GitHubPullRequestStates({
    connectionToken: () => Effect.succeed(fixtureToken),
    fetch: githubFetch,
    ghPath: null,
    now: () => clock,
  }),
  now: () => clock,
});

interface Report {
  passed: boolean;
  checks: {
    workerReplyOwnership?: boolean;
    settingRoute?: { default: string; memberRefused: number; invalid: number; saved: boolean };
    mergedPullRequestArchives?: { archived: string; githubCalls: number; cachedSecondSweep: boolean };
    idleArchives?: { archived: number; busyStaysOpen: boolean };
    statusReads?: { awaitedScans: number; queueReads: number; refreshedAfterCancel: boolean };
    skippedScans?: { recent: number; settled: number };
    restore?: boolean;
    makeRoom?: { limit: number; archivedOldestIdle: string };
    allProtectedRefuses?: { status: number; open: number };
    protectedBy?: Record<string, readonly string[]>;
    routineDeletionKeepsUnread?: boolean;
    routineFallBackAtCapacity?: boolean;
  };
  error?: string;
}
const report: Report = { passed: false, checks: {} };
let port: number;
async function request(path: string, token: string | undefined, body?: TeamProtocolV2Json) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
      [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
      ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? decodeTeamProtocolV2Json(JSON.parse(text)) : null };
}
async function call(path: string, expected: number, token?: string, body?: TeamProtocolV2Json) {
  const result = await request(path, token, body);
  assert.equal(result.status, expected, `${path} returned ${result.status}: ${JSON.stringify(result.body)}`);
  return result.body;
}
async function login(credentials: typeof owner) {
  const session = await call(TEAM_API_ROUTES.auth.login, 200, undefined, credentials);
  assert.ok(isDynamicRecord(session) && isString(session.sessionToken));
  return session.sessionToken;
}
async function waitFor<T>(name: string, read: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < deadline, `Timed out waiting for ${name}.`);
    await Bun.sleep(30);
  }
}

const failures: unknown[] = [];
try {
  await mkdir(userData, { recursive: true });
  await runCauseEffect(threadAutoArchive.load());
  await runCauseEffect(team.initialize());
  await runCauseEffect(team.configure("Thread Archive E2E Host", owner.username, owner.password));
  assert.equal(await runCauseEffect(agentAccess.load()), true);
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(agents.initialize());
  port = await runCauseEffect(server.start());
  const ownerToken = await login(owner);
  const invite = await runCauseEffect(team.createInvite("member"));
  await call(TEAM_API_ROUTES.join.server, 201, undefined, { inviteToken: invite.token, ...member });
  const memberToken = await login(member);

  // The setting, through the Team API. Only an owner or admin reads or changes it.
  const serves = await call(TEAM_API_ROUTES.compatibility, 200);
  assert.ok(JSON.stringify(serves).includes(THREAD_AUTO_ARCHIVE_CAPABILITY), "The host serves the capability.");
  assert.deepEqual(await call(THREAD_AUTO_ARCHIVE_ROUTES.settings, 200, ownerToken, {}), {
    idleDays: 1,
    mergedPullRequests: true,
  });
  assert.equal((await request(THREAD_AUTO_ARCHIVE_ROUTES.settings, memberToken, {})).status, 403);
  assert.equal(
    (await request(THREAD_AUTO_ARCHIVE_ROUTES.update, memberToken, { idleDays: 0, mergedPullRequests: false })).status,
    403,
  );
  assert.equal(
    (await request(THREAD_AUTO_ARCHIVE_ROUTES.update, ownerToken, { idleDays: 2, mergedPullRequests: true })).status,
    400,
  );
  assert.deepEqual(
    await call(THREAD_AUTO_ARCHIVE_ROUTES.update, 200, ownerToken, { idleDays: 7, mergedPullRequests: false }),
    { idleDays: 7, mergedPullRequests: false },
  );
  const reloaded = createThreadAutoArchiveControl(preferencePath);
  await runCauseEffect(reloaded.load());
  assert.deepEqual(reloaded.get(), { idleDays: 7, mergedPullRequests: false });
  report.checks.settingRoute = { default: "1 day + pull requests", memberRefused: 403, invalid: 400, saved: true };

  const create = (name: string) =>
    runCauseEffect(
      agents.createAgentProfile({
        name,
        description: name,
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        provider: "codex",
      }),
    );
  const agent = await create("Worker");
  const list = async (agentId: string): Promise<AgentTask[]> => {
    const snapshot = await call(AGENT_TASKS_ROUTES.list, 200, ownerToken, { agentId });
    assert.ok(isAgentTasksSnapshot(snapshot));
    return snapshot.tasks;
  };
  const start = async (agentId: string, text: string): Promise<AgentTask> => {
    const started = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, { agentId, text });
    assert.ok(isAgentTask(started));
    return started;
  };
  const stateOf = async (agentId: string, taskId: string) =>
    (await list(agentId)).find(({ id }) => id === taskId)?.state;
  const settled = (agentId: string, taskIds: string[], state: AgentTask["state"]) =>
    waitFor(`${taskIds.length} threads ${state}`, async () => {
      const tasks = await list(agentId);
      return taskIds.every((taskId) => tasks.find(({ id }) => id === taskId)?.state === state) ? true : undefined;
    });

  async function markRead(agentId: string, taskId: string, token = ownerToken) {
    const task = threads.task(taskId);
    assert.ok(task);
    const message = database
      .readConversation(agentId, task.threadId)
      .messages.findLast(({ author }) => author === "assistant");
    assert.ok(message);
    await call(AGENT_THREAD_READS_ROUTES.mark, 200, token, {
      agentId,
      taskId,
      throughMessageId: message.id,
    });
    return message.id;
  }

  function seedThread(agentId: string, title: string, routineId?: string) {
    return threads.create({
      agentId,
      title,
      origin: "agent",
      titleSource: "agent",
      ...(routineId ? { routineId } : {}),
    });
  }

  const mergedLink = "https://github.com/acme/widgets/pull/7";
  const protectedTasks = new Map<string, string>();
  for (const [reason, command] of [
    ["unread output", "RUN UNREAD"],
    ["pinned message", "RUN PINNED"],
    ["unfinished plan", "RUN UNFINISHED"],
    ["provider background work", "BACKGROUND TERMINAL"],
    ["awaited reply", "RUN AWAITED-REPLY"],
    ["active turn", "HOLD ACTIVE-TURN"],
  ] as const) {
    const task = seedThread(agent.id, reason);
    protectedTasks.set(reason, task.taskId);
    await call(AGENT_TASKS_ROUTES.send, 202, ownerToken, {
      agentId: agent.id,
      taskId: task.taskId,
      text: `${command} ${mergedLink}`,
    });
    await settled(agent.id, [task.taskId], reason === "active turn" ? "running" : "idle");
    if (reason === "active turn") continue;
    if (reason === "unread output") {
      const beforeOutput = database
        .readConversation(agent.id, task.threadId)
        .messages.find(({ author }) => author === "user");
      assert.ok(beforeOutput);
      await call(AGENT_THREAD_READS_ROUTES.mark, 200, ownerToken, {
        agentId: agent.id,
        taskId: task.taskId,
        throughMessageId: beforeOutput.id,
      });
      await markRead(agent.id, task.taskId, memberToken);
      continue;
    }
    if (reason === "unfinished plan") {
      const conversation = database.readConversation(agent.id, task.threadId);
      const answer = conversation.messages.findLast(({ author }) => author === "assistant");
      assert.ok(answer?.turnId);
      conversation.messages.push({
        id: `${answer.turnId}:plan`,
        turnId: answer.turnId,
        author: "assistant",
        itemType: CONVERSATION_PLAN_ITEM_TYPE,
        text: "- [ ] Choose a direction",
        createdAt: answer.createdAt,
        status: "completed",
      });
      database.persistConversation(conversation, "conversation.snapshot-updated");
      assert.equal(threads.hasUnfinishedPlan(task.threadId), true);
    }
    const messageId = await markRead(agent.id, task.taskId);
    if (reason === "pinned message") {
      await call(MESSAGE_PINS_ROUTES.set, 200, ownerToken, {
        agentId: agent.id,
        taskId: task.taskId,
        messageId,
        pinned: true,
      });
    }
    if (reason === "awaited reply") {
      const teammate = await create("Teammate");
      await runCauseEffect(
        mailbox.enqueue({
          sender: { kind: "agent", agentId: agent.id },
          senderTaskId: task.taskId,
          recipientAgentIds: [teammate.id],
          text: "Please report back.",
        }),
      );
      assert.ok(mailbox.awaitedThreadRequests().some((request) => request.taskId === task.taskId));
    }
  }
  const routine = agents.createRoutine({
    agentId: agent.id,
    name: "Scheduled side thread",
    instruction: "RUN ROUTINE",
    active: true,
    runIn: "thread",
    schedule: { kind: "daily", time: "10:00" },
    timezone: "UTC",
  });
  const scheduled = seedThread(agent.id, routine.name, routine.id);
  await call(AGENT_TASKS_ROUTES.send, 202, ownerToken, {
    agentId: agent.id,
    taskId: scheduled.taskId,
    text: `RUN SCHEDULED ${mergedLink}`,
  });
  await settled(agent.id, [scheduled.taskId], "idle");
  await markRead(agent.id, scheduled.taskId);
  protectedTasks.set("scheduled routine", scheduled.taskId);
  const assertProtected = () => {
    for (const [reason, taskId] of protectedTasks) assert.equal(threads.task(taskId)?.closedAt, null, reason);
  };
  const reportProtection = (path: string) => {
    assertProtected();
    report.checks.protectedBy ??= {};
    report.checks.protectedBy[path] = [...protectedTasks.keys()];
  };

  const idleOne = await start(agent.id, "RUN IDLE-ONE");
  const idleTwo = await start(agent.id, "RUN IDLE-TWO");
  const busy = await start(agent.id, "HOLD BUSY");
  const merged = await start(agent.id, "RUN PR-MERGED fixed in https://github.com/acme/widgets/pull/7");
  const open = await start(agent.id, "RUN PR-OPEN see https://github.com/acme/widgets/pull/8");
  const mixed = await start(
    agent.id,
    "RUN PR-MIXED https://github.com/acme/widgets/pull/7 and https://github.com/acme/widgets/pull/8",
  );
  await settled(agent.id, [idleOne.id, idleTwo.id, merged.id, open.id, mixed.id], "idle");
  await settled(agent.id, [busy.id], "running");
  for (const task of [idleOne, idleTwo, merged, open, mixed]) await markRead(agent.id, task.id);

  // A single status read spans both the worker and its teammate. Only the queued task needs its queue.
  const queued = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "user" },
      recipientAgentIds: [agent.id],
      taskId: idleOne.id,
      text: "Queued request",
    }),
  );
  const delivery = queued.deliveries[0];
  assert.ok(delivery);
  const readAwaited = mailbox.awaitedThreadRequests.bind(mailbox);
  const readQueue = mailbox.taskQueue.bind(mailbox);
  let awaitedScans = 0;
  let queueReads = 0;
  mailbox.awaitedThreadRequests = () => {
    awaitedScans++;
    return readAwaited();
  };
  mailbox.taskQueue = (agentId, taskId) => {
    queueReads++;
    return readQueue(agentId, taskId);
  };
  try {
    const facts = agents.threadSettlementFacts();
    const status = (id: string | undefined) => facts.find((fact) => fact.threadId === id)?.status;
    assert.equal(status(busy.id), "busy");
    assert.equal(status(protectedTasks.get("awaited reply")), "busy");
    assert.equal(status(idleOne.id), "busy");
    assert.equal(status(idleTwo.id), "completed");
    assert.equal(awaitedScans, 1);
    assert.equal(queueReads, 1);
  } finally {
    mailbox.awaitedThreadRequests = readAwaited;
    mailbox.taskQueue = readQueue;
    await runCauseEffect(mailbox.cancel(agent.id, delivery.id));
  }
  assert.equal(agents.threadSettlementFacts().find((fact) => fact.threadId === idleOne.id)?.status, "completed");
  report.checks.statusReads = { awaitedScans, queueReads, refreshedAfterCancel: true };

  // Pull request rule only: the thread whose one pull request is merged is archived.
  await runCauseEffect(threadAutoArchive.set({ idleDays: 0, mergedPullRequests: true }));
  clock = Date.now();
  // A sweep must not scan the mailbox and delegated work for every agent if no
  // thread is old enough, or if every old thread is already settled.
  const awaited = mailbox.awaitedThreadRequests.bind(mailbox);
  let scans = 0;
  mailbox.awaitedThreadRequests = () => {
    scans += 1;
    return awaited();
  };
  try {
    assert.deepEqual(await Effect.runPromise(scheduler.sweepNow()), { idle: 0, pullRequests: 0 });
    const recent = scans;
    assert.equal(recent, 0);
    agents.useThreadSettlement({
      settled: () => true,
      pending: () => false,
      settle: () => Effect.die(new Error("A settled thread was selected again.")),
    });
    const cutoff = new Date(clock + DAY_MS).toISOString();
    assert.deepEqual(
      await Effect.runPromise(
        agents.autoArchiveThreads({ idleBefore: cutoff, pullRequestIdleBefore: cutoff, pullRequests: null }),
      ),
      { idle: 0, pullRequests: 0 },
    );
    assert.equal(scans, 0);
    report.checks.skippedScans = { recent, settled: scans - recent };
  } finally {
    agents.useThreadSettlement(null);
    mailbox.awaitedThreadRequests = awaited;
  }
  assert.equal(await stateOf(agent.id, merged.id), "idle");
  clock = Date.now() + DAY_MS + 60_000;
  const pullRequestSweep = await Effect.runPromise(scheduler.sweepNow());
  reportProtection("pull request sweep");
  assert.deepEqual(pullRequestSweep, { idle: 0, pullRequests: 1 });
  assert.equal(await stateOf(agent.id, merged.id), "closed");
  for (const taskId of [idleOne.id, idleTwo.id, open.id, mixed.id])
    assert.equal(await stateOf(agent.id, taskId), "idle");
  assert.equal(await stateOf(agent.id, busy.id), "running");
  assert.ok(githubRequests.length > 0 && githubRequests.every(({ authorized }) => authorized));
  const firstCalls = githubRequests.length;
  await Effect.runPromise(scheduler.sweepNow());
  // Pull request 7 is known merged and 8 was read less than 10 minutes ago: no new GitHub call.
  assert.equal(githubRequests.length, firstCalls);
  report.checks.mergedPullRequestArchives = { archived: merged.id, githubCalls: firstCalls, cachedSecondSweep: true };

  // Idle rule: two days later, with one idle day, every idle thread is archived. The busy one stays open.
  await runCauseEffect(threadAutoArchive.set({ idleDays: 1, mergedPullRequests: false }));
  clock = Date.now() + 2 * DAY_MS;
  const idleSweep = await Effect.runPromise(scheduler.sweepNow());
  reportProtection("timed sweep");
  assert.deepEqual(idleSweep, { idle: 4, pullRequests: 0 });
  for (const taskId of [idleOne.id, idleTwo.id, open.id, mixed.id])
    assert.equal(await stateOf(agent.id, taskId), "closed");
  assert.equal(await stateOf(agent.id, busy.id), "running");
  report.checks.idleArchives = { archived: 4, busyStaysOpen: true };

  // Sending a new message restores the archived thread and starts its inactivity clock again.
  await runCauseEffect(threadAutoArchive.set({ idleDays: 0, mergedPullRequests: true }));
  await call(AGENT_TASKS_ROUTES.send, 202, ownerToken, {
    agentId: agent.id,
    taskId: merged.id,
    text: "RUN PR-FOLLOW-UP",
  });
  await settled(agent.id, [merged.id], "idle");
  clock = Date.now() + 5 * 60_000;
  assert.deepEqual(await Effect.runPromise(scheduler.sweepNow()), { idle: 0, pullRequests: 0 });
  assert.equal(await stateOf(agent.id, merged.id), "idle");
  await call(AGENT_TASKS_ROUTES.close, 200, ownerToken, { agentId: agent.id, taskId: merged.id });

  // Off: nothing more is archived.
  await runCauseEffect(threadAutoArchive.set({ idleDays: 0, mergedPullRequests: false }));
  assert.deepEqual(await Effect.runPromise(scheduler.sweepNow()), { idle: 0, pullRequests: 0 });

  // An archived thread can be restored.
  await call(AGENT_TASKS_ROUTES.reopen, 200, ownerToken, { agentId: agent.id, taskId: idleOne.id });
  assert.equal(await stateOf(agent.id, idleOne.id), "idle");
  report.checks.restore = true;

  // Agent-created threads past the trim threshold stay open when protected. One read thread is eligible.
  const finished = seedThread(agent.id, "Old finished agent thread");
  database.connection
    .prepare("UPDATE projection_agent_threads SET updated_at = ? WHERE thread_id = ?")
    .run("2026-01-01T00:00:00.000Z", finished.threadId);
  for (let index = 0; index < 8; index++) seedThread(agent.id, `Recent finished agent thread ${index}`);
  await call(TEAM_API_ROUTES.agent.messages(agent.id), 202, ownerToken, { text: "STARTTASK TRIM" });
  await waitFor("agent tool's new thread", async () =>
    (await list(agent.id)).find(({ title }) => title === "Started by agent"),
  );
  assert.ok(threads.task(finished.taskId)?.closedAt);
  reportProtection("agent-created thread trim");

  // A full thread list archives a read thread, even when protected threads are older.
  while (threads.openTaskIds(agent.id).length < INPUT_LIMITS.agentTasks)
    seedThread(agent.id, `Capacity filler ${threads.openTaskIds(agent.id).length}`);
  const extra = await start(agent.id, "RUN EXTRA");
  assert.equal(threads.openTaskIds(agent.id).length, INPUT_LIMITS.agentTasks);
  assert.notEqual(await stateOf(agent.id, extra.id), "closed");
  assert.ok(threads.task(idleOne.id)?.closedAt);
  report.checks.makeRoom = { limit: INPUT_LIMITS.agentTasks, archivedOldestIdle: idleOne.id };
  reportProtection("make room");

  // A full list of unread threads keeps the existing limit response and every unread thread.
  const full = await create("Full");
  for (let index = 0; index < INPUT_LIMITS.agentTasks; index++) {
    const task = seedThread(full.id, `Unread thread ${index}`);
    database.persistConversation(
      {
        agentId: full.id,
        threadId: task.threadId,
        activeTurnId: null,
        revision: 0,
        messages: [
          {
            id: task.threadId,
            author: "assistant",
            text: "Unread.",
            status: "completed",
            createdAt: new Date().toISOString(),
          },
        ],
      },
      "conversation.snapshot-updated",
    );
  }
  const refused = await request(AGENT_TASKS_ROUTES.start, ownerToken, { agentId: full.id, text: "RUN REFUSED" });
  assert.notEqual(refused.status, 200);
  assert.deepEqual(refused.body, {
    error: sourceText("error.backend.threadOpenLimitReached", { count: INPUT_LIMITS.agentTasks }),
  });
  assert.equal(threads.openTaskIds(full.id).length, INPUT_LIMITS.agentTasks);
  report.checks.allProtectedRefuses = { status: refused.status, open: threads.openTaskIds(full.id).length };

  // A full list keeps a routine's fallback to the main chat.
  const fallback = agents.createRoutine({
    agentId: full.id,
    name: "Routine fallback",
    instruction: "RUN FALLBACK",
    active: false,
    runIn: "thread",
    schedule: { kind: "daily", time: "10:00" },
    timezone: "UTC",
  });
  const run = await runCauseEffect(agents.testRoutine({ agentId: full.id, routineId: fallback.id }));
  assert.equal(threads.threadForRoutine(full.id, fallback.id), null);
  const completed = await waitFor("routine run in the main chat", async () =>
    agents
      .listRoutineRuns({ agentId: full.id, routineId: fallback.id })
      .find(({ id, status }) => id === run.id && status === "succeeded"),
  );
  assert.ok(completed.deliveryId);
  assert.equal(mailbox.taskIdForDelivery(completed.deliveryId), null);
  assert.equal(threads.openTaskIds(full.id).length, INPUT_LIMITS.agentTasks);

  // Deleting a routine leaves its unread thread available to the user.
  await call(AGENT_TASKS_ROUTES.send, 202, ownerToken, {
    agentId: agent.id,
    taskId: scheduled.taskId,
    text: "RUN BEFORE-DELETE",
  });
  await waitFor("new scheduled thread output", async () => {
    const output = database
      .readConversation(agent.id, scheduled.threadId)
      .messages.filter(({ author }) => author === "assistant");
    return output.length > 1 && (await stateOf(agent.id, scheduled.taskId)) === "idle" ? true : undefined;
  });
  await runCauseEffect(agents.deleteRoutine({ agentId: agent.id, routineId: routine.id }));
  assert.equal(threads.task(scheduled.taskId)?.closedAt, null);
  report.checks.routineDeletionKeepsUnread = true;
  report.checks.routineFallBackAtCapacity = true;
  // A worker can finish its turn while a teammate still owes it a reply.
  const requestOwner = await create("Owner");
  const helper = seedThread(requestOwner.id, "Delegate");
  const parent = { agentId: requestOwner.id, threadId: null };
  const working = () =>
    agents
      .getRuntimeSnapshot()
      .backgroundWork?.some((entry) => entry.agentId === requestOwner.id && entry.taskId === null);
  const pending = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: requestOwner.id },
      senderTaskId: helper.taskId,
      recipientAgentIds: [agent.id],
      text: "Report back",
      expectsReply: true,
    }),
  );
  const outgoing = pending.deliveries[0];
  assert.ok(outgoing);
  threads.settleOwnership(helper.threadId, { purpose: "independent", parent });
  assert.equal(working(), false);
  threads.settleOwnership(helper.threadId, { purpose: "internal", parent });
  assert.equal(working(), true, "internal worker awaits teammate");
  await runCauseEffect(mailbox.cancel(agent.id, outgoing.id));
  assert.equal(working(), false);
  report.checks.workerReplyOwnership = true;
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  failures.push(error);
}
try {
  await Effect.runPromise(scheduler.close());
  await runCauseEffect(server.stop()).catch(() => undefined);
  await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await mkdir(OUT, { recursive: true });
  const evidence = JSON.stringify(report, null, 2);
  await writeFile(join(OUT, "report.json"), `${evidence}\n`);
  process.stdout.write(`${evidence}\n`);
} catch (error) {
  failures.push(error);
}
if (failures.length > 0) throw failures[0];
