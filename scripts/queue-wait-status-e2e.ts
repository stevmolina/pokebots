// Checks what a client is told while a message waits for a free turn slot (`agent-queue-waits-v1`).
// It runs the real agent service and the real Team API on a temporary profile with one turn slot and a
// stand-in `codex` app-server, so no provider CLI and no network. A person's message to a held agent
// must read as Queued (with reason and time), then Starting, Working and Done, or Failed, through the
// functions that desktop, web and mobile use. It also checks a fresh client, a member without access,
// a client without the capability, and the change event.
// Run: bun scripts/queue-wait-status-e2e.ts. Report: .openbot-build/queue-wait-status-e2e/report.json.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AGENT_PROVIDERS,
  type AgentQueueWait,
  type AgentTask,
  chatQueueWait,
  isAgentTasksSnapshot,
  localQueueWaits,
  type QueueSnapshot,
  queueWaitsFromQueues,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@pokebots/contracts/team-protocol";
import {
  AGENT_ACTIVE_QUEUES_ROUTES,
  decodeAgentActiveQueues,
} from "@pokebots/contracts/team-protocol/agent-active-queues-v1";
import {
  AGENT_QUEUE_WAITS_CAPABILITY,
  AGENT_QUEUE_WAITS_ROUTES,
  decodeAgentQueueWaitsResponse,
} from "@pokebots/contracts/team-protocol/agent-queue-waits-v1";
import {
  AGENT_STEER_WAITS_ROUTES,
  decodeAgentSteerWaitsResponse,
} from "@pokebots/contracts/team-protocol/agent-steer-waits-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import {
  MOBILE_CONNECTION_METRICS_CAPABILITY,
  MOBILE_CONNECTION_METRICS_LIMIT,
  MOBILE_CONNECTION_METRICS_ROUTES,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v1";
import {
  MOBILE_CONNECTION_METRICS_V2_CAPABILITY,
  MOBILE_CONNECTION_METRICS_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v2";
import { teamSideRouteCodec } from "@pokebots/contracts/team-protocol/side-routes";
import {
  decodeTeamProtocolV2Json,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  type TeamProtocolV2Json,
} from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { teeLogLines } from "@pokebots/logging";
import { createRemoteConnectionRecovery } from "@pokebots/team-client/remote-recovery";
import { plugin } from "bun";
import { Effect } from "effect";
import { connectionMetrics } from "../apps/mobile/src/features/workspace/model/connection-metrics";
import { finishForegroundAttempt } from "../apps/mobile/src/features/workspace/model/connection-waits";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { isClientUse } from "../src/main/team-api/client-use";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const OUT = resolve(import.meta.dirname, "../.openbot-build/queue-wait-status-e2e");
const HOST_VERSION = "0.0.0-e2e";
const fixtureRoot = process.env.OPENBOT_QUEUE_WAIT_FIXTURE_ROOT;
if (!fixtureRoot) {
  const root = await mkdtemp(join(tmpdir(), "pokebots-queue-wait-"));
  const home = join(root, "home");
  try {
    // Bun resolves os.homedir() at startup, so the host must start with the fixture home.
    const child = Bun.spawn([process.execPath, import.meta.path], {
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENBOT_QUEUE_WAIT_FIXTURE_ROOT: root },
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
  name: "queue-wait-electron-boundary",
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
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");

// The client derivations load at runtime to keep the renderer and the phone app out of the Node type checker.
const load = (path: string) => import(pathToFileURL(resolve(import.meta.dirname, "..", path)).href);
interface Derived {
  phase: string;
  queue?: { state: string; reason: string | null; since: string | null } | null | undefined;
}
interface OwnChatInput {
  state: undefined;
  updatedAt: string;
  messages: [];
  userAuthor: "you";
  queue: QueueSnapshot["deliveries"];
  workId: string | undefined;
  lastMessageAt: string | undefined;
  wait: AgentQueueWait | undefined;
  failed: boolean;
  unread: boolean;
}
interface PhoneBot {
  id: string;
  serverId: string;
  name: string;
  updatedAt: string;
}
/** The inputs of `agentChats`; the phone type is `ChatFacts`. */
interface PhoneFacts {
  [fact: string]: (...args: never[]) => unknown;
}
const { sidebarMainThreadActivity }: { sidebarMainThreadActivity: (input: OwnChatInput) => Derived } = await load(
  "src/renderer/src/features/sidebar/sidebar-active-threads.ts",
);
const {
  sidebarTaskActivity,
}: {
  sidebarTaskActivity: (
    task: AgentTask,
    options: { unread: number; wait?: AgentQueueWait | undefined },
  ) => { activity: Derived };
} = await load("src/renderer/src/features/agent-threads/sidebar-agent-threads.ts");
const { agentChats }: { agentChats: (agents: readonly PhoneBot[], facts: PhoneFacts) => Derived[] } = await load(
  "apps/mobile/src/features/workspace/model/chats.ts",
);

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

// A turn of "HOLD <tag>" runs until the check writes release-<tag>. "SLOW <tag>" answers `turn/start`
// only after start-<tag>, so the message stays starting. "FAIL <tag>" ends the turn as failed.
const FAKE_CODEX = `#!/usr/bin/env node
const { existsSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { join } = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
let threads = 0;
let turns = 0;
const when = (name, run) => existsSync(join(${JSON.stringify(root)}, name)) ? run() : setTimeout(when, 20, name, run);
const finish = (threadId, turnId, status = "completed") => {
  if (status === "completed") write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "message-" + turnId, text: "Done.", phase: "final_answer" } } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const respond = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": return respond({});
    case "account/read": return respond({ account: { type: "chatgpt", email: "fixture@example.test" } });
    case "account/rateLimits/read": return respond({ rateLimits: null, rateLimitsByLimitId: null });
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
    case "thread/turns/list":
    case "thread/items/list":
    case "thread/backgroundTerminals/list": return respond({ data: [], nextCursor: null });
    case "thread/resume":
    case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "turn/start": {
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      const work = [...text.matchAll(/^(RUN|HOLD|SLOW|FAIL) ([A-Z0-9-]+)/gm)].at(-1);
      const start = () => {
        respond({ turn: { id: turnId, status: "inProgress", items: [] } });
        write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
        if (!work || work[1] === "RUN") return setImmediate(finish, threadId, turnId);
        if (work[1] === "FAIL") return setImmediate(finish, threadId, turnId, "failed");
        when("release-" + work[2], () => finish(threadId, turnId));
      };
      return work?.[1] === "SLOW" ? when("start-" + work[2], start) : start();
    }
    case "turn/interrupt":
      respond({});
      return finish(params.threadId, params.turnId, "interrupted");
    default:
      if (message.id !== undefined) write({ id: message.id, error: { code: -32601, message: "Method not found" } });
  }
});
`;
await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });

const database = new PokebotsDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, database);
const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "team.json"));
const agentAccess = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
const owner = { username: "test-owner", password: "e2e-owner-password" };
const member = { username: "test-member", password: "e2e-member-password" };
const agents = new AgentService({
  store,
  mailbox,
  browser: agentBrowser,
  sidebarLayout,
  preferredProvider: "codex",
  requestTimeoutMs: 60_000,
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  memoryReviewInterval: () => 0,
  hostTurnLimits: { turnLimit: () => 1, agentTaskLimit: () => 5 },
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
});

const report: { passed: boolean; checks: { [check: string]: object | boolean | string | null }; error?: string } = {
  passed: false,
  checks: {},
};
let port = 0;
const capabilities = [...teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10), AGENT_QUEUE_WAITS_CAPABILITY];
const olderCapabilities: readonly string[] = capabilities.filter(
  (capability) => capability !== AGENT_QUEUE_WAITS_CAPABILITY,
);

async function request(
  path: string,
  token?: string,
  body?: TeamProtocolV2Json,
  offered: readonly string[] = capabilities,
) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
      [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
      ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, offered),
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
async function waitFor<T>(name: string, read: () => Promise<T | undefined | false> | T | undefined | false) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${name}.`);
    await Bun.sleep(25);
  }
}
const release = (name: string) => writeFile(join(root, name), "");

async function openDevice(token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
    TEAM_PROTOCOL_V1_WEBSOCKET,
    `openbot-token.${token}`,
  ]);
  const device = { socket, changes: 0 };
  socket.addEventListener("message", (message) => {
    const value = JSON.parse(String(message.data));
    if (isDynamicRecord(value) && value.type === "queue-waits-changed") device.changes += 1;
  });
  await new Promise<void>((resolveOpen, reject) => {
    socket.addEventListener("open", () => resolveOpen(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
  });
  socket.send(
    JSON.stringify({
      type: "agent-event-scope",
      includeConversations: false,
      capabilities: [AGENT_QUEUE_WAITS_CAPABILITY],
    }),
  );
  await Bun.sleep(100);
  return device;
}

try {
  await mkdir(userData, { recursive: true });
  await mkdir(OUT, { recursive: true });
  await runCauseEffect(team.initialize());
  await runCauseEffect(team.configure("Queue Wait E2E Host", owner.username, owner.password));
  assert.equal(await runCauseEffect(agentAccess.load()), true);
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(agents.initialize());
  port = await runCauseEffect(server.start());
  const ownerToken = await login(owner);
  const invite = await runCauseEffect(team.createInvite("member"));
  await call(TEAM_API_ROUTES.join.server, 201, undefined, { inviteToken: invite.token, ...member });
  const memberToken = await login(member);

  // A timed-out tablet can report the failed attempt only once it is back online.
  const metricsPath = MOBILE_CONNECTION_METRICS_ROUTES.report;
  assert.equal(isClientUse("POST", metricsPath), false);
  const lines: string[] = [];
  const stopLog = teeLogLines(["device-peer"], (line) => {
    if (line.includes("Mobile connection")) lines.push(line);
  });
  const metrics = connectionMetrics("ipad");
  const detailed = connectionMetrics("ipad");
  const ready = Promise.withResolvers<void>();
  let expired = false;
  const recovery = createRemoteConnectionRecovery(
    async () => {
      if (!expired)
        await finishForegroundAttempt(
          new Promise<void>(() => {}),
          Date.now(),
          () => true,
          () => {
            expired = true;
          },
        );
    },
    () => {},
    (status) => {
      if (status.phase === "online") ready.resolve();
    },
    undefined,
    true,
    {
      client: "mobile",
      serverId: "never-send-this-host-id",
      onRecord(record) {
        const timed = {
          ...record,
          stagesMs: { account: 11, signal: 22, ice: 33, auth: 4, reads: 5 },
          peer: "ab12cd34",
          freshRetry: true,
          rescued: record.result === "online",
        };
        detailed.record(timed, "agents", record.result === "online" ? "ready" : "foreground_timeout", false);
        metrics.record(
          timed,
          "agents",
          record.result === "online" ? "ready" : "foreground_timeout",
          record.result !== "online",
        );
      },
    },
  );
  try {
    recovery.setActive(true);
    await ready.promise;
    assert.equal(lines.length, 0);
    let accepted = 0;
    await metrics.flush(async (body) => {
      assert.ok(!JSON.stringify(body).includes("stagesMs"));
      assert.ok(!JSON.stringify(body).includes("ab12cd34"));
      const response = await request(metricsPath, ownerToken, body);
      accepted = response.status;
    });
    assert.equal(accepted, 200);
    assert.equal(lines.length, 2);
    assert.match(lines[0] ?? "", /"reason":"foreground_timeout"/u);
    assert.match(lines[1] ?? "", /"reason":"ready"/u);
    assert.ok(lines.every((line) => line.includes('"device":"ipad"') && line.includes('"stage":"agents"')));
    assert.ok(lines.every((line) => !/serverHash|errorCode|never-send-this-host-id/u.test(line)));
    const reportBody = { device: "ipad", samples: [] };
    // Bypass the client encoder. The host must still discard extra text before logging.
    const sample = {
      result: "interrupted",
      stage: "connection",
      reason: "resume_reset",
      foregroundReturn: true,
      durationMs: 0,
      attempt: 0,
      blocked: false,
      cached: true,
      endedAtMs: Date.now(),
      message: "must-stay-on-device",
    };
    assert.equal((await request(metricsPath, ownerToken, { ...reportBody, samples: [sample] })).status, 200);
    assert.match(lines[2] ?? "", /"reason":"resume_reset"/u);
    assert.ok(!lines[2]?.includes("must-stay-on-device"));
    assert.equal((await request(metricsPath, memberToken, reportBody)).status, 403);
    const unsupported = capabilities.filter((capability) => capability !== MOBILE_CONNECTION_METRICS_CAPABILITY);
    assert.equal((await request(metricsPath, ownerToken, reportBody, unsupported)).status, 404);
    assert.equal((await request(metricsPath, ownerToken, { ...reportBody, device: "private text" })).status, 400);
    const overflow = Array.from({ length: MOBILE_CONNECTION_METRICS_LIMIT + 1 }, () => sample);
    assert.equal((await request(metricsPath, ownerToken, { ...reportBody, samples: overflow })).status, 400);
    const v2Path = MOBILE_CONNECTION_METRICS_V2_ROUTES.report;
    assert.equal(isClientUse("POST", v2Path), false);
    let v2Status = 0;
    await detailed.flush(async (body) => {
      v2Status = (
        await request(v2Path, ownerToken, {
          ...body,
          samples: body.samples.map((entry) => ({
            ...entry,
            message: "must-stay-on-device",
            connectionId: "raw-connection-id",
          })),
        })
      ).status;
    }, "v2");
    assert.equal(v2Status, 200);
    assert.match(lines[3] ?? "", /"rescued":false/u);
    assert.match(lines[4] ?? "", /"rescued":true/u);
    assert.match(lines[3] ?? "", /"peer":"ab12cd34"/u);
    assert.match(lines[3] ?? "", /"account":11/u);
    assert.ok(!lines[3]?.includes("must-stay-on-device"));
    assert.ok(!lines[3]?.includes("raw-connection-id"));
    assert.equal((await request(v2Path, memberToken, { device: "ipad", samples: [] })).status, 403);
    const noV2 = capabilities.filter((capability) => capability !== MOBILE_CONNECTION_METRICS_V2_CAPABILITY);
    assert.equal((await request(v2Path, ownerToken, { device: "ipad", samples: [] }, noV2)).status, 404);
    assert.equal((await request(metricsPath, ownerToken, reportBody, noV2)).status, 200);
    assert.equal(
      (await request(v2Path, ownerToken, { device: "ipad", samples: [{ ...sample, peer: "not-a-peer-id" }] })).status,
      400,
    );
    assert.equal(lines.length, 5);
    report.checks.mobileConnectionMetrics = { accepted, v2Status, samples: lines.length, ownerOnly: true };
  } finally {
    recovery.dispose();
    stopLog();
  }

  const profile = (name: string) =>
    runCauseEffect(
      agents.createAgentProfile({
        name,
        description: name,
        avatarSeed: `${name.toLowerCase()}-e2e`,
        avatarHue: null,
        provider: "codex",
      }),
    );
  const busy = await profile("Busy");
  const held = await profile("Held");

  const readWaits = async (token = ownerToken) =>
    localQueueWaits(decodeAgentQueueWaitsResponse(await call(AGENT_QUEUE_WAITS_ROUTES.read, 200, token)));
  const waitOf = (taskId: string | null, state: AgentQueueWait["state"], token = ownerToken) =>
    waitFor(`${taskId ?? "main"} ${state}`, async () => {
      const wait = chatQueueWait(await readWaits(token), held.id, taskId);
      return wait?.state === state ? wait : undefined;
    });
  // The read of the agent rows: the open work of one queue.
  const queueOf = async (agentId: string): Promise<QueueSnapshot> => {
    const body = await call(AGENT_ACTIVE_QUEUES_ROUTES.list, 200, ownerToken, { agentIds: [agentId] });
    const [snapshot] = decodeAgentActiveQueues(body).queues;
    assert.ok(snapshot);
    return snapshot;
  };
  const startedAt = new Date().toISOString();
  const tasks = async () => {
    const snapshot = await call(AGENT_TASKS_ROUTES.list, 200, ownerToken, { agentId: held.id });
    assert.ok(isAgentTasksSnapshot(snapshot));
    return snapshot.tasks;
  };
  const send = (agentId: string, text: string, taskId?: string) =>
    runCauseEffect(agents.sendMessage({ agentId, text, ...(taskId ? { taskId } : {}) }));

  /** The agent's own chat as desktop and web derive it, and as the phone does. */
  const derive = async (waits: readonly AgentQueueWait[]) => {
    const { deliveries } = await queueOf(held.id);
    // The released snapshot, which each client gets on every connect.
    const failed = agents.getRuntimeSnapshot().failedTurns.some((turn) => turn.agentId === held.id);
    const active = deliveries.find((delivery) => delivery.status === "running");
    const wait = chatQueueWait(waits, held.id);
    const desktop = sidebarMainThreadActivity({
      state: undefined,
      updatedAt: held.updatedAt ?? "",
      messages: [],
      userAuthor: "you",
      queue: deliveries,
      workId: active?.id,
      lastMessageAt: deliveries.at(-1)?.createdAt ?? startedAt,
      wait,
      failed,
      unread: false,
    });
    const mobile = agentChats([{ id: held.id, serverId: "host", name: "Held", updatedAt: held.updatedAt ?? "" }], {
      live: () => true,
      tasks: () => [],
      activity: () => (active ? { working: true, wait: undefined } : undefined),
      taskWait: () => undefined,
      background: () => false,
      failed: () => failed,
      unread: () => false,
      queueWait: () => wait,
      settledBy: () => undefined,
      reopenedAt: () => undefined,
      snoozedUntil: () => undefined,
      mainMessageAt: () => Date.now(),
    })[0];
    assert.ok(mobile);
    return { desktop, mobile };
  };
  const expectChat = async (waits: readonly AgentQueueWait[], phase: string, state: string | null) => {
    const chat = await derive(waits);
    for (const [client, result] of Object.entries(chat)) {
      assert.equal(result.phase, phase, `${client} phase`);
      assert.equal(result.queue?.state ?? null, state, `${client} queue state`);
    }
    return chat;
  };

  const device = await openDevice(ownerToken);
  await send(busy.id, "HOLD SLOT");
  await waitFor("the slot to fill", async () =>
    (await queueOf(busy.id)).deliveries.some((delivery) => delivery.status === "running"),
  );
  const quietChanges = device.changes;
  await send(held.id, "SLOW AND");

  // Queued: the reason and the time, on the host, over HTTP and in both derivations.
  const queued = await waitOf(null, "queued");
  assert.equal(queued.reason, "server-full");
  assert.ok(Date.now() - Date.parse(queued.since) < 20_000, "since is the time of the message");
  assert.equal(chatQueueWait(agents.listQueueWaits(), held.id)?.reason, "server-full");
  const chat = await expectChat(await readWaits(), "working", "queued");
  assert.equal(chat.desktop.queue?.reason, "server-full");
  assert.ok(Math.abs(Date.parse(chat.mobile.queue?.since ?? "") - Date.parse(queued.since)) < 1_000);
  report.checks.queued = { wait: queued, desktop: chat.desktop.queue, mobile: chat.mobile.queue };
  // Project the body as each WebRTC client does. The host forwards GET without a body.
  const webRtcReads = [];
  for (const [path, decode] of [
    [AGENT_QUEUE_WAITS_ROUTES.read, decodeAgentQueueWaitsResponse],
    [AGENT_STEER_WAITS_ROUTES.read, decodeAgentSteerWaitsResponse],
  ] as const) {
    const codec = teamSideRouteCodec(path);
    assert.ok(codec);
    const frame = decodeTeamProtocolV2RpcFrame(
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "request",
        requestId: "waits-read",
        operation: "http.request",
        payload: { method: "GET", path, body: codec.request(path, undefined) },
      }),
    );
    assert.ok(frame.type === "request" && isDynamicRecord(frame.payload));
    assert.deepEqual(frame.payload.body, {});
    assert.deepEqual(codec.request(path, null), frame.payload.body);
    assert.deepEqual(codec.request(path, {}), frame.payload.body);
    const response = await request(path, ownerToken);
    assert.equal(response.status, 200, path);
    const { waits } = decode(codec.response(path, response.status, response.body));
    if (path === AGENT_QUEUE_WAITS_ROUTES.read) assert.ok(waits.some((wait) => wait.deliveryId === queued.deliveryId));
    else assert.deepEqual(waits, []);
    webRtcReads.push({ path, status: response.status, waitCount: waits.length });
  }
  const sendNow = AGENT_STEER_WAITS_ROUTES.sendNow;
  const writeCodec = teamSideRouteCodec(sendNow);
  assert.ok(writeCodec);
  assert.throws(() => writeCodec.request(sendNow, undefined));
  report.checks.webRtcWaitReads = webRtcReads;

  await waitFor("the change event", () => device.changes > quietChanges);
  const changes = device.changes;
  await Bun.sleep(5_500);
  assert.equal(device.changes, changes, "no event while nothing changes");
  report.checks.event = { changes, repeatedWhileUnchanged: 0 };

  // Without the waits, which is all a client had before, the same chat does not read as pending.
  const without = await derive([]);
  assert.equal(without.mobile.phase, "idle");
  report.checks.withoutWaits = { mobilePhase: without.mobile.phase };

  // A side thread of the same agent waits for the same slot.
  const started = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, { agentId: held.id, text: "RUN SIDE" });
  assert.ok(isDynamicRecord(started));
  const sideTask = await waitFor("the side thread", async () => (await tasks())[0]);
  const sideWait = await waitOf(sideTask.id, "queued");
  const queuedTask = (await tasks()).find((task) => task.id === sideTask.id);
  assert.ok(queuedTask);
  const side = sidebarTaskActivity(queuedTask, { unread: 0, wait: sideWait }).activity;
  assert.equal(side.phase, "working");
  assert.equal(side.queue?.state, "queued");
  assert.equal(side.queue?.reason, "server-full");
  report.checks.sideThread = side.queue;

  // A fresh client reads the same state.
  const again = await readWaits(await login(owner));
  assert.equal(chatQueueWait(again, held.id)?.deliveryId, queued.deliveryId);
  assert.equal(chatQueueWait(again, held.id)?.reason, "server-full");
  assert.ok(Math.abs(Date.parse(chatQueueWait(again, held.id)?.since ?? "") - Date.parse(queued.since)) < 1_000);
  report.checks.reconnect = true;

  // A member with no access to the agent gets nothing of it.
  const before = await readWaits(memberToken);
  assert.ok(
    before.some((wait) => wait.agentId === held.id),
    "a member with access reads the wait",
  );
  const serverId = team.getIdentity()?.serverId;
  assert.ok(serverId);
  const ids = new Set(agents.listAgents().map((agent) => agent.id));
  await Effect.runPromise(
    agentAccess.set(
      serverId,
      { revision: agentAccess.get(serverId).revision, everyone: { [held.id]: "none" }, roles: [] },
      ids,
      ids,
      null,
    ),
  );
  server.agentAccessChanged();
  assert.deepEqual(
    (await readWaits(memberToken)).filter((wait) => wait.agentId === held.id),
    [],
  );
  report.checks.memberWithoutAccess = [];

  // A client of an older build, or an older host: the released queue data still shows Queued.
  const refused = await request(AGENT_QUEUE_WAITS_ROUTES.read, ownerToken, undefined, olderCapabilities);
  assert.equal(refused.status, 400);
  const active = await request(AGENT_ACTIVE_QUEUES_ROUTES.list, ownerToken, {}, olderCapabilities);
  assert.equal(active.status, 200);
  const fallback = queueWaitsFromQueues(decodeAgentActiveQueues(active.body).queues);
  await expectChat(fallback, "working", "queued");
  assert.equal(chatQueueWait(fallback, held.id)?.reason, null);
  report.checks.olderHost = chatQueueWait(fallback, held.id) ?? null;

  // Starting, then Working, then Done.
  await release("release-SLOT");
  const starting = await waitOf(null, "starting");
  await expectChat(await readWaits(), "working", "starting");
  report.checks.starting = starting;
  await release("start-AND");
  await waitFor("the turn", async () =>
    (await queueOf(held.id)).deliveries.some((delivery) => delivery.status === "running"),
  );
  // The fixture ends a SLOW turn at its release file.
  assert.equal(chatQueueWait(await readWaits(), held.id), undefined);
  await expectChat(await readWaits(), "working", null);
  report.checks.working = true;
  await release("release-AND");
  await waitFor("no open delivery", async () => (await readWaits()).every((wait) => wait.agentId !== held.id));
  await waitFor("done", async () => (await derive([])).desktop.phase === "done");
  const done = await derive(await readWaits());
  assert.equal(done.desktop.queue, null);
  assert.equal(done.mobile.queue, undefined);
  report.checks.done = { desktop: done.desktop.phase, mobile: done.mobile.phase };

  // A failed turn of a side thread reads as Failed, not as Done.
  await send(held.id, "FAIL NOW", sideTask.id);
  const failedTask = await waitFor("the failed thread", async () =>
    (await tasks()).find((task) => task.id === sideTask.id && task.outcome === "failed"),
  );
  assert.equal(sidebarTaskActivity(failedTask, { unread: 0 }).activity.phase, "failed");
  report.checks.failed = "failed";

  // The same for the agent's own chat, on each client. A new message then reads as pending, not as failed.
  await send(held.id, "FAIL OWN");
  await waitFor("the failed chat", async () => (await derive(await readWaits())).mobile.phase === "failed");
  await expectChat(await readWaits(), "failed", null);
  const pending = await expectChat(fallback, "working", "queued");
  report.checks.failedOwnChat = { phase: "failed", withNewMessage: pending.mobile.phase };

  device.socket.close();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  if (!existsSync(join(root, "release-SLOT"))) await release("release-SLOT");
  await release("start-AND");
  await release("release-AND");
  await Effect.runPromise(server.stop()).catch(() => undefined);
  await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.passed ? 0 : 1);
}
