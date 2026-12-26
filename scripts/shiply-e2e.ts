// Checks `shiply-v1`: each member of a server links their own Shiply account, and uses their devices
// through the Team API.
//
// The real Shiply service (`createShiplyHost`), its encrypted link file, the real `TeamApiServer` on
// loopback, the real agent device tools and a real `AgentService` run against the fake Shiply of
// `shiply-api-fixture.ts`. The checks cover: the link flow, refresh rotation, a lost refresh answer,
// an outage, a removed link, member isolation, the events, a client without the capability, sessions,
// frames, control and replays, paid approval, the release of agent sessions, the offer of this
// computer's devices with a stand-in device source and recorder, a restart, and that no token
// reaches a response, an event, a tool answer, the link file or a log.
// Run: `bun run test:shiply`. Writes .openbot-build/shiply-e2e/report.json.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deviceSessionItemType } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@pokebots/contracts/team-protocol";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import {
  decodeShiplyDeviceList,
  decodeShiplyFrameResult,
  decodeShiplyReplayChunk,
  decodeShiplySessionList,
  decodeShiplyStartResult,
  decodeShiplyStatus,
  SHIPLY_CAPABILITY,
  SHIPLY_ROUTES,
  type ShiplySession,
  type ShiplyStatus,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { plugin } from "bun";
import { Effect, Redacted } from "effect";
import { exportJWK, exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import { openSelfHostedD1 } from "../apps/auth-api/src/self-hosted/d1-sqlite";
import { randomToken, sha256 } from "../apps/auth-api/src/server/crypto";
import { exchangeIntegrationGrant, issueIntegrationToken } from "../apps/auth-api/src/server/integration-token";
import { RemoteControlPlane } from "../apps/auth-api/src/server/remote-control-plane";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import {
  DEVICE_TOOL_DEFINITIONS,
  type DeviceToolName,
  handleDeviceTool,
} from "../src/backend/agent-devices/device-tools";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { DeviceSource, DeviceWatcher } from "../src/main/device-service";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";
import {
  FIXTURE_FRAME,
  FIXTURE_MAX_CENTS,
  FIXTURE_PAID_DEVICE,
  FIXTURE_REPLAY,
  startShiplyFixture,
} from "./shiply-api-fixture";

const OUT = resolve(import.meta.dirname, "../.openbot-build/shiply-e2e");
const APP_VERSION = "0.0.0-e2e";
const STEP_DEADLINE_MS = 30_000;
const OWNER = { username: "owner-user", password: "owner-password-123" };
const MEMBER = { username: "member-user", password: "member-password-123" };
const OWNER_EMAIL = "owner@example.com";
const MEMBER_EMAIL = "member@example.com";
const SIMULATOR = {
  id: "E2E-SIMULATOR",
  name: "iPhone E2E",
  source: "simulator" as const,
  platform: "ios" as const,
  simulatorModel: "iphone" as const,
  osVersion: "iOS 27.2",
};

// The main process imports Electron. No check here opens a window.
plugin({
  name: "shiply-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => APP_VERSION, isPackaged: false, on: () => undefined },
        BrowserWindow: class extends Inert {
          static getAllWindows() {
            return [];
          }
        },
        MessageChannelMain: class extends Inert {},
        Notification: class extends Inert {
          static isSupported() {
            return false;
          }
        },
        clipboard: {},
        desktopCapturer: {},
        dialog: {},
        ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: { getAllDisplays: () => [] },
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        utilityProcess: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});

// Everything that a log line can reach, for the leak check at the end.
const logged: string[] = [];
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  type WriteCallback = (error?: Error | null) => void;
  stream.write = (
    chunk: string | Uint8Array,
    encodingOrCallback?: BufferEncoding | WriteCallback,
    callback?: WriteCallback,
  ) => {
    logged.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return typeof encodingOrCallback === "function"
      ? write(chunk, encodingOrCallback)
      : write(chunk, encodingOrCallback, callback);
  };
}

const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");
const { createShiplyHost } = await import("../src/main/shiply-host");
const { waitFor } = await import("../src/main/shiply-accounts");

const report: { passed: boolean; unverified: string[]; steps: { name: string; passed: boolean; error?: string }[] } = {
  passed: false,
  unverified: [
    "The released Shiply server. The fixture follows docs/pokebots.md of Shiply.",
    "A real simulator, serve-sim and `simctl recordVideo`. The device source and the recorder are stand-ins.",
    "The operating system cipher. The check uses a reversible stand-in.",
    "A stop of a running provider turn. The release is checked through Delete history.",
    "The events over the WebRTC tunnel. The sockets are direct.",
  ],
  steps: [],
};

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  process.stdout.write(`- ${name}\n`);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error(`No result within ${STEP_DEADLINE_MS} ms.`)), STEP_DEADLINE_MS);
      }),
    ]);
    report.steps.push({ name, passed: true });
    return value;
  } catch (error) {
    report.steps.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    clearTimeout(deadline);
  }
}

/** Waits for a state that another process or a background loop makes. */
async function until<T>(read: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> {
  const deadline = performance.now() + STEP_DEADLINE_MS - 100;
  while (performance.now() < deadline) {
    const value = await read();
    if (value) return value;
    await Bun.sleep(5);
  }
  throw new Error("The requested state did not arrive.");
}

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

/** One simulator that records its input. `personDriving` says that a person uses it. */
function standInDevices() {
  const inputs: unknown[] = [];
  const state = { personDriving: false, watchers: 0 };
  const source: DeviceSource = {
    available: true,
    list: () =>
      Effect.succeed([
        SIMULATOR,
        {
          ...SIMULATOR,
          id: "E2E-IPAD",
          name: "Renamed simulator",
          simulatorModel: "ipad",
        },
        {
          id: "UNSUPPORTED",
          name: "TV",
          source: "simulator",
          platform: "tvos",
          osVersion: "tvOS 27.2",
        },
      ]),
    watch: (_deviceId: string, watcher: DeviceWatcher) =>
      Effect.sync(() => {
        state.watchers += 1;
        watcher.frame(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
        return {
          input: (input) => void inputs.push(input),
          stop: () =>
            Effect.sync(() => {
              state.watchers -= 1;
            }),
        };
      }),
    personDriving: () => state.personDriving,
  };
  return { source, inputs, state };
}

const cipher = {
  encrypt: (value: string) => Buffer.from([...Buffer.from(value)].map((byte) => byte ^ 0x5a)),
  decrypt: (value: Buffer) => Buffer.from([...value].map((byte) => byte ^ 0x5a)).toString("utf8"),
};

const root = await mkdtemp(join(tmpdir(), "openbot-shiply-"));
const userData = join(root, "user-data");
const linkFile = join(userData, "openbot-shiply-v1.json");
const database = new OpenBotDatabase(userData);
const agentStore = new AgentStore(userData, join(root, "home"), database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
const fixture = await startShiplyFixture();
const devices = standInDevices();
const recordings = { started: 0, stopped: 0 };
/** Moves the clock of the host forward, so that an access token nears its end. */
let clockOffset = 0;

const startHost = () =>
  createShiplyHost({
    path: linkFile,
    cipher,
    devices: devices.source,
    owner: () => team.getOwnerMemberId() ?? "local",
    url: fixture.url,
    computerName: () => `E2E Mac\u0000 ${"test ".repeat(20)}`,
    frameSize: () => ({ width: 100, height: 100 }),
    wait: (ms, signal) => waitFor(Math.min(ms, 20), signal),
    now: () => Date.now() + clockOffset,
    record: async () => {
      recordings.started += 1;
      const file = join(root, `recording-${recordings.started}.mp4`);
      writeFileSync(file, "recorded-video");
      return {
        stop: async () => {
          recordings.stopped += 1;
          return file;
        },
        discard: () => rm(file, { force: true }),
      };
    },
  });

let shiply = await startHost();
const servers: InstanceType<typeof TeamApiServer>[] = [];
const sockets: WebSocket[] = [];
let agents: AgentService | undefined;
/** Every body that a client got, for the leak check. */
const bodies: string[] = [];
const allCapabilities = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10);
let port = 0;

async function wire(
  path: string,
  options: { token?: string; body?: unknown; capabilities?: typeof allCapabilities; at?: number } = {},
): Promise<{ status: number; body: unknown }> {
  const headers = new Headers({
    Accept: "application/json",
    "Content-Type": "application/json",
    [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
    [TEAM_APP_VERSION_HEADER]: APP_VERSION,
    ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, options.capabilities ?? allCapabilities),
  });
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  const response = await fetch(`http://127.0.0.1:${options.at ?? port}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(options.body ?? {}),
  });
  const text = await response.text();
  bodies.push(text);
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function advertised(at: number): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${at}${TEAM_API_ROUTES.compatibility}`, {
    headers: {
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
      [TEAM_APP_VERSION_HEADER]: APP_VERSION,
      ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, allCapabilities),
    },
  });
  return response.text();
}

async function call<T>(path: string, token: string, decode: (value: unknown) => T, body?: unknown): Promise<T> {
  const response = await wire(path, { token, body });
  assert.equal(response.status, 200, `${path}: ${JSON.stringify(response.body)}`);
  return decode(response.body);
}

const status = (token: string) => call(SHIPLY_ROUTES.status, token, decodeShiplyStatus);
const sessionsOf = (token: string) => call(SHIPLY_ROUTES.sessions, token, decodeShiplySessionList, {});
const devicesOf = (token: string) => call(SHIPLY_ROUTES.devices, token, decodeShiplyDeviceList);

async function signIn(credentials: typeof OWNER, at = port): Promise<string> {
  const login = await wire(TEAM_API_ROUTES.auth.login, { body: credentials, at });
  assert.equal(login.status, 200, `Sign-in failed: ${JSON.stringify(login.body)}`);
  assert.ok(isDynamicRecord(login.body) && typeof login.body.sessionToken === "string");
  return login.body.sessionToken;
}

async function link(token: string, email: string): Promise<ShiplyStatus> {
  const started = await call(SHIPLY_ROUTES.linkStart, token, decodeShiplyStatus);
  assert.equal(started.state, "linking");
  assert.ok(started.userCode && started.verificationUrl?.includes(started.userCode), "No code to compare.");
  fixture.approve(started.userCode, email);
  return until(async () => {
    const next = await status(token);
    return next.state === "linked" && next;
  });
}

/** An event socket that declares `capabilities` and counts `shiply-changed`. */
async function events(token: string, capabilities: readonly string[]) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
    TEAM_PROTOCOL_V1_WEBSOCKET,
    `openbot-token.${token}`,
  ]);
  sockets.push(socket);
  const received = { count: 0 };
  socket.addEventListener("message", (message) => {
    const text = String(message.data);
    bodies.push(text);
    const value = JSON.parse(text);
    if (isDynamicRecord(value) && value.type === "shiply-changed") {
      assert.deepEqual(Object.keys(value), ["type"], "The event carries data.");
      received.count += 1;
    }
  });
  await new Promise<void>((resolveOpen, reject) => {
    socket.addEventListener("open", () => resolveOpen(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
  });
  socket.send(JSON.stringify({ type: "agent-event-scope", includeConversations: false, capabilities }));
  return received;
}

async function tool(member: string, name: DeviceToolName, args: unknown) {
  const cards: ShiplySession[] = [];
  const approvals: string[] = [];
  const result = await Effect.runPromise(
    handleDeviceTool(shiply.agentHost, {
      tool: name,
      arguments: args,
      member,
      origin: { agentId: "agent-e2e", threadId: "thread-e2e" },
      callId: `turn:${bodies.length}`,
      onSession: (session) => void cards.push(session),
      onApproval: (requestId) => {
        approvals.push(requestId);
        return true;
      },
      onStopped: () => undefined,
    }),
  );
  bodies.push(JSON.stringify(result));
  const first = result.contentItems[0];
  assert.ok(first?.type === "inputText");
  const value = JSON.parse(first.text);
  assert.ok(isDynamicRecord(value));
  return { success: result.success, value, items: result.contentItems, cards, approvals };
}

try {
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(team.initialize());
  await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
  const service = new AgentService({
    store: agentStore,
    mailbox,
    browser: agentBrowser,
    sidebarLayout: sidebar,
    agentDevices: shiply.agentHost,
  });
  agents = service;
  const serve = async (withShiply: boolean) => {
    const server = new TeamApiServer({
      store: team,
      agents: service,
      mailbox,
      browser: teamBrowser,
      sidebarLayout: sidebar,
      appVersion: APP_VERSION,
      ...(withShiply ? { shiply: shiply.service } : {}),
    });
    servers.push(server);
    return Effect.runPromise(server.start());
  };
  port = await serve(true);
  const owner = await signIn(OWNER);
  const invite = await runCauseEffect(team.createInvite("member", ""));
  const joined = await wire(TEAM_API_ROUTES.join.server, { body: { inviteToken: invite.token, ...MEMBER } });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const member = await signIn(MEMBER);
  const ownerId = team.getOwnerMemberId();
  const memberId = team.listMembers().find((entry) => entry.role === "member")?.id;
  assert.ok(ownerId && memberId);

  await step("The host advertises shiply-v1; a host without Shiply and an old client get no routes", async () => {
    assert.ok((await advertised(port)).includes(SHIPLY_CAPABILITY));
    const old = allCapabilities.filter((capability) => capability !== SHIPLY_CAPABILITY);
    const refused = await wire(SHIPLY_ROUTES.status, { token: owner, capabilities: old });
    assert.equal(refused.status, 400);
    const plain = await serve(false);
    assert.ok(!(await advertised(plain)).includes(SHIPLY_CAPABILITY));
    const plainAnswer = await wire(SHIPLY_ROUTES.status, { token: await signIn(OWNER, plain), at: plain });
    assert.equal(plainAnswer.status, 400);
  });

  const ownerEvents = await events(owner, [SHIPLY_CAPABILITY]);
  const memberEvents = await events(member, [SHIPLY_CAPABILITY]);
  const oldEvents = await events(owner, []);

  await step("The owner links; a refused link and a cancel leave no link", async () => {
    const denied = await call(SHIPLY_ROUTES.linkStart, owner, decodeShiplyStatus);
    fixture.deny(denied.userCode ?? "");
    const after = await until(async () => {
      const next = await status(owner);
      return next.state === "unlinked" && next;
    });
    assert.ok(after.reason);
    await call(SHIPLY_ROUTES.linkStart, owner, decodeShiplyStatus);
    assert.equal((await call(SHIPLY_ROUTES.linkCancel, owner, decodeShiplyStatus)).state, "unlinked");
    const linked = await link(owner, OWNER_EMAIL);
    assert.equal(linked.email, OWNER_EMAIL);
    assert.deepEqual(linked.hostOffer, { supported: true, enabled: false, connected: false });
  });

  const run = await step("The owner starts a free device and reads its frame", async () => {
    const list = await devicesOf(owner);
    assert.ok(list.devices.some((device) => device.id === `local:${SIMULATOR.id}` && device.shiplyId === null));
    assert.ok(list.policy);
    const started = await call(SHIPLY_ROUTES.start, owner, decodeShiplyStartResult, { goal: "Check", key: "k1" });
    assert.equal(started.state, "ready");
    const ref = { task: started.session.task, lease: started.session.lease };
    const again = await call(SHIPLY_ROUTES.start, owner, decodeShiplyStartResult, { goal: "Check", key: "k1" });
    assert.ok(again.state === "ready" && again.session.lease === ref.lease, "The same key booked twice.");
    const frame = await call(SHIPLY_ROUTES.frame, owner, decodeShiplyFrameResult, ref);
    assert.ok(frame.frame);
    assert.deepEqual(Buffer.from(frame.frame.data, "base64"), FIXTURE_FRAME);
    const same = await call(SHIPLY_ROUTES.frame, owner, decodeShiplyFrameResult, { ...ref, etag: frame.frame.etag });
    assert.deepEqual(same, { frame: null, unchanged: true });
    const holder = randomUUID();
    for (const op of ["take", "beat", "input", "resume"] as const) {
      const response = await wire(SHIPLY_ROUTES.control, {
        token: owner,
        body: { ...ref, holder, op, ...(op === "input" ? { action: { type: "tap", x: 0, y: 1 } } : {}) },
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
    }
    assert.deepEqual(fixture.controls.find((control) => control.op === "input")?.action, {
      type: "tap",
      x: 0,
      y: 99,
    });
    return ref;
  });

  await step("Another member cannot read or use the owner's link", async () => {
    const before = await status(member);
    assert.equal(before.state, "unlinked");
    assert.equal(before.hostOffer, null);
    assert.equal(before.email, null);
    assert.deepEqual(await sessionsOf(member), { sessions: [], requests: [] });
    const own = await devicesOf(member);
    assert.deepEqual(own.devices, []);
    for (const path of [SHIPLY_ROUTES.session, SHIPLY_ROUTES.frame, SHIPLY_ROUTES.stop]) {
      assert.notEqual((await wire(path, { token: member, body: run })).status, 200, path);
    }
    assert.equal((await wire(SHIPLY_ROUTES.setHostOffer, { token: member, body: { enabled: true } })).status, 403);
    await link(member, MEMBER_EMAIL);
    assert.deepEqual((await sessionsOf(member)).sessions, []);
    for (const [path, body] of [
      [SHIPLY_ROUTES.session, run],
      [SHIPLY_ROUTES.frame, run],
      [SHIPLY_ROUTES.stop, run],
      [SHIPLY_ROUTES.replay, { ...run, offset: 0 }],
      [SHIPLY_ROUTES.control, { ...run, holder: randomUUID(), op: "take" }],
    ] as const) {
      assert.equal((await wire(path, { token: member, body })).status, 404, path);
    }
    // A member key in the body changes nothing.
    const spoofed = await wire(SHIPLY_ROUTES.status, { token: member, body: { memberId: ownerId } });
    assert.ok(decodeShiplyStatus(spoofed.body).email === MEMBER_EMAIL);
  });

  await step("Events go only to the devices of the member who changed, and only with the capability", async () => {
    await until(() => fixture.streams(OWNER_EMAIL) > 0);
    const before = { owner: ownerEvents.count, member: memberEvents.count };
    // Let the changes of the member's link end before the count.
    await sessionsOf(member);
    const memberBefore = memberEvents.count;
    fixture.emit(OWNER_EMAIL);
    await until(() => ownerEvents.count > before.owner);
    assert.equal(memberEvents.count, memberBefore);
    assert.equal(oldEvents.count, 0);
  });

  await step("Stop releases the device, and the replay comes in chunks", async () => {
    const stopped = await wire(SHIPLY_ROUTES.stop, { token: owner, body: run });
    assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
    const parts: Buffer[] = [];
    let offset = 0;
    for (;;) {
      const chunk = await call(SHIPLY_ROUTES.replay, owner, decodeShiplyReplayChunk, { ...run, offset });
      const data = Buffer.from(chunk.data, "base64");
      parts.push(data);
      offset += data.length;
      if (chunk.done) break;
    }
    assert.ok(parts.length > 2);
    assert.ok(Buffer.concat(parts).equals(FIXTURE_REPLAY));
  });

  await step("A token that ends soon is refreshed once for many calls, and the new one is kept", async () => {
    const before = fixture.counts.refresh;
    const file = await readFile(linkFile, "utf8");
    clockOffset += 3_560_000;
    await Promise.all(Array.from({ length: 5 }, () => sessionsOf(owner)));
    assert.equal(fixture.counts.refresh, before + 1);
    assert.notEqual(await readFile(linkFile, "utf8"), file);
    fixture.expireAccess(OWNER_EMAIL);
    await sessionsOf(owner);
    assert.equal((await status(owner)).state, "linked");
  });

  await step("A lost refresh answer does not end the link", async () => {
    fixture.expireAccess(OWNER_EMAIL);
    fixture.loseNextRefreshAnswer();
    await sessionsOf(owner);
    assert.equal((await status(owner)).state, "linked");
  });

  await step("An outage is offline, keeps the link, and keeps this computer's devices", async () => {
    fixture.setOffline(true);
    assert.equal((await wire(SHIPLY_ROUTES.sessions, { token: owner })).status, 400);
    const down = await status(owner);
    assert.equal(down.state, "offline");
    assert.ok(down.reason);
    assert.ok((await devicesOf(owner)).devices.some((device) => device.id === `local:${SIMULATOR.id}`));
    fixture.setOffline(false);
    await sessionsOf(owner);
    assert.equal((await status(owner)).state, "linked");
  });

  await step("A paid device waits for the person; the agent cannot approve", async () => {
    assert.ok(!DEVICE_TOOL_DEFINITIONS.some((definition) => /approv(e|al)$/u.test(definition.name)));
    const asked = await tool(memberId, "device_start", { goal: "Check on iOS", device: FIXTURE_PAID_DEVICE });
    assert.equal(asked.value.state, "approval_required");
    assert.equal(asked.cards.length, 0);
    const requestId = asked.approvals[0];
    assert.ok(requestId);
    // The same key asks the same question; it does not make a second request or book.
    await tool(memberId, "device_start", {
      goal: "Check on iOS",
      device: FIXTURE_PAID_DEVICE,
      key: asked.value.key,
    });
    assert.equal((await sessionsOf(member)).requests.length, 1);
    const approve = (token: string, maxCents: number) =>
      wire(SHIPLY_ROUTES.approve, { token, body: { requestId, maxCents } });
    assert.equal((await approve(owner, FIXTURE_MAX_CENTS)).status, 404);
    assert.equal((await wire(SHIPLY_ROUTES.request, { token: owner, body: { requestId } })).status, 404);
    assert.equal((await approve(member, FIXTURE_MAX_CENTS - 1)).status, 409);
    assert.equal(fixture.counts.approve, 0);
    const approved = decodeShiplyStartResult((await approve(member, FIXTURE_MAX_CENTS)).body);
    assert.equal(approved.state, "ready");
    await approve(member, FIXTURE_MAX_CENTS);
    assert.equal(fixture.counts.approve, 1, "One press books once.");
  });

  await step("Agent tools use the link of the person who asked", async () => {
    const stranger = await tool("member-without-link", "device_start", { goal: "Check" });
    assert.equal(stranger.success, false);
    const started = await tool(ownerId, "device_start", { goal: "Check the page" });
    assert.equal(started.value.state, "ready");
    const session = started.cards[0];
    assert.ok(session);
    const ref = { task: session.task, lease: session.lease };
    const screen = await tool(ownerId, "device_act", { ...ref, action: { type: "screen" } });
    assert.ok(screen.items.some((item) => item.type === "inputImage"));
    const other = await tool(memberId, "device_act", { ...ref, action: { type: "screen" } });
    assert.equal(other.success, false);
    const stopped = await tool(ownerId, "device_stop", ref);
    assert.equal(stopped.value.state, "ended");
  });

  await step("A chat shows one card for a session, and Delete history releases the device", async () => {
    const agent = await runCauseEffect(
      service.createAgentProfile({ name: "Tester", description: "Tester", avatarSeed: "tester", avatarHue: null }),
    );
    const threadId = agentStore.ensureThreadIdNow(agent.id);
    const input = { goal: "Card", key: "card", threadId };
    const missing = await wire(SHIPLY_ROUTES.start, { token: owner, body: { ...input, threadId: "missing" } });
    assert.equal(missing.status, 404);
    const started = await call(SHIPLY_ROUTES.start, owner, decodeShiplyStartResult, input);
    assert.equal(started.state, "ready");
    const repeated = await call(SHIPLY_ROUTES.start, owner, decodeShiplyStartResult, input);
    assert.ok(repeated.state === "ready" && repeated.session.lease === started.session.lease);
    const itemType = deviceSessionItemType({ kind: "session", ...started.session });
    const cards = (await runCauseEffect(service.readConversation(agent.id))).messages.filter(
      (message) => message.itemType === itemType,
    );
    assert.equal(cards.length, 1);
    assert.ok(cards[0]?.text);
    await runCauseEffect(service.deleteAgentHistory(agent.id));
    await until(async () => (await sessionsOf(owner)).sessions.find((s) => s.goal === "Card")?.state === "ended");
  });

  await step("The owner offers this computer's simulator; a lease runs, answers busy and uploads", async () => {
    const offered = await call(SHIPLY_ROUTES.setHostOffer, owner, decodeShiplyStatus, { enabled: true });
    assert.equal(offered.hostOffer?.enabled, true);
    await until(async () => (await status(owner)).hostOffer?.connected);
    await until(() => fixture.hostPolls.length > 1);
    assert.ok(fixture.hostPolls.every((poll) => poll.email === OWNER_EMAIL));
    const firstPoll = fixture.hostPolls[0]?.devices;
    assert.ok(Array.isArray(firstPoll));
    assert.deepEqual(
      firstPoll.filter(isDynamicRecord).map((device) => device.model),
      ["iphone", "ipad"],
    );
    const local = (await devicesOf(owner)).devices.filter((device) => device.id === `local:${SIMULATOR.id}`);
    assert.equal(local.length, 1);
    assert.ok(local[0]?.shiplyId?.startsWith("host:"));
    const device = SIMULATOR.id;
    const lease = "host-lease";
    fixture.hostLeases.push({ lease, device, until: Date.now() + 600_000, task: "host-task" });
    let number = 0;
    const command = async (action: Parameters<typeof fixture.hostCommands.push>[0]["action"]) => {
      const id = `command-${++number}`;
      fixture.hostCommands.push({ id, device, lease, action, deadline: Date.now() + 20_000, task: "host-task" });
      return until(() => fixture.hostReplies.find((reply) => reply.id === id));
    };
    assert.equal((await command({ type: "start" })).ok, true);
    const screen = await command({ type: "screen" });
    assert.ok(screen.ok === true && typeof screen.data === "string");
    assert.equal((await command({ type: "tap", x: 50, y: 50 })).ok, true);
    assert.equal((await command({ type: "type", text: "hello" })).ok, true);
    assert.equal((await command({ type: "press-key", key: "enter" })).ok, true);
    assert.equal(devices.inputs.length, 4);
    devices.state.personDriving = true;
    const busy = await command({ type: "tap", x: 10, y: 10 });
    assert.deepEqual([busy.ok, busy.error], [false, "busy"]);
    devices.state.personDriving = false;
    assert.equal((await command({ type: "stop" })).ok, true);
    fixture.hostLeases.length = 0;
    await until(() => fixture.hostReplays.length === 1);
    assert.ok(fixture.hostReplays[0]?.query.includes(`lease=${lease}`));
    assert.equal(devices.state.watchers, 0);
    // A lease that runs when the switch goes off stops too.
    fixture.hostLeases.push({ lease: "late-lease", device, until: Date.now() + 600_000, task: "late-task" });
    fixture.hostCommands.push({ id: "late", device, lease: "late-lease", action: { type: "start" }, deadline: 0 });
    await until(() => devices.state.watchers === 1);
    await call(SHIPLY_ROUTES.setHostOffer, owner, decodeShiplyStatus, { enabled: false });
    await until(() => devices.state.watchers === 0 && fixture.hostReplays.length === 2);
    assert.equal(recordings.stopped, recordings.started);
  });

  await step("The links survive a restart, encrypted", async () => {
    const file = await readFile(linkFile, "utf8");
    assert.ok(fixture.secrets.every((value) => !file.includes(value)));
    assert.ok(!file.includes(OWNER_EMAIL));
    await Effect.runPromise(shiply.stop());
    shiply = await startHost();
    port = await serve(true);
    assert.equal((await status(await signIn(OWNER))).email, OWNER_EMAIL);
    assert.equal((await status(await signIn(MEMBER))).email, MEMBER_EMAIL);
  });

  await step("A removed link asks to link again; unlink works offline", async () => {
    const ownerNext = await signIn(OWNER);
    const memberNext = await signIn(MEMBER);
    fixture.revoke(MEMBER_EMAIL);
    assert.notEqual((await wire(SHIPLY_ROUTES.sessions, { token: memberNext })).status, 401);
    const refused = await status(memberNext);
    assert.equal(refused.state, "reconnect");
    assert.ok(refused.reason);
    assert.equal((await status(ownerNext)).state, "linked");
    await link(memberNext, MEMBER_EMAIL);
    fixture.setOffline(true);
    assert.equal((await call(SHIPLY_ROUTES.unlink, memberNext, decodeShiplyStatus)).state, "unlinked");
    fixture.setOffline(false);
    const revoked = fixture.counts.revoke;
    assert.equal((await call(SHIPLY_ROUTES.unlink, ownerNext, decodeShiplyStatus)).state, "unlinked");
    assert.equal(fixture.counts.revoke, revoked + 1);
    assert.deepEqual(JSON.parse(await readFile(linkFile, "utf8")).links, {});
  });

  await step("Verified accounts use included devices, without a link or cross-member reads", async () => {
    const { privateKey, publicKey } = await generateKeyPair("EdDSA", { extractable: true });
    const accounts = openSelfHostedD1(
      join(root, "shiply-accounts.sqlite"),
      resolve(import.meta.dirname, "../apps/auth-api/migrations"),
    );
    const pem = await exportPKCS8(privateKey);
    const bindings = { DB: accounts.d1, POKEBOTS_SHIPLY_INCLUDED_PRIVATE_KEY: pem };
    for (const [member, registeredAt] of [
      ["first", Date.now() - 172_800_000],
      ["second", Date.now() - 172_800_000],
      ["new", Date.now()],
    ] as const) {
      accounts.database
        .prepare("INSERT INTO users (id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(member, member, `${member}@example.com`, registeredAt, registeredAt);
    }
    const proofRequest = () =>
      new Request("https://api.pokebots.xyz/v1/me/integrations/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audience: "shiply:included", sub: "wrong", workspace: "wrong" }),
      });
    const verifiedAccounts = new Set<string>();
    const includedFixture = await startShiplyFixture({
      verificationOrigin: "https://devices.mcpbox.dev",
      verifyIncludedProof: async (proof) => {
        const { payload } = await jwtVerify(proof, publicKey, {
          issuer: "https://api.pokebots.xyz",
          audience: "shiply:included",
          algorithms: ["EdDSA"],
        });
        assert.ok(payload.sub && payload.sub !== "wrong");
        assert.ok(payload.jti && payload.iat && payload.exp);
        assert.equal(payload.exp - payload.iat, 60);
        assert.equal(payload.scope, "devices control replays");
        assert.equal(payload.tier, "free");
        assert.equal(payload.verified, true);
        assert.equal(payload.workspace, "local");
        verifiedAccounts.add(payload.sub);
        return payload.sub;
      },
    });
    let signedIn = true;
    const includedPath = join(root, "included-links.json");
    const includedHost = await createShiplyHost({
      path: includedPath,
      cipher,
      devices: null,
      owner: () => "first",
      frameSize: () => ({ width: 100, height: 100 }),
      wait: (ms, signal) => waitFor(Math.min(ms, 20), signal),
      included: (member) =>
        signedIn && ["first", "second", "new"].includes(member)
          ? {
              identity: member,
              proof: issueIntegrationToken(proofRequest(), member, bindings).pipe(
                Effect.map((reply) => Redacted.make("accessToken" in reply ? reply.accessToken : "")),
                Effect.mapError(() => new Error("Proof was refused.")),
              ),
            }
          : null,
      fetch: (input, init) => {
        const url = new URL(input);
        assert.equal(url.origin, "https://devices.mcpbox.dev");
        assert.equal(init.redirect, "error");
        return fetch(includedFixture.url + url.pathname + url.search, init);
      },
    });
    try {
      assert.equal(includedHost.service.status("first", { owner: true }).included, true);
      assert.equal(includedHost.service.status("anonymous", { owner: false }).included, undefined);
      const [listed, alsoListed] = await Promise.all([
        Effect.runPromise(includedHost.service.devices("first")),
        Effect.runPromise(includedHost.service.devices("first")),
      ]);
      assert.equal(listed.usage?.remainingStarts, 2);
      assert.equal(alsoListed.usage?.maxMinutes, 5);
      assert.equal(includedFixture.counts.included, 1);
      const started = await Effect.runPromise(
        includedHost.service.start("first", { key: "included", goal: "Check the website" }),
      );
      assert.equal(started.state, "ready");
      assert.equal(started.usage?.remainingStarts, 1);
      if (started.state !== "ready") throw new Error("Missing included session.");
      await assert.rejects(Effect.runPromise(includedHost.service.session("second", started.session)), /NOT_FOUND/u);
      const native = await Effect.runPromise(
        includedHost.service.start("first", {
          key: "native",
          goal: "Check a native app",
          platform: "ios",
        }),
      );
      assert.equal(native.state, "unavailable");
      assert.equal(native.state === "unavailable" && native.code, "INCLUDED_UNAVAILABLE");
      const duration = await Effect.runPromise(
        includedHost.service.start("first", {
          key: "duration",
          goal: "Check the website",
          minutes: 6,
        }),
      );
      assert.equal(duration.state === "unavailable" && duration.code, "INCLUDED_DURATION");
      assert.deepEqual([...verifiedAccounts].sort(), ["first", "second"]);
      await assert.rejects(Effect.runPromise(issueIntegrationToken(proofRequest(), "new", bindings)), /24 hours/u);
      await assert.rejects(
        Effect.runPromise(
          issueIntegrationToken(proofRequest(), "first", {
            ...bindings,
            AUTH_EXPOSE_DEVELOPMENT_CODE: "true",
          }),
        ),
        /Included devices are off/u,
      );
      const now = Date.now();
      const sessionExpiresAt = now + 30_000;
      const hostId = randomUUID();
      const sessionId = randomUUID();
      const membershipId = randomUUID();
      const accountToken = randomToken();
      const machineToken = randomToken();
      const accountHash = await Effect.runPromise(sha256(accountToken));
      const machineHash = await Effect.runPromise(sha256(machineToken));
      accounts.database
        .prepare(
          "INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(randomUUID(), "second", accountHash, sessionExpiresAt, now, now);
      accounts.database
        .prepare(
          "INSERT INTO remote_hosts (host_id, owner_user_id, name, machine_token_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(hostId, "first", "Fixture host", machineHash, now, now);
      accounts.database
        .prepare(
          "INSERT INTO remote_memberships (membership_id, host_id, user_id, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(membershipId, hostId, "second", "member", now, now);
      accounts.database
        .prepare(
          "INSERT INTO remote_sessions (session_id, host_id, user_id, membership_id, started_at, expires_at, auth_session_hash) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(sessionId, hostId, "second", membershipId, now, sessionExpiresAt, accountHash);
      const grantResult = await Effect.runPromise(
        issueIntegrationToken(
          new Request("https://api.pokebots.xyz/v1/me/integrations/token", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "grant", remoteSessionId: sessionId }),
          }),
          "second",
          { ...bindings, POKEBOTS_INTEGRATION_PRIVATE_KEY: "fixture" },
          undefined,
          accountToken,
        ),
      );
      assert.ok("grant" in grantResult);
      const remoteKeys = await generateKeyPair("ES256", { extractable: true });
      const remote = new RemoteControlPlane({
        DB: accounts.d1,
        REMOTE_TICKET_KEY_ID: "fixture",
        REMOTE_TICKET_PRIVATE_JWK: JSON.stringify(await exportJWK(remoteKeys.privateKey)),
        REMOTE_TICKET_PUBLIC_JWKS: JSON.stringify({
          keys: [{ ...(await exportJWK(remoteKeys.publicKey)), kid: "fixture" }],
        }),
      });
      const exchange = (credential: string) =>
        exchangeIntegrationGrant(
          new Request("https://api.pokebots.xyz/v2/remote/integrations/token", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              audience: "shiply:included",
              grant: grantResult.grant,
              machineToken: credential,
              workspace: "fake",
              sub: "first",
            }),
          }),
          hostId,
          remote,
          bindings,
        );
      await assert.rejects(Effect.runPromise(exchange(randomToken())), /host credential is invalid/u);
      const joinedProof = await Effect.runPromise(exchange(machineToken));
      const joined = await jwtVerify(joinedProof.accessToken, publicKey, {
        issuer: "https://api.pokebots.xyz",
        audience: "shiply:included",
        algorithms: ["EdDSA"],
      });
      assert.equal(joined.payload.sub, "second");
      assert.equal(joined.payload.workspace, hostId);
      assert.ok(joinedProof.expiresAt <= sessionExpiresAt);
      accounts.database.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ?").run(now, accountHash);
      await assert.rejects(Effect.runPromise(exchange(machineToken)), /integration token request is invalid/iu);

      signedIn = false;
      assert.deepEqual((await Effect.runPromise(includedHost.service.devices("first"))).devices, []);
      signedIn = true;
      const linkStatus = await Effect.runPromise(includedHost.service.linkStart("first", { owner: true }));
      assert.ok(linkStatus.userCode);
      includedFixture.approve(linkStatus.userCode, "personal@example.com");
      await until(() => includedHost.service.status("first", { owner: true }).state === "linked");
      const personal = await Effect.runPromise(includedHost.service.devices("first"));
      assert.equal(personal.usage, undefined);
      assert.ok(personal.devices.some((device) => device.id === FIXTURE_PAID_DEVICE));
      assert.equal(includedFixture.counts.included, 2);
      const file = await readFile(includedPath, "utf8").catch(() => "");
      for (const secret of includedFixture.secrets) {
        assert.ok(!file.includes(secret), "An included credential was written to disk.");
        assert.ok(!logged.join("\n").includes(secret), "An included credential was logged.");
      }
    } finally {
      await Effect.runPromise(includedHost.stop());
      await includedFixture.close();
      accounts.database.close();
    }
  });

  await step("No token reaches a response, an event, a tool answer or a log", async () => {
    assert.ok(fixture.secrets.length > 6);
    const seen = [...bodies, ...logged].join("\n");
    for (const value of fixture.secrets) assert.ok(!seen.includes(value), "A secret left the host.");
    assert.ok(!seen.includes("fixture-provider-key"), "A field outside the contract passed.");
  });

  report.passed = true;
} catch (error) {
  process.exitCode = 1;
  process.stdout.write(`${error instanceof Error ? error.stack : String(error)}\n`);
} finally {
  for (const socket of sockets) socket.close();
  await Effect.runPromise(shiply.stop()).catch(() => undefined);
  for (const server of servers) await Effect.runPromise(server.stop()).catch(() => undefined);
  if (agents) await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await fixture.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ passed: report.passed, steps: report.steps.length })}\n`);
}
