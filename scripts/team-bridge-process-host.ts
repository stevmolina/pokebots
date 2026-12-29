// The Electron main process of `team-bridge-process-e2e.ts`: one host and one client of the real team
// WebRTC code. The host is `TeamWebRtcBridge` (switch off: a window of this process; on: the bridge
// process) with the real `TeamWebRtcHostGateway`, in front of a Team API stand-in. The client is
// `TeamWebRtcClientTransport` on a bridge with a window of this process. Real: Signal, WebRTC, the
// authentication handshake and the file transfer. Stand-ins: the account service, the database and the
// Team API.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createOpenBotLogger, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import { app, BrowserWindow, protocol } from "electron";
import { type WebSocket as ServerSocket, WebSocketServer } from "ws";
import {
  configureContentSecurityPolicy,
  configureRendererPermissions,
  serveApplicationProtocol,
} from "../src/main/renderer-session";
import { TeamWebRtcBridge } from "../src/main/team-webrtc-bridge";
import { TeamWebRtcClientTransport } from "../src/main/team-webrtc-client-transport";
import { TeamWebRtcHostGateway } from "../src/main/team-webrtc-host-gateway";

interface Settings {
  scenario: "session" | "kill" | "fallback" | "slow" | "orphan" | "measure";
  mode: "window" | "process";
  signalUrl: string;
  work: string;
  build: string;
  result: string;
}

const settings: Settings = JSON.parse(process.env.TEAM_BRIDGE_E2E ?? "{}");
delete process.env.TEAM_BRIDGE_E2E;
const logger = createOpenBotLogger("team-bridge-process-host");

const HOST_ID = `host-${settings.scenario}-${settings.mode}`;
const SESSION_ID = `session-${settings.scenario}-${settings.mode}`;
const FILE_BYTES = settings.scenario === "measure" ? 50 * 1024 * 1024 : 8 * 1024 * 1024;
// The same bytes in each run, so that the frames of the two modes can be compared.
const file = Buffer.alloc(FILE_BYTES);
for (let offset = 0, block = Buffer.from("team-bridge"); offset < FILE_BYTES; offset += block.length) {
  block = createHash("sha256").update(block).digest();
  block.copy(file, offset);
}
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function until(what: string, ready: () => boolean | Promise<boolean>, limitMs = 20_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

/** A Signal ticket. The stand-in token service of the E2E script reads the same JSON. */
function ticket(peer: "host" | "client", clientPublicKey?: string): string {
  const now = Math.floor(Date.now() / 1_000);
  return JSON.stringify({
    kind: "ticket",
    claims: {
      aud: "openbot-remote",
      jti: randomBytes(16).toString("hex"),
      sessionId: peer === "host" ? `${SESSION_ID}-host` : SESSION_ID,
      hostId: HOST_ID,
      userId: "user-1",
      membershipId: "member-1",
      role: peer === "host" ? "host" : "owner",
      authEpoch: 1,
      protocolMinimum: 1,
      protocolMaximum: 1,
      sessionExpiresAt: now + 86_400,
      iat: now,
      exp: now + 600,
      ...(clientPublicKey ? { clientPublicKey } : {}),
    },
  });
}

/** What the Team API stand-in got, for the parity of the two modes. */
const requests: unknown[] = [];
const eventSockets = new Set<ServerSocket>();

async function startTeamApi(): Promise<number> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      const path = request.url ?? "";
      requests.push({ method: request.method, path, bytes: body.length, sha: body.length ? sha(body) : null });
      if (path.startsWith("/v1/attachments/att-1")) {
        response.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": 'attachment; filename="file.bin"',
        });
        response.end(file);
        return;
      }
      // The answer of an upload is not under test.
      if (request.method === "POST") return void response.writeHead(204).end();
      response.writeHead(200, { "Content-Type": "application/json" });
      if (path === "/v1/compatibility")
        response.end(
          JSON.stringify({ appVersion: "1.0.0", protocol: { minimum: 1, maximum: 10 }, capabilities: [], absent: [] }),
        );
      else response.end(path.startsWith("/v1/agents") ? "[]" : "{}");
    });
  });
  const sockets = new WebSocketServer({ server, handleProtocols: () => "openbot-team-v1" });
  sockets.on("connection", (socket) => {
    eventSockets.add(socket);
    socket.on("close", () => eventSockets.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return address.port;
}

function emitEvent(revision: number, delta: string): void {
  const event = JSON.stringify({
    type: "conversation-delta",
    botId: "agent-1",
    threadId: "thread-1",
    turnId: "turn-1",
    messageId: "message-1",
    delta,
    createdAt: "2026-01-01T00:00:00.000Z",
    revision,
  });
  for (const socket of eventSockets) socket.send(event);
}

/** Random values differ in each session, so they are named by the order in which they first appear. */
function normalizer() {
  const names = new Map<string, string>();
  return (text: string) =>
    // The duration of a request is not part of the protocol.
    text
      .replace(/(app;dur=|x-pokebots-handler-ms\\?":\\?")[\d.]+/gu, "$1<ms>")
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|-----BEGIN PUBLIC KEY-----.*?-----END PUBLIC KEY-----|\{\\"kind\\":\\"ticket\\"[^}]*\}\}|[A-Za-z0-9_-]{40,}/gu,
        (value) => {
          let name = names.get(value);
          if (!name) {
            name = `<value-${names.size + 1}>`;
            names.set(value, name);
          }
          return name;
        },
      );
}

interface Frames {
  [channel: string]: string[];
}

/** The frames that a bridge gives to its owner, by channel. */
function recordFrames(bridge: TeamWebRtcBridge): Frames {
  const frames: Frames = {};
  const normalize = normalizer();
  bridge.on("data", (_peerId, channel, data) => {
    const entry =
      typeof data === "string"
        ? normalize(data)
        : `binary ${data.byteLength} ${sha(new Uint8Array(data.slice(-1024)))}`;
    const list = frames[channel] ?? [];
    list.push(entry);
    frames[channel] = list;
  });
  return frames;
}

const windowOptions = { preloadPath: join(settings.build, "preload.cjs") };

function hostBridge(directory = join(settings.work, "bridge")): TeamWebRtcBridge {
  return new TeamWebRtcBridge({
    ...windowOptions,
    process:
      settings.mode === "process"
        ? {
            directory,
            appArguments: [join(settings.build, "child.mjs")],
            rendererRoot: join(settings.build, "renderer"),
          }
        : null,
  });
}

async function startHost(bridge: TeamWebRtcBridge, port: number, keys: { publicKey: string; privateKey: string }) {
  let republishes = 0;
  const start = () =>
    Effect.runPromise(
      gateway.start({ hostId: HOST_ID, signalUrl: settings.signalUrl, ticket: ticket("host"), localApiPort: port }),
    );
  // Only what a host peer reads of the database.
  const store: ConstructorParameters<typeof TeamWebRtcHostGateway>[0]["store"] = Object.assign(Object.create(null), {
    openRemoteSession: () => ({ sessionToken: "local-session" }),
    closeRemoteSession: () => undefined,
    getMember: () => ({ id: "member-1" }),
    signRemoteAuthentication: (transcript: string) =>
      sign(null, Buffer.from(transcript), keys.privateKey).toString("base64url"),
  });
  const gateway: TeamWebRtcHostGateway = new TeamWebRtcHostGateway({
    bridge,
    appVersion: "1.0.0",
    transferDirectory: join(settings.work, "host-transfers"),
    store,
    verifyClientTicket: (value) => Effect.succeed(JSON.parse(value).claims),
    // What the host service does with a lost host peer: it publishes the host again.
    onSignalRecoveryFailure: () => {
      republishes += 1;
      void Effect.runPromise(gateway.stop())
        .then(start)
        .catch((error: unknown) => logger.error("The host did not publish again:", toLogValue(error)));
    },
  });
  await start();
  return { gateway, republishes: () => republishes };
}

async function startClient(publicKey: string) {
  const bridge = new TeamWebRtcBridge({ ...windowOptions, process: null });
  const unused = () => Effect.die(new Error("The E2E does not use this account call."));
  const transport = new TeamWebRtcClientTransport({
    bridge,
    listHosts: () => Effect.succeed([]),
    startSession: (hostId) => Effect.succeed({ sessionId: SESSION_ID, hostId, expiresAt: Date.now() + 86_400_000 }),
    issueTicket: (_sessionId, clientPublicKey) =>
      Effect.succeed({
        signalUrl: settings.signalUrl,
        ticket: ticket("client", clientPublicKey),
        expiresAt: Date.now() + 600_000,
      }),
    endSession: () => Effect.void,
    createInvite: unused,
    listInvites: unused,
    previewInvite: unused,
    acceptInvite: unused,
    revokeInvite: unused,
    listMembers: unused,
    updateMember: unused,
    removeMember: unused,
    removeOwnedHost: unused,
    downloadHostLogo: unused,
    getPrincipalId: () => "user-1",
    controlPlaneUrl: "http://127.0.0.1:1",
    transferDirectory: join(settings.work, "client-transfers"),
  });
  transport.pinHostKey(HOST_ID, publicKey);
  const events: { revision: number; delta: string; at: number }[] = [];
  let disconnects = 0;
  transport.on("event", (_hostId, event) => {
    if (event.type === "conversation-delta")
      events.push({ revision: event.revision, delta: event.delta, at: performance.now() });
  });
  transport.on("disconnected", () => {
    disconnects += 1;
  });
  const connect = () => Effect.runPromise(transport.connect(HOST_ID));
  /** As the server manager does after a lost connection: it tries again until the host is back. */
  const reconnect = async () => {
    await until("the client connects again", async () => {
      await Effect.runPromise(transport.retry(HOST_ID)).catch(() => undefined);
      return transport.isConnected(HOST_ID);
    });
  };
  const get = (path: string) => Effect.runPromise(transport.requestResponse(HOST_ID, path));
  const upload = (bytes: Uint8Array) =>
    Effect.runPromise(
      transport.requestResponse(HOST_ID, "/v1/attachments?name=up.bin", {
        method: "POST",
        body: bytes,
        contentType: "application/octet-stream",
      }),
    );
  return { bridge, transport, events, disconnects: () => disconnects, connect, reconnect, get, upload };
}

async function session() {
  const keys = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const port = await startTeamApi();
  const bridge = hostBridge();
  const host = await startHost(bridge, port, keys);
  const client = await startClient(keys.publicKey.trim());
  return { bridge, host, client, keys, port };
}

/** The same client session in both modes: requests, a chat stream, and a file in each direction. */
async function parity() {
  const { bridge, client } = await session();
  const clientFrames = recordFrames(client.bridge);
  const hostFrames = recordFrames(bridge);
  await client.connect();
  const agents = await client.get("/v1/agents");
  await until("the host reads the events of its Team API", () => eventSockets.size > 0);
  for (let revision = 1; revision <= 50; revision += 1) emitEvent(revision, `part ${revision} ${"é".repeat(revision)}`);
  // One event over the message size of a data channel, so it travels in fragments.
  emitEvent(51, "x".repeat(300_000));
  await until("the client gets each event", () => client.events.length >= 51);
  const download = await client.get("/v1/attachments/att-1");
  assert.equal(download.file && sha(download.file.bytes), sha(file), "The download must arrive complete.");
  const uploaded = await client.upload(file);
  const stats = await bridge.processStats();
  return {
    agents: { status: agents.status, body: agents.body },
    uploadStatus: uploaded.status,
    events: client.events.map(({ revision, delta }) => ({ revision, length: delta.length })),
    requests,
    // Channels are independent, and each keeps its order.
    clientFrames,
    // The event acknowledgements of the client depend on timing, so their number is not compared.
    hostFrames: { rpc: hostFrames.rpc },
    bridgeProcess: stats ? stats.processes : null,
  };
}

/** The bridge process dies in the middle of a chat stream, and then of a file transfer. */
async function kill() {
  const { bridge, host, client } = await session();
  await client.connect();
  await client.get("/v1/agents");
  const firstStats = await bridge.processStats();
  assert.ok(firstStats, "The bridge must be a process.");

  let revision = 0;
  const stream = setInterval(() => emitEvent(++revision, "part"), 5);
  await until("the stream arrives", () => client.events.length >= 20);
  process.kill(firstStats.pid, "SIGKILL");
  await until("the host publishes again", () => host.republishes() === 1);
  // The server manager of the app sees the end of the peer, or a request that fails, and connects again.
  await until("the client sees the loss", () => client.disconnects() >= 1, 40_000);
  await client.reconnect();
  const after = client.events.length;
  await until("the stream arrives again", () => client.events.length >= after + 20);
  clearInterval(stream);
  const secondStats = await bridge.processStats();
  assert.ok(secondStats && secondStats.pid !== firstStats.pid, "A new bridge process must serve the host.");

  let received = 0;
  client.bridge.on("data", (_peerId, channel, data) => {
    if (channel === "files" && typeof data !== "string") received += data.byteLength;
  });
  const interrupted = client.get("/v1/attachments/att-1").then(
    () => "completed",
    () => "failed",
  );
  await until("the file is on its way", () => received > 1024 * 1024);
  const receivedAtKill = received;
  process.kill(secondStats.pid, "SIGKILL");
  const outcome = await interrupted;
  await until("the host publishes a second time", () => host.republishes() === 2);
  await client.reconnect();
  const retried = await client.get("/v1/attachments/att-1");
  assert.equal(retried.file && sha(retried.file.bytes), sha(file), "The retried download must be complete.");
  return { receivedAtKill, fileBytes: FILE_BYTES, interrupted: outcome, republishes: host.republishes() };
}

/** A process that cannot start, and one that dies too often: a window of this process takes its place. */
async function fallback() {
  writeFileSync(join(settings.work, "not-a-folder"), "");
  const broken = hostBridge(join(settings.work, "not-a-folder", "bridge"));
  await Effect.runPromise(broken.start());
  const brokenUsesWindow = (await broken.processStats()) === null;
  await Effect.runPromise(broken.stop());

  const { bridge, host, client } = await session();
  await client.connect();
  const pids: number[] = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const stats = await bridge.processStats();
    assert.ok(stats, `Start ${attempt} must be a process.`);
    pids.push(stats.pid);
    process.kill(stats.pid, "SIGKILL");
    await until("the host publishes again", () => host.republishes() === attempt);
    await client.reconnect();
  }
  const finalStats = await bridge.processStats();
  const agents = await client.get("/v1/agents");
  assert.equal(finalStats, null, "After three deaths the host must use a window.");
  return { brokenUsesWindow, processes: pids.length, windowAfterLimit: finalStats === null, status: agents.status };
}

/** A client that stops reading: the frames wait in the bridge, within a limit, and arrive in order. */
async function slow() {
  const bridge = hostBridge();
  const client = new TeamWebRtcBridge({ ...windowOptions, process: null });
  let hostPeer = "";
  let clientConnected = false;
  bridge.on("connected", (peerId) => {
    hostPeer = peerId;
  });
  client.on("connected", () => {
    clientConnected = true;
  });
  const hostReady = once(bridge, "signalReady");
  await Effect.runPromise(
    bridge.connect({ peerId: HOST_ID, signalUrl: settings.signalUrl, token: ticket("host"), peer: "host" }),
  );
  await hostReady;
  await Effect.runPromise(
    client.connect({ peerId: HOST_ID, signalUrl: settings.signalUrl, token: ticket("client"), peer: "client" }),
  );
  await until("the two peers connect", () => hostPeer !== "" && clientConnected);
  const received: number[] = [];
  client.on("data", (_peerId, _channel, data) => {
    if (typeof data === "string") received.push(Number.parseInt(data, 10));
  });
  const renderer = BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId();
  assert.ok(renderer, "The client window has a renderer process.");
  const before = await bridge.processStats();
  process.kill(renderer, "SIGSTOP");
  const count = 200;
  const payload = "x".repeat(1024 * 1024);
  const accepted: number[] = [];
  let refused = 0;
  let during: Awaited<ReturnType<typeof bridge.processStats>> = null;
  try {
    const sends = Array.from({ length: count }, (_, index) =>
      Effect.runPromise(bridge.send(hostPeer, "rpc", `${index} ${payload}`)).then(
        () => accepted.push(index),
        () => {
          refused += 1;
        },
      ),
    );
    await until("the bridge refuses frames over the limit", () => refused > 0);
    during = await bridge.processStats();
    process.kill(renderer, "SIGCONT");
    await Promise.all(sends);
  } finally {
    process.kill(renderer, "SIGCONT");
  }
  await until("each accepted frame arrives", () => received.length >= accepted.length);
  assert.deepEqual(
    received,
    accepted.toSorted((a, b) => a - b),
    "Accepted frames arrive once and in order.",
  );
  return {
    sent: count,
    accepted: accepted.length,
    refused,
    workingSetKbBefore: before?.workingSetKb ?? null,
    workingSetKbDuring: during?.workingSetKb ?? null,
  };
}

/** The host is killed: this only reports the bridge process, and waits for the script to kill it. */
async function orphan() {
  const bridge = hostBridge();
  await Effect.runPromise(bridge.start());
  const stats = await bridge.processStats();
  assert.ok(stats, "The bridge must be a process.");
  writeFileSync(settings.result, JSON.stringify({ host: process.pid, bridge: stats.pid }));
  return new Promise<never>(() => undefined);
}

/** The memory of a process and its children. A shared page counts once, divided over its users. */
function pssMb(root: number): number {
  const parents = new Map<number, number>();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/u.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      parents.set(Number(name), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
    } catch {
      // The process ended.
    }
  }
  const tree = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, parent] of parents)
      if (tree.has(parent) && !tree.has(pid)) {
        tree.add(pid);
        grew = true;
      }
  }
  let kb = 0;
  for (const pid of tree) {
    try {
      kb += Number(/^Pss:\s+(\d+)/mu.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0);
    } catch {
      // The process ended.
    }
  }
  return Math.round(kb / 1024);
}

function percentile(values: number[], share: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return Number(sorted[Math.floor((sorted.length - 1) * share)]?.toFixed(2));
}

async function measure() {
  const { bridge, client } = await session();
  await client.connect();
  await client.get("/v1/agents");
  await until("the event stream is open", () => eventSockets.size > 0);
  const round: number[] = [];
  for (let index = 0; index < 300; index += 1) {
    const start = performance.now();
    await client.get("/v1/agents");
    round.push(performance.now() - start);
  }
  const oneWay: number[] = [];
  for (let revision = 1; revision <= 300; revision += 1) {
    const start = performance.now();
    emitEvent(revision, "part");
    while (client.events.length < revision) await new Promise((done) => setImmediate(done));
    oneWay.push((client.events[revision - 1]?.at ?? 0) - start);
  }
  const memory = async () => {
    const stats = await bridge.processStats();
    return { allProcessesMb: pssMb(process.pid), bridgeMb: stats ? pssMb(stats.pid) : 0 };
  };
  const idle = await memory();
  const rate = async (transfer: () => Promise<unknown>) => {
    const start = performance.now();
    await transfer();
    return Math.round((FILE_BYTES / 1024 / 1024 / ((performance.now() - start) / 1000)) * 10) / 10;
  };
  const downloadMbPerSecond: number[] = [];
  const uploadMbPerSecond: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    downloadMbPerSecond.push(await rate(() => client.get("/v1/attachments/att-1")));
    uploadMbPerSecond.push(await rate(() => client.upload(file)));
  }
  return {
    rpcRoundTripMs: { p50: percentile(round, 0.5), p95: percentile(round, 0.95) },
    eventMs: { p50: percentile(oneWay, 0.5), p95: percentile(oneWay, 0.95) },
    downloadMbPerSecond,
    uploadMbPerSecond,
    memoryIdle: idle,
    memoryAfterTransfers: await memory(),
  };
}

async function main(): Promise<void> {
  serveApplicationProtocol(join(settings.build, "renderer"));
  configureContentSecurityPolicy();
  configureRendererPermissions();
  const scenarios = { session: parity, kill, fallback, slow, orphan, measure };
  writeFileSync(settings.result, JSON.stringify(await scenarios[settings.scenario]()));
}

mkdirSync(settings.work, { recursive: true });
app.setPath("userData", join(settings.work, "profile"));
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([
  { scheme: "openbot-app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.on("window-all-closed", () => undefined);
app
  .whenReady()
  .then(main)
  .then(
    () => app.exit(0),
    (error: unknown) => {
      logger.error("The case failed:", toLogValue(error));
      app.exit(1);
    },
  );
