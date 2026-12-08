// The Device pane's view in the desktop app: one device at a time, of this computer or of a joined
// server. The window that started a view is its owner: it alone gets the frames, and only it stops
// the view. This computer's devices come straight from the device service; a joined server's come on
// its `device-view-v1` socket, through the viewer proxy when the host is behind the WebRTC tunnel.

import type { DeviceViewEvent } from "@pokebots/contracts/ipc";
import {
  DEVICE_VIEW_ACK_QUERY,
  DEVICE_VIEW_CAPABILITY,
  DEVICE_VIEW_FPS_QUERY,
  DEVICE_VIEW_MAX_FRAME_BYTES,
  DEVICE_VIEW_MAX_WIDTH_QUERY,
  type DeviceViewInput,
  decodeDeviceViewHostMessage,
  encodeDeviceViewInput,
} from "@pokebots/contracts/team-protocol/device-view-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import type { DeviceSource, DeviceWatch } from "./device-service";
import type { RemoteServerManager } from "./remote-server-manager";
import { RemoteWorkflowError } from "./remote-service-effects";

/** The frame width a desktop asks a joined server for: sharp in the side panel on a Retina screen. */
const REMOTE_MAX_WIDTH = 720;
const REMOTE_FPS = 20;

export interface DeviceViewClientOptions {
  /** This computer's devices, or null when it cannot show any. */
  devices: DeviceSource | null;
  servers: Pick<RemoteServerManager, "supportsCapability" | "openDeviceViewStream" | "closeDeviceViewSession">;
  /** `owner` is the id that `start` got, so the event goes to the window that started the view. */
  onEvent: (event: DeviceViewEvent, owner: number) => void;
}

type ActiveView =
  | { kind: "local"; deviceId: string; owner: number; watch: DeviceWatch | null; ended: boolean }
  | { kind: "remote"; deviceId: string; owner: number; serverId: string; sessionId: string; socket: WebSocket };

export class DeviceViewClient {
  readonly #options: DeviceViewClientOptions;
  #view: ActiveView | null = null;
  #generation = 0;

  constructor(options: DeviceViewClientOptions) {
    this.#options = options;
  }

  readonly startLocal = Effect.fn("DeviceViewClient.startLocal")(function* (
    this: DeviceViewClient,
    deviceId: string,
    owner: number,
  ) {
    const devices = this.#options.devices;
    if (!devices?.available)
      return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.backend.deviceUnavailable")) });
    yield* this.#close();
    const generation = ++this.#generation;
    const view: ActiveView = { kind: "local", deviceId, owner, watch: null, ended: false };
    this.#view = view;
    const watch = yield* devices
      .watch(deviceId, {
        frame: (image) => {
          if (this.#view === view) this.#options.onEvent({ type: "frame", deviceId, image }, owner);
        },
        config: (config) => {
          if (this.#view === view) this.#options.onEvent({ type: "config", deviceId, ...config }, owner);
        },
        ended: (reason) => {
          if (this.#view !== view) return;
          this.#view = null;
          view.ended = true;
          this.#options.onEvent({ type: "stopped", deviceId, reason }, owner);
        },
      })
      .pipe(
        Effect.mapError((error) => {
          if (this.#view === view) this.#view = null;
          return new RemoteWorkflowError({ cause: new Error(error.message) });
        }),
      );
    if (this.#view !== view || generation !== this.#generation) {
      yield* watch.stop();
      return;
    }
    view.watch = watch;
  }).bind(this);

  readonly startRemote = Effect.fn("DeviceViewClient.startRemote")(function* (
    this: DeviceViewClient,
    serverId: string,
    deviceId: string,
    owner: number,
  ) {
    if (!this.#options.servers.supportsCapability(serverId, DEVICE_VIEW_CAPABILITY))
      return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.backend.deviceUnsupported")) });
    yield* this.#close();
    const generation = ++this.#generation;
    const stream = yield* this.#options.servers.openDeviceViewStream(serverId, deviceId);
    if (generation !== this.#generation) {
      yield* this.#options.servers.closeDeviceViewSession(serverId, stream.sessionId).pipe(Effect.ignore);
      return;
    }
    const url = new URL(stream.url);
    url.searchParams.set(DEVICE_VIEW_MAX_WIDTH_QUERY, String(REMOTE_MAX_WIDTH));
    url.searchParams.set(DEVICE_VIEW_FPS_QUERY, String(REMOTE_FPS));
    url.searchParams.set(DEVICE_VIEW_ACK_QUERY, "1");
    const socket = new WebSocket(url, stream.protocols);
    socket.binaryType = "arraybuffer";
    const view: ActiveView = { kind: "remote", deviceId, owner, serverId, sessionId: stream.sessionId, socket };
    this.#view = view;
    socket.addEventListener("message", (message) => {
      if (this.#view !== view) return;
      if (typeof message.data === "string") {
        try {
          const hostMessage = decodeDeviceViewHostMessage(message.data);
          if (hostMessage?.type === "config") {
            const { type: _type, ...config } = hostMessage;
            this.#options.onEvent({ type: "config", deviceId, ...config }, owner);
          }
        } catch {
          socket.close(1000, "Invalid device view message");
        }
        return;
      }
      if (!(message.data instanceof ArrayBuffer)) {
        socket.close(1000, "Invalid device view frame");
        return;
      }
      const image = new Uint8Array(message.data);
      if (image.byteLength === 0 || image.byteLength > DEVICE_VIEW_MAX_FRAME_BYTES) {
        socket.close(1000, "Invalid device view frame");
        return;
      }
      this.#options.onEvent({ type: "frame", deviceId, image }, owner);
      // The frame is on its way to the window. The host sends the next one.
      if (socket.readyState === WebSocket.OPEN) socket.send(encodeDeviceViewInput({ type: "ack" }));
    });
    const ended = (reason: string) => {
      if (this.#view !== view) return;
      this.#view = null;
      this.#options.onEvent({ type: "stopped", deviceId, reason }, owner);
      void Effect.runPromise(
        this.#options.servers.closeDeviceViewSession(serverId, view.sessionId).pipe(Effect.ignore),
      );
    };
    socket.addEventListener("close", (event) =>
      ended(
        event.reason ||
          sourceText(event.code === 1000 ? "error.backend.deviceViewEnded" : "error.backend.deviceViewFailed"),
      ),
    );
    socket.addEventListener("error", () => ended(sourceText("error.backend.deviceViewFailed")));
  }).bind(this);

  /** With `owner`, stops the view only when that window started it. */
  readonly stop = Effect.fn("DeviceViewClient.stop")(function* (this: DeviceViewClient, owner?: number) {
    if (owner !== undefined && this.#view?.owner !== owner) return;
    this.#generation += 1;
    yield* this.#close();
  }).bind(this);

  /** Input is dropped when no view is open: a tap belongs to the screen the user was looking at. */
  sendInput(input: DeviceViewInput): void {
    const view = this.#view;
    if (!view || input.type === "ack") return;
    if (view.kind === "local") view.watch?.input(input);
    else if (view.socket.readyState === WebSocket.OPEN) view.socket.send(encodeDeviceViewInput(input));
  }

  readonly #close = Effect.fn("DeviceViewClient.close")(function* (this: DeviceViewClient) {
    const view = this.#view;
    this.#view = null;
    if (!view) return;
    if (view.kind === "local") {
      if (view.watch) yield* view.watch.stop();
      return;
    }
    view.socket.close(1000, "The device view was closed");
    yield* this.#options.servers.closeDeviceViewSession(view.serverId, view.sessionId).pipe(Effect.ignore);
  }).bind(this);
}
