// Checks `device-view-v1` through the Team API: a member lists the host's devices, opens a view,
// gets the screen config and the JPEG frames on the socket, sends touch, button, text and key
// input back, and closes the view. A host without devices does not advertise the capability and
// refuses the routes.
//
// A real `TeamApiServer` on loopback serves the routes with a real `DeviceViewGateway`, wired as
// `HostService` wires it. The device source is synthetic: it answers one simulator, sends a
// synthetic frame for each input, and records the input it gets. No simulator and no serve-sim
// helper starts. The same source also answers one cloud phone, so the list, the input and the end
// of that phone are checked without a Limrun account. The socket is a direct socket with the
// member's token, as a desktop on the same network opens it; a tunneled socket goes through the
// same gateway after the tunnel allowlist.
// Run it with `bun scripts/device-view-e2e.ts`.
// Writes .openbot-build/device-view-e2e.json.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { TEAM_APP_VERSION_HEADER, TEAM_PROTOCOL_VERSION_HEADER } from "@pokebots/contracts/team-protocol";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import {
  DEVICE_VIEW_ACK_QUERY,
  DEVICE_VIEW_CAPABILITY,
  DEVICE_VIEW_CODECS,
  DEVICE_VIEW_ROUTES,
  type DeviceSummary,
  type DeviceViewInput,
  decodeDeviceList,
  decodeDeviceViewHostMessage,
  decodeDeviceViewSession,
  encodeDeviceViewInput,
} from "@pokebots/contracts/team-protocol/device-view-v1";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { plugin } from "bun";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { DeviceSource, DeviceWatcher } from "../src/main/device-service";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const OUT = resolve(import.meta.dirname, "../.openbot-build");
const REPORT = join(OUT, "device-view-e2e.json");
const APP_VERSION = "0.0.0-e2e";
const STEP_DEADLINE_MS = 30_000;
const OWNER = { username: "owner-user", password: "owner-password-123" };
const DEVICE: DeviceSummary = {
  id: "E2E-SIMULATOR",
  name: "iPhone E2E",
  source: "simulator",
  platform: "ios",
  osVersion: "iOS 27.2",
};
const CLOUD: DeviceSummary = {
  id: "limrun:e2e-phone",
  name: "Cloud iPhone",
  source: "limrun",
  platform: "ios",
  osVersion: "",
};
const CLOUD_ENDED = "This cloud iPhone stopped.";
const CONFIG = { width: 1206, height: 2622, orientation: "portrait" };

// The main process imports Electron. No check here opens a window.
plugin({
  name: "device-view-electron-boundary",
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
const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");
const { DeviceViewGateway } = await import("../src/main/device-view-gateway");

interface Step {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}

const report: { passed: boolean; unverified: string[]; steps: Step[] } = {
  passed: false,
  unverified: [
    "A real simulator and the serve-sim helper. The device source is synthetic; the Device pane proof screenshots cover the real helper.",
    "A real Limrun account. The cloud phone in this check is synthetic.",
    "A socket over the WebRTC tunnel. The check opens a direct socket; both reach the same gateway.",
    "Frame scaling with nativeImage. The check passes no scaler, so frames go at their own size.",
  ],
  steps: [],
};

async function step<T>(name: string, run: () => Promise<T>) {
  process.stdout.write(`- ${name}\n`);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error(`No result within ${STEP_DEADLINE_MS} ms.`)), STEP_DEADLINE_MS);
      }),
    ]);
    report.steps.push({ name, passed: true, detail: value });
    return value;
  } catch (error) {
    report.steps.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    clearTimeout(deadline);
  }
}

/** A JPEG-shaped frame whose middle byte says which frame it is. */
function frame(index: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, index & 0xff, 0xff, 0xd9]);
}

/** The synthetic device source: one simulator and one cloud phone. Each sends a frame, then one more for each input. */
function syntheticDevices() {
  const inputs: DeviceViewInput[] = [];
  const cloudInputs: DeviceViewInput[] = [];
  const watchers = new Set<DeviceWatcher>();
  const cloudWatchers = new Set<DeviceWatcher>();
  let frames = 0;
  let stops = 0;
  const source: DeviceSource = {
    available: true,
    list: () => Effect.succeed([DEVICE, CLOUD]),
    watch: (deviceId, watcher) =>
      Effect.sync(() => {
        const cloud = deviceId === CLOUD.id;
        assert.ok(deviceId === DEVICE.id || cloud, deviceId);
        const group = cloud ? cloudWatchers : watchers;
        const recorded = cloud ? cloudInputs : inputs;
        group.add(watcher);
        watcher.config(CONFIG);
        watcher.frame(frame(++frames));
        return {
          input: (input) => {
            recorded.push(input);
            for (const each of group) each.frame(frame(++frames));
          },
          stop: () =>
            Effect.sync(() => {
              stops += 1;
              group.delete(watcher);
            }),
        };
      }),
  };
  return {
    source,
    inputs,
    cloudInputs,
    watchers,
    stops: () => stops,
    endCloud: (reason: string) => {
      for (const watcher of cloudWatchers) watcher.ended(reason);
      cloudWatchers.clear();
    },
  };
}

const root = await mkdtemp(join(tmpdir(), "openbot-device-view-"));
const userData = join(root, "user-data");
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

const database = new PokebotsDatabase(userData);
const agentStore = new AgentStore(userData, join(root, "home"), database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
const servers: InstanceType<typeof TeamApiServer>[] = [];
let agents: AgentService | undefined;

/** One HTTP request of a protocol 10 peer that advertises the current capabilities. */
async function wire(
  port: number,
  input: { method: string; path: string; body?: unknown; token?: string },
): Promise<{ status: number; body: unknown }> {
  const headers = new Headers({
    Accept: "application/json",
    [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
    [TEAM_APP_VERSION_HEADER]: APP_VERSION,
    ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
  });
  if (input.body !== undefined) headers.set("Content-Type", "application/json");
  if (input.token) headers.set("Authorization", `Bearer ${input.token}`);
  const response = await fetch(`http://127.0.0.1:${port}${input.path}`, {
    method: input.method,
    headers,
    body: input.body === undefined ? null : JSON.stringify(input.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** A socket and the messages it got, with a wait for the next message that matches. */
function openSocket(url: string, token: string) {
  const socket = new WebSocket(url, [`openbot-token.${token}`]);
  socket.binaryType = "arraybuffer";
  const messages: (string | Uint8Array)[] = [];
  const waiters = new Set<() => void>();
  let closed: { code: number; reason: string } | null = null;
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") messages.push(event.data);
    else if (event.data instanceof ArrayBuffer) messages.push(new Uint8Array(event.data));
    for (const wake of [...waiters]) wake();
  });
  socket.addEventListener("close", (event) => {
    closed = { code: event.code, reason: event.reason };
    for (const wake of [...waiters]) wake();
  });
  const until = <T>(read: () => T | undefined): Promise<T> =>
    new Promise((resolveValue) => {
      const check = () => {
        const value = read();
        if (value === undefined) return;
        waiters.delete(check);
        resolveValue(value);
      };
      waiters.add(check);
      check();
    });
  const binaries = () => messages.filter((message): message is Uint8Array => message instanceof Uint8Array);
  return {
    socket,
    messages,
    binaries,
    nextBinary: (count: number) => until(() => binaries()[count - 1]),
    closed: () => until(() => closed ?? undefined),
    opened: () =>
      new Promise<void>((resolveOpen, reject) => {
        socket.addEventListener("open", () => resolveOpen(), { once: true });
        socket.addEventListener("error", () => reject(new Error("The socket failed to open.")), { once: true });
      }),
  };
}

async function signIn(port: number): Promise<string> {
  const login = await wire(port, { method: "POST", path: "/v1/auth/login", body: OWNER });
  assert.equal(login.status, 200, `Login failed: ${JSON.stringify(login.body)}`);
  assert.ok(isDynamicRecord(login.body) && typeof login.body.sessionToken === "string");
  return login.body.sessionToken;
}

async function capabilitiesOf(port: number): Promise<string[]> {
  const compatibility = await wire(port, { method: "GET", path: TEAM_API_ROUTES.compatibility });
  assert.ok(isDynamicRecord(compatibility.body) && Array.isArray(compatibility.body.capabilities));
  return compatibility.body.capabilities.filter((value): value is string => typeof value === "string");
}

try {
  const devices = syntheticDevices();
  const { port, token } = await step("Start the host with a device source, and sign in", async () => {
    await runCauseEffect(sidebar.initialize());
    await runCauseEffect(agentStore.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(team.initialize());
    agents = new AgentService({ store: agentStore, mailbox, browser: agentBrowser, sidebarLayout: sidebar });
    await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
    // As `HostService` wires it.
    const deviceView = new DeviceViewGateway({
      devices: devices.source,
      authenticate: (sessionToken) => team.authenticate(sessionToken),
    });
    const server = new TeamApiServer({
      store: team,
      agents,
      mailbox,
      browser: teamBrowser,
      sidebarLayout: sidebar,
      appVersion: APP_VERSION,
      deviceView,
    });
    servers.push(server);
    const started = await Effect.runPromise(server.start());
    return { port: started, token: await signIn(started) };
  });

  await step("The host advertises device-view-v1", async () => {
    const capabilities = await capabilitiesOf(port);
    assert.ok(capabilities.includes(DEVICE_VIEW_CAPABILITY), "The capability is missing.");
    return { advertised: true };
  });

  await step("A member lists the host's devices", async () => {
    const response = await wire(port, { method: "POST", path: DEVICE_VIEW_ROUTES.list, body: {}, token });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const list = decodeDeviceList(response.body);
    assert.deepEqual(list.devices, [DEVICE, CLOUD]);
    return list;
  });

  const session = await step("A member opens a view of the device", async () => {
    const response = await wire(port, {
      method: "POST",
      path: DEVICE_VIEW_ROUTES.open,
      body: { deviceId: DEVICE.id },
      token,
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    // The client reads the answer through the frozen codec, as the remote transport does.
    const codec = DEVICE_VIEW_CODECS.get(DEVICE_VIEW_ROUTES.open);
    assert.ok(codec, "The route has no codec.");
    return decodeDeviceViewSession(codec.response(response.status, response.body));
  });

  const view = await step("The socket sends the screen config and the first frame", async () => {
    const url = new URL(session.streamPath, `ws://127.0.0.1:${port}`);
    url.searchParams.set(DEVICE_VIEW_ACK_QUERY, "1");
    const opened = openSocket(url.toString(), token);
    await opened.opened();
    const first = await opened.nextBinary(1);
    assert.deepEqual([...first], [...frame(1)], "The first frame is not the device's frame.");
    const configText = opened.messages.find((message): message is string => typeof message === "string");
    assert.ok(configText, "The host sent no config.");
    const config = decodeDeviceViewHostMessage(configText);
    assert.deepEqual(config, { type: "config", ...CONFIG });
    return { opened, config, firstFrameBytes: first.byteLength };
  });
  const socket = view.opened;

  await step("Touch, button, text and key input reach the device, and frames follow the acks", async () => {
    const sent: DeviceViewInput[] = [
      { type: "touch", phase: "begin", x: 0.25, y: 0.5 },
      { type: "touch", phase: "move", x: 0.3, y: 0.55 },
      { type: "touch", phase: "end", x: 0.3, y: 0.55 },
      { type: "button", button: "home" },
      { type: "text", text: "Hi" },
      { type: "key", key: "Enter" },
    ];
    for (const input of sent) socket.socket.send(encodeDeviceViewInput(input));
    socket.socket.send(encodeDeviceViewInput({ type: "ack" }));
    // Two frames may be in flight before an ack, so the second frame comes after the first ack.
    const second = await socket.nextBinary(2);
    await new Promise<void>((resolveInputs) => {
      const check = () => (devices.inputs.length >= sent.length ? resolveInputs() : setTimeout(check, 10));
      check();
    });
    assert.deepEqual(devices.inputs, sent, "The device did not get the input in order.");
    return { inputs: devices.inputs.length, secondFrame: second[4] };
  });

  await step("Input out of bounds closes the socket with a policy error", async () => {
    socket.socket.send(JSON.stringify({ type: "touch", phase: "begin", x: 4, y: 0.5 }));
    const closed = await socket.closed();
    assert.equal(closed.code, 1008, `The socket closed with ${closed.code}.`);
    await new Promise<void>((resolveStop) => {
      const check = () => (devices.watchers.size === 0 ? resolveStop() : setTimeout(check, 10));
      check();
    });
    return { code: closed.code, watchersLeft: devices.watchers.size, stops: devices.stops() };
  });

  await step("A member closes a view; closing it again answers not found", async () => {
    const opened = await wire(port, {
      method: "POST",
      path: DEVICE_VIEW_ROUTES.open,
      body: { deviceId: DEVICE.id },
      token,
    });
    const next = decodeDeviceViewSession(opened.body);
    const first = await wire(port, {
      method: "POST",
      path: DEVICE_VIEW_ROUTES.close,
      body: { sessionId: next.id },
      token,
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const again = await wire(port, {
      method: "POST",
      path: DEVICE_VIEW_ROUTES.close,
      body: { sessionId: next.id },
      token,
    });
    assert.equal(again.status, 404, JSON.stringify(again.body));
    return { first: first.status, again: again.status };
  });

  await step("A socket without a token is refused", async () => {
    const opened = await wire(port, {
      method: "POST",
      path: DEVICE_VIEW_ROUTES.open,
      body: { deviceId: DEVICE.id },
      token,
    });
    const next = decodeDeviceViewSession(opened.body);
    const result = await new Promise<string>((resolveResult) => {
      const bare = new WebSocket(new URL(next.streamPath, `ws://127.0.0.1:${port}`).toString());
      bare.addEventListener("open", () => {
        bare.close();
        resolveResult("opened");
      });
      bare.addEventListener("error", () => resolveResult("refused"));
      bare.addEventListener("close", () => resolveResult("refused"));
    });
    assert.equal(result, "refused", "A socket without a token opened.");
    await wire(port, { method: "POST", path: DEVICE_VIEW_ROUTES.close, body: { sessionId: next.id }, token });
    return { result };
  });

  await step("A cloud phone takes input, then ends the view when the phone stops", async () => {
    const opened = await wire(port, {
      method: "POST",
      path: DEVICE_VIEW_ROUTES.open,
      body: { deviceId: CLOUD.id },
      token,
    });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    const cloudSession = decodeDeviceViewSession(opened.body);
    const url = new URL(cloudSession.streamPath, `ws://127.0.0.1:${port}`);
    url.searchParams.set(DEVICE_VIEW_ACK_QUERY, "1");
    const cloudSocket = openSocket(url.toString(), token);
    await cloudSocket.opened();
    await cloudSocket.nextBinary(1);
    const touch: DeviceViewInput = { type: "touch", phase: "begin", x: 0.5, y: 0.5 };
    cloudSocket.socket.send(encodeDeviceViewInput(touch));
    await new Promise<void>((resolveInputs) => {
      const check = () => (devices.cloudInputs.length >= 1 ? resolveInputs() : setTimeout(check, 10));
      check();
    });
    assert.deepEqual(devices.cloudInputs, [touch]);
    devices.endCloud(CLOUD_ENDED);
    const closed = await cloudSocket.closed();
    assert.equal(closed.code, 1000, `The socket closed with ${closed.code}.`);
    assert.equal(closed.reason, CLOUD_ENDED);
    return { code: closed.code, reason: closed.reason };
  });

  await step("A host without devices does not advertise the capability and refuses the routes", async () => {
    const plain = new TeamApiServer({
      store: team,
      agents: agents ?? assert.fail("No agent service."),
      mailbox,
      browser: teamBrowser,
      sidebarLayout: sidebar,
      appVersion: APP_VERSION,
    });
    servers.push(plain);
    const plainPort = await Effect.runPromise(plain.start());
    const capabilities = await capabilitiesOf(plainPort);
    assert.ok(!capabilities.includes(DEVICE_VIEW_CAPABILITY), "A host without devices advertised the capability.");
    const plainToken = await signIn(plainPort);
    const list = await wire(plainPort, { method: "POST", path: DEVICE_VIEW_ROUTES.list, body: {}, token: plainToken });
    assert.equal(list.status, 400, JSON.stringify(list.body));
    return { advertised: false, listStatus: list.status };
  });

  report.passed = true;
} finally {
  for (const server of servers) await Effect.runPromise(server.stop()).catch(() => undefined);
  if (agents) await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${REPORT}\n`);
}

if (!report.passed) process.exitCode = 1;
