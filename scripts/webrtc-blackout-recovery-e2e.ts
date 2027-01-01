// Times how a desktop client gets its server back after its network goes away.
//
// Two Chromium pages run the app's own peer window code (`team-webrtc.ts`): one as the client, one as
// the host. The real Signal service joins them. Their data channel goes through a UDP relay in this
// process that adds 90 ms each way and can go dark. The Signal sockets of the client get the same
// delay, the three round trips of a TLS WebSocket and the same darkness. The real
// `RemoteEventStream` plans each new connection, so its backoff counts too.
//
// Two kinds of darkness:
//   - `wifi`: the computer knows. The page gets `offline` and `online`, and its sockets close.
//   - `silent`: nothing is told, as when the router loses its line. Sockets hang and recover late.
//
// What is modelled, not real: the ticket request (two round trips) and the authentication (one echo on
// the `rpc` channel). `TeamWebRtcClientTransport` and `RemoteServerManager` do not run here.
//
// Run: bun scripts/webrtc-blackout-recovery-e2e.ts [--ref=origin/main] [--blackouts=5,10,20,40] [--label=after]
// `--ref` takes `team-webrtc.ts` and `remote-server-event-stream.ts` from that commit and only reports.
// Without it, the script also asserts. `BROWSER_EXECUTABLE` names another Chromium.
// Writes .openbot-build/webrtc-blackout-recovery/<label>.json.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  REMOTE_TICKET_AUDIENCE,
  REMOTE_TICKET_PROTOCOL_VERSION,
  type RemoteTicketClaims,
} from "@pokebots/contracts/signal-protocol/ticket";
import { createPokebotsLogger } from "@pokebots/logging";
import { build, serve } from "bun";
import { Effect, type Layer } from "effect";
import { type Browser, chromium, type Page } from "playwright-core";
import type { RemoteEventStream, RemoteEventStreamOptions } from "../src/main/remote-server-event-stream";
import type { StoredRemoteServerView } from "../src/main/remote-server-store";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";

const NAME = "webrtc-blackout-recovery";
const ROOT = resolve(import.meta.dirname, "..");

// The part of Signal that this script uses. Signal has its own TypeScript project, so the script loads
// it by path: an import would check the files of Signal with the options of this project.
interface SignalSocket {
  id: string;
  ip: string;
  send: (message: string) => void;
  close: (code: number, reason: string) => void;
}
interface SignalNeeds {
  readonly signal: "dependencies";
}
interface TokenProvider {
  verifyTicket: (token: string) => Effect.Effect<RemoteTicketClaims, Error>;
  verifyResumeToken: (token: string) => Effect.Effect<RemoteTicketClaims, Error>;
  validateClaims: () => Effect.Effect<boolean>;
  issueResumeToken: (claims: RemoteTicketClaims) => Effect.Effect<string>;
  iceServers: () => never[];
}
interface Signal {
  readonly dependencies: Layer.Layer<SignalNeeds>;
  connect: (socket: SignalSocket) => void;
  receive: (socket: SignalSocket, text: string) => Effect.Effect<unknown, unknown, SignalNeeds>;
  disconnect: (socket: SignalSocket) => Effect.Effect<unknown, unknown, SignalNeeds>;
  close: () => void;
}
const { SignalService }: { SignalService: new (tokens: TokenProvider, ...limits: number[]) => Signal } = await import(
  resolve(ROOT, "remote/api/src/signal-service.ts")
);
const { RemoteTokenError }: { RemoteTokenError: new (input: { message: string }) => Error } = await import(
  resolve(ROOT, "remote/api/src/tokens.ts")
);
const OUT = resolve(ROOT, ".openbot-build", NAME);
const logger = createPokebotsLogger(NAME);
const option = (name: string) =>
  process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const ref = option("ref") ?? null;
const label = option("label") ?? (ref ? "before" : "after");
assert.match(label, /^\w[\w.-]*$/, "--label takes a file name, not a path.");
const blackouts = (option("blackouts") ?? "5,10,20,40").split(",").map(Number);

const HALF_TRIP_MS = 90;
const ROUND_TRIP_MS = 2 * HALF_TRIP_MS;
/** After a silent loss, TCP sends again about this long after the network returns. */
const TCP_RETRY_MS = 1_000;
const CONNECT_LIMIT_MS = 30_000;
/** Bounds a failure only. */
const RECOVERY_LIMIT_MS = 75_000;
const HOST_ID = "blackout-host";

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function until(what: string, limitMs: number, ready: () => boolean): Promise<void> {
  const deadline = performance.now() + limitMs;
  while (!ready()) {
    if (performance.now() > deadline) throw new Error(`Timed out: ${what}`);
    await sleep(10);
  }
}

/** The address of the default route: a page offers it, and the app drops loopback candidates. */
async function defaultAddress(): Promise<string> {
  const socket = createSocket("udp4");
  await new Promise<void>((done, fail) => {
    socket.once("error", fail);
    // Connects only: a UDP socket sends nothing until `send`.
    socket.connect(53, "192.0.2.1", () => done());
  });
  const { address } = socket.address();
  socket.close();
  return address;
}

type Darkness = "wifi" | "silent";

/** The client's network: one per cell. */
class Link {
  #dark: Darkness | null = null;
  #returned: Array<() => void> = [];
  readonly onDark: Array<() => void> = [];

  get dark(): Darkness | null {
    return this.#dark;
  }

  start(kind: Darkness): void {
    this.#dark = kind;
    for (const listener of this.onDark) listener();
  }

  end(): void {
    this.#dark = null;
    for (const resume of this.#returned.splice(0)) resume();
  }

  /** Waits like TCP: at once with a network, or until the first repeat after it returns. */
  async tcp(): Promise<void> {
    while (this.dark) {
      await new Promise<void>((done) => this.#returned.push(done));
      await sleep(TCP_RETRY_MS);
    }
  }
}

/** Gives each real UDP address of one side a stand-in for the other side, and delays each packet. */
class UdpRelay {
  readonly #standIns = new Map<number, Promise<Socket>>();
  readonly #link: Link;
  readonly #address: string;
  #closed = false;

  constructor(link: Link, address: string) {
    this.#link = link;
    this.#address = address;
  }

  /** The stand-in of the peer that listens on `port`. */
  standIn(port: number): Promise<Socket> {
    const known = this.#standIns.get(port);
    if (known) return known;
    const socket = createSocket("udp4");
    const ready = new Promise<Socket>((done, fail) => {
      socket.once("error", fail);
      socket.bind(0, this.#address, () => done(socket));
    });
    this.#standIns.set(port, ready);
    socket.on("message", (packet, from) => {
      if (this.#link.dark || this.#closed) return;
      setTimeout(() => {
        if (this.#link.dark || this.#closed) return;
        // The receiver must see the stand-in of the sender, or it learns the direct path.
        void this.standIn(from.port).then((source) => {
          if (!this.#closed) source.send(packet, port, this.#address);
        });
      }, HALF_TRIP_MS);
    });
    return ready;
  }

  /** The candidate with the stand-in's port, or null for one that does not go through the relay. */
  async candidate(line: string): Promise<string | null> {
    const parts = line.split(" ");
    if (parts[2]?.toLowerCase() !== "udp" || parts[4] !== this.#address || parts[7] !== "host") return null;
    parts[5] = String((await this.standIn(Number(parts[5]))).address().port);
    return parts.join(" ");
  }

  async sdp(sdp: string): Promise<string> {
    const lines: string[] = [];
    for (const line of sdp.split("\r\n")) {
      const next = line.startsWith("a=candidate:") ? await this.candidate(line.slice(2)) : null;
      if (!line.startsWith("a=candidate:")) lines.push(line);
      else if (next) lines.push(`a=${next}`);
    }
    return lines.join("\r\n");
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const socket of this.#standIns.values()) (await socket).close();
  }
}

/** Sends the ICE candidates of a Signal frame through the relay. Null drops the frame. */
async function relayed(relay: UdpRelay, text: string): Promise<string | null> {
  const message: { type: string; sdp?: string; candidate?: string } = JSON.parse(text);
  if ((message.type === "offer" || message.type === "answer") && message.sdp)
    return JSON.stringify({ ...message, sdp: await relay.sdp(message.sdp) });
  if (message.type === "ice-candidate" && message.candidate) {
    const candidate = await relay.candidate(message.candidate);
    return candidate ? JSON.stringify({ ...message, candidate }) : null;
  }
  return text;
}

/** Tickets are plain JSON here. The checks of a ticket are in `signal-security-e2e.ts`. */
function ticket(hostId: string, peer: "host" | "client", sessionId: string): string {
  const now = Math.floor(Date.now() / 1_000);
  const claims: RemoteTicketClaims = {
    aud: REMOTE_TICKET_AUDIENCE,
    jti: randomUUID(),
    sessionId,
    hostId,
    userId: `user-${hostId}`,
    membershipId: `member-${hostId}`,
    role: peer === "host" ? "host" : "owner",
    authEpoch: 1,
    protocolMinimum: REMOTE_TICKET_PROTOCOL_VERSION,
    protocolMaximum: REMOTE_TICKET_PROTOCOL_VERSION,
    sessionExpiresAt: now + 86_400,
    iat: now,
    exp: now + 120,
  };
  return JSON.stringify({ kind: "ticket", claims });
}

function readToken(token: string, kind: "ticket" | "resume") {
  return Effect.suspend(() => {
    const value: { kind: string; claims: RemoteTicketClaims } = JSON.parse(token);
    // Signal tries one kind and then the other, and only the error of the token class counts as "no".
    return value.kind === kind
      ? Effect.succeed(value.claims)
      : Effect.fail(new RemoteTokenError({ message: "Other kind" }));
  });
}

const tokens: TokenProvider = {
  verifyTicket: (token) => readToken(token, "ticket"),
  verifyResumeToken: (token) => readToken(token, "resume"),
  validateClaims: () => Effect.succeed(true),
  issueResumeToken: (claims) => Effect.succeed(JSON.stringify({ kind: "resume", claims })),
  iceServers: () => [],
};

interface SocketData {
  cell: Cell;
  client: boolean;
  socket: SignalSocket;
  inbound: Promise<void>;
  outbound: Promise<void>;
  closed: boolean;
}

const cells = new Map<string, Cell>();
const signal = new SignalService(tokens, 1_000, 10_000, 100_000);

/** The app code of `ref`, or of this worktree. Only the entry file comes from `ref`. */
async function bundle(source: string, target: "browser" | "bun"): Promise<string> {
  const path = resolve(ROOT, source);
  const result = await build({
    entrypoints: [path],
    target,
    format: "esm",
    external: target === "bun" ? ["effect"] : [],
    plugins: [
      {
        name: "source-at-ref",
        setup(builder) {
          if (!ref) return;
          builder.onLoad({ filter: /(?:team-webrtc|remote-server-event-stream)\.ts$/ }, (file) => ({
            loader: "ts",
            contents: execFileSync(
              "git",
              ["show", `${ref}:${file.path === path ? source : file.path.slice(ROOT.length + 1)}`],
              { cwd: ROOT, encoding: "utf8" },
            ),
          }));
        },
      },
    ],
  });
  const output = result.outputs[0];
  assert.ok(result.success && output, `Cannot build ${source}`);
  return output.text();
}

const peerScript = await bundle("src/renderer/src/features/team/team-webrtc.ts", "browser");
mkdirSync(OUT, { recursive: true });
const streamPath = resolve(OUT, `event-stream-${label}.mjs`);
writeFileSync(streamPath, await bundle("src/main/remote-server-event-stream.ts", "bun"));
const { RemoteEventStream: EventStream }: typeof import("../src/main/remote-server-event-stream") = await import(
  `${pathToFileURL(streamPath)}?${Date.now()}`
);

const server = serve<SocketData, never>({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request, bun) {
    const url = new URL(request.url);
    if (url.pathname === "/") return new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
    if (url.pathname === "/peer.js")
      return new Response(peerScript, { headers: { "content-type": "text/javascript" } });
    const cell = cells.get(url.searchParams.get("cell") ?? "");
    if (!cell) return new Response(null, { status: 404 });
    const client = url.searchParams.get("side") === "client";
    if (client) {
      if (cell.wentAway()) return new Response(null, { status: 503 });
      await cell.link.tcp();
      await sleep(3 * ROUND_TRIP_MS);
      if (cell.wentAway()) return new Response(null, { status: 503 });
      await cell.link.tcp();
    }
    const socket: SignalSocket = { id: randomUUID(), ip: "127.0.0.1", send: () => undefined, close: () => undefined };
    const data: SocketData = {
      cell,
      client,
      socket,
      inbound: Promise.resolve(),
      outbound: Promise.resolve(),
      closed: false,
    };
    return bun.upgrade(request, { data }) ? undefined : new Response(null, { status: 400 });
  },
  websocket: {
    open(ws) {
      const { cell, client, socket } = ws.data;
      // One frame after the other, each half a round trip later, and none while the network is away.
      const down = (work: () => void) => {
        const at = performance.now() + (client ? HALF_TRIP_MS : 0);
        ws.data.outbound = ws.data.outbound.then(async () => {
          await sleep(Math.max(0, at - performance.now()));
          if (client) await cell.link.tcp();
          if (!ws.data.closed) work();
        });
      };
      socket.send = (message) => down(() => ws.send(message));
      socket.close = (code, reason) => down(() => ws.close(code, reason));
      // The computer closes its sockets itself. Signal does not hear about it.
      if (client)
        cell.link.onDark.push(() => {
          if (cell.link.dark === "wifi") ws.terminate();
        });
      signal.connect(socket);
    },
    message(ws, message) {
      const { cell, client, socket } = ws.data;
      const at = performance.now() + (client ? HALF_TRIP_MS : 0);
      ws.data.inbound = ws.data.inbound.then(async () => {
        await sleep(Math.max(0, at - performance.now()));
        if (client) await cell.link.tcp();
        const text = await relayed(cell.relay, String(message));
        if (text !== null)
          await Effect.runPromise(signal.receive(socket, text).pipe(Effect.provide(signal.dependencies)));
      });
    },
    close(ws) {
      ws.data.closed = true;
      const { cell, client, socket } = ws.data;
      // A close with no network never arrives. Signal drops the silent socket much later.
      if (client && cell.link.dark) return;
      void Effect.runPromise(signal.disconnect(socket).pipe(Effect.provide(signal.dependencies), Effect.ignore));
    },
  },
});
const origin = `http://127.0.0.1:${server.port}`;

type BridgeEvent = { type: string; peerId?: string; message?: string; code?: string; data?: string };
/** The commands of main that this script needs. */
type PageCommand =
  | {
      type: "connect";
      peerId: string;
      peer: "host" | "client";
      signalUrl: string;
      token: string;
      iceTransportPolicy: "all";
    }
  | { type: "prepare-signal"; peerId: string; signalUrl: string }
  | { type: "disconnect"; peerId: string }
  | { type: "send"; peerId: string | undefined; channel: "rpc"; data: string | undefined };

declare global {
  interface Window {
    blackoutEvent(event: BridgeEvent): Promise<void>;
    blackoutCommand(command: PageCommand): void;
  }
}

/** One page with the app's peer code, and the message port that main has in the app. */
async function peerPage(browser: Browser, echo: boolean, onEvent: (event: BridgeEvent) => void): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.exposeFunction("blackoutEvent", onEvent);
  await page.goto(origin);
  await page.addScriptTag({ url: `${origin}/peer.js`, type: "module" });
  await page.evaluate((echoes) => {
    const channel = new MessageChannel();
    let next = 0;
    window.blackoutCommand = (command) => channel.port1.postMessage({ ...command, commandId: String(++next) });
    channel.port1.onmessage = ({ data }: MessageEvent<BridgeEvent>) => {
      if (data.type === "command-complete" || data.type === "ice-servers") return;
      if (echoes && data.type === "data")
        window.blackoutCommand({ type: "send", peerId: data.peerId, channel: "rpc", data: data.data });
      void window.blackoutEvent(data);
    };
    window.postMessage("openbot-team-webrtc-port", "*", [channel.port2]);
  }, echo);
  return page;
}

function storedServer(id: string): StoredRemoteServerView {
  return {
    id,
    name: id,
    apiUrl: "",
    username: "",
    fingerprint: "",
    publicKey: "",
    encryptedToken: "",
    remoteDesktopAvailable: false,
    logoVersion: null,
    role: "owner",
    transport: "webrtc-v2",
  };
}

function eventStream(ids: readonly string[], connect: (id: string) => Promise<void>): RemoteEventStream {
  const servers = ids.map(storedServer);
  const find = (id: string) => servers.find((item) => item.id === id) ?? null;
  const none = () => undefined;
  const options: RemoteEventStreamOptions = {
    appVersion: null,
    servers: {
      activeServerId: ids[0] ?? "",
      servers,
      find,
      require: (id) => find(id) ?? assert.fail(id),
      has: (id) => find(id) !== null,
      token: () => "",
    },
    client: { ensureCompatibility: () => Effect.never, requestProtocol: () => ({}) },
    connections: {
      markConnected: none,
      setState: none,
      setCompatibility: none,
      compatibilityFor: () => null,
      reportError: none,
      reportUnreachable: none,
    },
    agents: { refreshAgentState: () => Effect.void, forward: () => Effect.void },
    transport: {
      connect: (id) =>
        Effect.tryPromise({ try: () => connect(id), catch: (cause) => new RemoteWorkflowError({ cause }) }),
      requestRuntimeSnapshot: () => Effect.void,
    },
    onServerIdentity: none,
    onPresence: none,
    onDirectMessage: none,
    onDirectTyping: none,
    onHostRestart: none,
    onHostAppearance: none,
    onMachineAlert: none,
    onLiveVoice: none,
    onRemoteComputerCall: none,
    onSessionRunnerCall: none,
    onOffline: none,
    onConnected: none,
    onChanged: none,
  };
  return new EventStream(options);
}

interface CellReport {
  darkness: Darkness;
  blackoutSeconds: number;
  hostRestarted: boolean;
  /** From the start of the first attempt to the first echo after the authentication. */
  coldConnectMs: number;
  /** From the return of the network to the first echo. */
  recoveryMs: number;
  /** From the return of the network to the working ICE path. The rest is the wait of SCTP to send again. */
  pathMs: number | null;
  /** How the client came back. */
  recovery: "same-connection" | "new-connection";
  tickets: number;
  /** Tickets asked after the network went away. */
  ticketsForRecovery: number;
  /** From the start of the darkness until the app would show the server offline. Null: it did not. */
  shownOfflineAfterMs: number | null;
  /** Each request that the host got more than once. It must be 0. */
  repeatedRequests: number;
}

class Cell {
  readonly id = randomUUID();
  readonly link = new Link();
  readonly relay: UdpRelay;
  readonly #hostId = `${HOST_ID}-${this.id}`;
  readonly #sessionId = randomUUID();
  readonly #stream: RemoteEventStream;
  #client: Page | null = null;
  #host: Page | null = null;
  #connected = false;
  #pathLost = false;
  #tickets = 0;
  #connections = 0;
  #offlineAt: number | null = null;
  #pathAt = 0;
  /** The last events of the client page, for the message of a failure. */
  readonly #events: string[] = [];
  #attemptFailed: ((cause: Error) => void) | null = null;
  #opened: (() => void) | null = null;
  #echo: (() => void) | null = null;
  #lastEchoAt = 0;
  #nextRequest = 0;
  readonly #requests = new Map<string, number>();

  constructor(address: string) {
    this.relay = new UdpRelay(this.link, address);
    this.#stream = eventStream([this.#hostId], () => this.#connect());
  }

  wentAway(): boolean {
    return this.link.dark === "wifi";
  }

  #command(page: Page | null, command: PageCommand): Promise<void> {
    assert.ok(page);
    return page.evaluate((value) => window.blackoutCommand(value), command);
  }

  #signalUrl(side: "host" | "client"): string {
    return `${origin.replace("http", "ws")}/signal?cell=${this.id}&side=${side}`;
  }

  #connectHost(): Promise<void> {
    return this.#command(this.#host, {
      type: "connect",
      peerId: this.#hostId,
      peer: "host",
      signalUrl: this.#signalUrl("host"),
      token: ticket(this.#hostId, "host", `host-${this.id}`),
      iceTransportPolicy: "all",
    });
  }

  #send(): void {
    const id = `request-${++this.#nextRequest}`;
    void this.#command(this.#client, { type: "send", peerId: this.#hostId, channel: "rpc", data: id }).catch(
      () => undefined,
    );
  }

  readonly #onClientEvent = (event: BridgeEvent): void => {
    if (event.type !== "data") this.#events.push([event.type, event.code].filter(Boolean).join(":"));
    if (event.type === "data") {
      this.#lastEchoAt = performance.now();
      this.#echo?.();
    } else if (event.type === "ice-path") this.#pathAt = performance.now();
    else if (event.type === "peer-connected") this.#opened?.();
    else if (event.type === "network-online") this.#stream.networkReturned?.();
    else if (event.type === "peer-error") this.#attemptFailed?.(new Error(event.code));
    else if (event.type === "peer-path-lost") {
      this.#pathLost = true;
      this.#offlineAt ??= performance.now();
    } else if (event.type === "peer-path-restored") this.#pathLost = false;
    else if (event.type === "peer-disconnected") {
      this.#attemptFailed?.(new Error("peer-disconnected"));
      if (!this.#connected) return;
      this.#connected = false;
      this.#pathLost = false;
      this.#offlineAt ??= performance.now();
      this.#stream.transportDisconnected(this.#hostId);
      this.#stream.scheduleReconnect(this.#hostId);
    }
  };

  /** The steps of `TeamWebRtcClientTransport`: ticket, Signal, channels, authentication. */
  async #connect(): Promise<void> {
    if (this.#connected) return;
    this.#tickets += 1;
    if (this.link.dark === "wifi") throw new Error("No network");
    await this.#command(this.#client, {
      type: "prepare-signal",
      peerId: this.#hostId,
      signalUrl: this.#signalUrl("client"),
    });
    await this.link.tcp();
    await sleep(2 * ROUND_TRIP_MS);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((done, fail) => {
        this.#attemptFailed = fail;
        timer = setTimeout(() => fail(new Error("Connect limit")), CONNECT_LIMIT_MS);
        this.#opened = () => {
          // The authentication is one exchange before the first request.
          this.#echo = done;
          this.#send();
        };
        void this.#command(this.#client, {
          type: "connect",
          peerId: this.#hostId,
          peer: "client",
          signalUrl: this.#signalUrl("client"),
          token: ticket(this.#hostId, "client", this.#sessionId),
          iceTransportPolicy: "all",
        });
      });
    } catch (error) {
      await this.#command(this.#client, { type: "disconnect", peerId: this.#hostId });
      throw error;
    } finally {
      clearTimeout(timer);
      this.#attemptFailed = null;
      this.#opened = null;
      this.#echo = null;
    }
    this.#connected = true;
    this.#connections += 1;
    this.#stream.transportConnected(this.#hostId);
  }

  async run(browser: Browser, darkness: Darkness, seconds: number, restartHost: boolean): Promise<CellReport> {
    cells.set(this.id, this);
    let requests: ReturnType<typeof setInterval> | undefined;
    try {
      this.#host = await peerPage(browser, true, (event) => {
        if (event.type !== "data" || event.data === undefined) return;
        this.#requests.set(event.data, (this.#requests.get(event.data) ?? 0) + 1);
      });
      this.#client = await peerPage(browser, false, this.#onClientEvent);
      await this.#connectHost();
      await sleep(300);
      const startedAt = performance.now();
      await Effect.runPromise(this.#stream.start());
      await until("cold connect", CONNECT_LIMIT_MS, () => this.#connected);
      const firstRequestAt = performance.now();
      this.#send();
      await until("first echo", 10_000, () => this.#lastEchoAt > firstRequestAt);
      const coldConnectMs = Math.round(this.#lastEchoAt - startedAt);
      requests = setInterval(() => {
        // Main refuses a new request while the path is lost.
        if (this.#connected && !this.#pathLost) this.#send();
      }, 100);
      await sleep(2_000);

      const ticketsBefore = this.#tickets;
      const darkAt = performance.now();
      this.link.start(darkness);
      if (darkness === "wifi") await this.#client.context().setOffline(true);
      if (restartHost) {
        await sleep(1_000);
        await this.#command(this.#host, { type: "disconnect", peerId: this.#hostId });
        await this.#connectHost();
      }
      await sleep(Math.max(0, darkAt + seconds * 1_000 - performance.now()));
      const backAt = performance.now();
      this.link.end();
      if (darkness === "wifi") await this.#client.context().setOffline(false);
      await until(`${darkness} ${seconds} s recovery`, RECOVERY_LIMIT_MS, () => this.#lastEchoAt > backAt);
      const recoveryMs = Math.round(this.#lastEchoAt - backAt);
      // A late second connection or a repeated request would show here.
      await sleep(3_000);
      return {
        darkness,
        blackoutSeconds: seconds,
        hostRestarted: restartHost,
        coldConnectMs,
        recoveryMs,
        pathMs: this.#pathAt > backAt ? Math.round(this.#pathAt - backAt) : null,
        recovery: this.#connections === 1 ? "same-connection" : "new-connection",
        tickets: this.#tickets,
        ticketsForRecovery: this.#tickets - ticketsBefore,
        shownOfflineAfterMs: this.#offlineAt === null ? null : Math.round(this.#offlineAt - darkAt),
        repeatedRequests: [...this.#requests.values()].filter((count) => count > 1).length,
      };
    } catch (error) {
      throw new Error(`${String(error)} after ${this.#events.slice(-12).join(", ")}`);
    } finally {
      clearInterval(requests);
      await Effect.runPromise(this.#stream.stop());
      await this.#client?.context().close();
      await this.#host?.context().close();
      await this.relay.close();
      cells.delete(this.id);
    }
  }
}

/** A network that comes back five times in two seconds, with two waiting servers and one offline. */
async function flappingNetwork(): Promise<Record<string, number>> {
  const attempts = new Map<string, number>();
  let hold = false;
  const stream = eventStream(["first", "second", "offline"], async (id) => {
    attempts.set(id, (attempts.get(id) ?? 0) + 1);
    if (hold) await sleep(60_000);
    throw new Error("No network");
  });
  await Effect.runPromise(stream.start());
  // After the fourth failure the backoff is about 8 s, so no planned attempt falls in the test.
  await until("four attempts", 20_000, () => [...attempts.values()].filter((count) => count >= 4).length === 3);
  await sleep(50);
  stream.markHostOffline("offline");
  hold = true;
  const before = new Map(attempts);
  for (let flap = 0; flap < 5; flap += 1) {
    stream.networkReturned?.();
    await sleep(400);
  }
  const started = Object.fromEntries([...attempts].map(([id, count]) => [id, count - (before.get(id) ?? 0)]));
  // The held attempts never end, so the stop does not wait for them.
  void Effect.runPromise(stream.stop());
  return started;
}

const executablePath = process.env.BROWSER_EXECUTABLE;
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
});
let failed = false;
try {
  const address = await defaultAddress();
  const startedAt = performance.now();
  const plans = [
    ...blackouts.flatMap((seconds) => [
      { darkness: "wifi" as const, seconds, restartHost: false },
      { darkness: "silent" as const, seconds, restartHost: false },
    ]),
    // The kept connection cannot come back: its host is a new one. The client must make a new connection.
    { darkness: "wifi" as const, seconds: 20, restartHost: true },
  ];
  const [flap, ...results] = await Promise.all([
    flappingNetwork(),
    ...plans.map(({ darkness, seconds, restartHost }) =>
      new Cell(address).run(browser, darkness, seconds, restartHost).catch((error: unknown) => {
        failed = true;
        return { darkness, blackoutSeconds: seconds, hostRestarted: restartHost, error: String(error) };
      }),
    ),
  ]);
  const report = {
    label,
    ref: ref ?? "worktree",
    roundTripMs: ROUND_TRIP_MS,
    durationMs: Math.round(performance.now() - startedAt),
    attemptsInTwoSecondsOfFlapping: flap,
    results,
  };
  const path = resolve(OUT, `${label}.json`);
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  logger.info(`Wrote ${path}`, report);
  if (!ref) {
    assert.equal(failed, false, "A cell did not recover.");
    assert.deepEqual(flap, { first: 1, second: 1, offline: 0 });
    for (const result of results) {
      if ("error" in result) continue;
      const name = `${result.darkness} ${result.blackoutSeconds} s`;
      assert.equal(result.repeatedRequests, 0, `${name}: the host got a request twice`);
      // The client waits two minutes for the network, then a new connection starts when it returns.
      if (result.hostRestarted || result.blackoutSeconds > 110) assert.equal(result.recovery, "new-connection", name);
      else {
        assert.equal(result.recovery, "same-connection", name);
        assert.equal(result.ticketsForRecovery, 0, `${name}: the recovery used a ticket`);
        assert.ok(result.recoveryMs < 8_000, `${name}: ${result.recoveryMs} ms`);
      }
    }
  }
} finally {
  await browser.close();
  signal.close();
  await server.stop(true);
}
process.exit(0);
