// The host's side of `device-view-v1`: a session a member asks for, a socket that carries the JPEG
// frames of one device, and the touch, button and text input that comes back on it.
//
// The shape follows `browser-view-gateway.ts`, including how the socket is authorized: a tunneled
// socket arrives with the WebRTC session header and no token, because the host itself opened it on
// the member's behalf; a direct socket carries the member's token.

import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Duplex } from "node:stream";
import {
  DEVICE_VIEW_FRAMES_IN_FLIGHT,
  type DeviceList,
  type DeviceViewConfig,
  type DeviceViewSession,
  decodeDeviceViewInput,
  deviceViewClientOptions,
  deviceViewStreamPath,
  deviceViewStreamSessionId,
  encodeDeviceViewHostMessage,
} from "@pokebots/contracts/team-protocol/device-view-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import type * as Ws from "ws";
import type { DeviceError, DeviceSource, DeviceWatch } from "./device-service";
import { rawDataSize, rawDataText } from "./ws-raw-data";

const requireModule = createRequire(import.meta.url);
const webSockets: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));

const MAX_SESSIONS = 4;
/** A session nobody connected to is released after this, so a client that went away holds no slot. */
const UNOPENED_SESSION_MS = 60_000;
/** Frames waiting in the socket past this are skipped: a live view shows the screen as it is now. */
const MAX_BUFFERED_FRAME_BYTES = 2 * 1024 * 1024;
/** The longest input message: a text input at its longest, with every character escaped. */
const MAX_INPUT_MESSAGE_BYTES = 16 * 1024;

export interface DeviceViewGatewayOptions {
  devices: DeviceSource;
  /** Answers the member a direct socket's token belongs to, for a client that is not tunneled. */
  authenticate: (token: string) => { id: string } | null;
  /** Makes a frame no wider than the client asked. Without it, frames go at full size. */
  scaleFrame?: (jpeg: Uint8Array, maxWidth: number) => Uint8Array;
  /** A member touched or typed. A hosted server counts it as use. */
  onInput?: () => void;
  maxSessions?: number;
}

interface ViewSession {
  id: string;
  deviceId: string;
  memberId: string;
  teamSessionId: string;
  socket: Ws.WebSocket | null;
  watch: DeviceWatch | null;
  maxWidth: number;
  fps: number;
  acks: boolean;
  /** Frames sent and not yet acknowledged, for a client that acknowledges frames. */
  inFlight: number;
  /** The newest frame not sent yet. Only the newest is worth sending. */
  pending: Uint8Array | null;
  lastSentAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  expiry: ReturnType<typeof setTimeout> | null;
}

export class DeviceViewGateway {
  readonly #options: DeviceViewGatewayOptions;
  readonly #webSockets = new webSockets.WebSocketServer({ noServer: true });
  readonly #sessions = new Map<string, ViewSession>();
  #stopping = false;

  constructor(options: DeviceViewGatewayOptions) {
    this.#options = options;
  }

  get available(): boolean {
    return this.#options.devices.available;
  }

  list(): Effect.Effect<DeviceList, DeviceError> {
    return this.#options.devices.list().pipe(Effect.map((devices) => ({ devices })));
  }

  createSession(input: { memberId: string; teamSessionId: string; deviceId: string }): DeviceViewSession {
    if (this.#sessions.size >= (this.#options.maxSessions ?? MAX_SESSIONS))
      throw new Error(sourceText("error.backend.deviceViewLimit"));
    const id = randomUUID().replaceAll("-", "");
    const session: ViewSession = {
      id,
      deviceId: input.deviceId,
      memberId: input.memberId,
      teamSessionId: input.teamSessionId,
      socket: null,
      watch: null,
      maxWidth: 0,
      fps: 1,
      acks: false,
      inFlight: 0,
      pending: null,
      lastSentAt: 0,
      timer: null,
      expiry: null,
    };
    session.expiry = setTimeout(() => {
      if (!session.socket) this.#close(session, null);
    }, UNOPENED_SESSION_MS);
    session.expiry.unref?.();
    this.#sessions.set(id, session);
    return { id, deviceId: input.deviceId, streamPath: deviceViewStreamPath(id) };
  }

  /** False when the session is not this member's, or does not exist. */
  closeMemberSession(id: string, memberId: string): boolean {
    const session = this.#sessions.get(id);
    if (!session || session.memberId !== memberId) return false;
    this.#close(session, sourceText("error.backend.deviceViewEnded"));
    return true;
  }

  revokeTeamSession(teamSessionId: string): void {
    for (const session of [...this.#sessions.values()])
      if (session.teamSessionId === teamSessionId) this.#close(session, "Team access ended.");
  }

  /** Closes every view. The gateway can serve again after a Team API restart. */
  readonly stop = Effect.fn("DeviceViewGateway.stop")(function* (this: DeviceViewGateway) {
    this.#stopping = true;
    for (const session of [...this.#sessions.values()]) this.#close(session, "The host stopped.");
    this.#stopping = false;
    yield* Effect.void;
  }).bind(this);

  handlesUpgrade(url: URL): boolean {
    return deviceViewStreamSessionId(url.pathname) !== null;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, url: URL): void {
    const sessionId = deviceViewStreamSessionId(url.pathname);
    const session = sessionId ? this.#sessions.get(sessionId) : undefined;
    if (this.#stopping || !session || !this.#authorized(request, session)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const options = deviceViewClientOptions(url);
    session.maxWidth = options.maxWidth;
    session.fps = options.fps;
    session.acks = options.acks;
    this.#webSockets.handleUpgrade(request, socket, head, (client) => this.#connect(session, client));
  }

  #authorized(request: IncomingMessage, session: ViewSession): boolean {
    if (request.headers["x-openbot-webrtc-session"] === session.teamSessionId) return true;
    const protocols = (request.headers["sec-websocket-protocol"] ?? "").split(",").map((value) => value.trim());
    const encodedToken = protocols.find((value) => value.startsWith("openbot-token."));
    const token = encodedToken?.slice("openbot-token.".length) ?? "";
    if (!token || token.length > 512) return false;
    return this.#options.authenticate(token)?.id === session.memberId;
  }

  #connect(session: ViewSession, client: Ws.WebSocket): void {
    if (session.socket) {
      session.socket.close(1000, "The device view moved to a new connection.");
      void Effect.runPromise(session.watch?.stop() ?? Effect.void);
      session.watch = null;
    }
    session.socket = client;
    session.inFlight = 0;
    session.pending = null;
    if (session.expiry) clearTimeout(session.expiry);
    session.expiry = null;
    client.on("message", (data, binary) => {
      if (binary || session.socket !== client) return;
      this.#handleInput(session, client, data);
    });
    client.once("close", () => {
      if (session.socket === client) this.#close(session, null);
    });
    client.once("error", () => {
      if (session.socket === client) this.#close(session, null);
    });
    void Effect.runPromise(
      this.#options.devices
        .watch(session.deviceId, {
          frame: (jpeg) => {
            if (session.socket !== client) return;
            session.pending = jpeg;
            this.#pump(session, client);
          },
          config: (config) => this.#sendConfig(session, client, config),
          ended: (reason) => {
            if (session.socket === client) this.#close(session, reason);
          },
        })
        .pipe(
          Effect.match({
            onSuccess: (watch) => {
              if (session.socket === client) session.watch = watch;
              else void Effect.runPromise(watch.stop());
            },
            onFailure: (error) => {
              if (session.socket === client) this.#close(session, error.message);
            },
          }),
        ),
    );
  }

  #handleInput(session: ViewSession, client: Ws.WebSocket, data: Ws.RawData): void {
    if (rawDataSize(data) > MAX_INPUT_MESSAGE_BYTES) {
      client.close(1008, "Invalid device view input.");
      return;
    }
    let input: ReturnType<typeof decodeDeviceViewInput>;
    try {
      input = decodeDeviceViewInput(rawDataText(data));
    } catch {
      client.close(1008, "Invalid device view input.");
      return;
    }
    if (input.type === "ack") {
      if (session.acks && session.inFlight > 0) session.inFlight -= 1;
      this.#pump(session, client);
      return;
    }
    this.#options.onInput?.();
    session.watch?.input(input);
  }

  /** Sends the newest frame when the frame rate, the socket and the acknowledgements allow it. */
  #pump(session: ViewSession, client: Ws.WebSocket): void {
    if (!session.pending || session.timer || session.socket !== client) return;
    if (client.readyState !== webSockets.WebSocket.OPEN) return;
    if (session.acks && session.inFlight >= DEVICE_VIEW_FRAMES_IN_FLIGHT) return;
    const wait = session.lastSentAt + 1000 / session.fps - Date.now();
    if (wait > 0) {
      session.timer = setTimeout(() => {
        session.timer = null;
        this.#pump(session, client);
      }, wait);
      session.timer.unref?.();
      return;
    }
    if (client.bufferedAmount > MAX_BUFFERED_FRAME_BYTES) {
      session.timer = setTimeout(() => {
        session.timer = null;
        this.#pump(session, client);
      }, 100);
      session.timer.unref?.();
      return;
    }
    const jpeg = session.pending;
    session.pending = null;
    let frame = jpeg;
    try {
      frame = this.#options.scaleFrame?.(jpeg, session.maxWidth) ?? jpeg;
    } catch {
      // A frame that does not scale goes at its own size.
    }
    session.lastSentAt = Date.now();
    if (session.acks) session.inFlight += 1;
    client.send(frame, { binary: true });
  }

  #sendConfig(session: ViewSession, client: Ws.WebSocket, config: DeviceViewConfig): void {
    if (session.socket !== client || client.readyState !== webSockets.WebSocket.OPEN) return;
    client.send(encodeDeviceViewHostMessage({ type: "config", ...config }));
  }

  /** `reason` null when the client closed the socket itself. */
  #close(session: ViewSession, reason: string | null): void {
    if (this.#sessions.get(session.id) === session) this.#sessions.delete(session.id);
    if (session.timer) clearTimeout(session.timer);
    if (session.expiry) clearTimeout(session.expiry);
    session.timer = null;
    session.expiry = null;
    const client = session.socket;
    session.socket = null;
    if (client && reason !== null && client.readyState === webSockets.WebSocket.OPEN)
      client.close(1000, reason.slice(0, 120));
    else if (client && client.readyState === webSockets.WebSocket.OPEN) client.close(1000);
    const watch = session.watch;
    session.watch = null;
    if (watch) void Effect.runPromise(watch.stop());
  }
}
