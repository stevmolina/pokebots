// Optional device-view-v1 wire contract: the live screen of a device on the host, such as a booted
// iOS simulator, and the touch, button and text input that goes back to it.
//
// What it grants: any member who can reach the host can list its devices, watch one, and tap and
// type on it. The host shows only devices that it already runs; a member cannot boot, create, erase
// or shut down a device, install an app or run a command. A host advertises the capability only
// when it can serve devices (a Mac with Apple silicon, or a server that is signed in to Limrun).
// Widening any of this needs a second
// capability string.
//
// ## Flow
//
// 1. `POST /v1/devices/list` with `{}` answers `{ devices: DeviceSummary[] }`.
// 2. `POST /v1/devices/view/open` with `{ deviceId }` answers `{ id, deviceId, streamPath }`. The
//    host counts the session against a small limit until it is closed.
// 3. The client opens a WebSocket at `streamPath`
//    (`/v1/devices/view/sessions/<id>/stream`). A client on the network connects to the host's
//    port with its member token as the `openbot-token.<token>` subprotocol. A client behind the
//    WebRTC tunnel (the web client, a phone, a desktop with a joined server) sends a remote stream
//    `open` control with this path, as it does for the browser view (`remote-stream-v1`).
//    Optional query parameters on the path:
//    - `maxWidth=<px>`: the widest frame the client wants, 120 to 2048. The host scales larger
//      frames down. Without it the host sends frames at most `DEVICE_VIEW_DEFAULT_MAX_WIDTH` wide.
//    - `fps=<n>`: the most frames a second the client wants, 1 to 30. Default 15.
//    - `ack=1`: the client sends `{ "type": "ack" }` after it draws each frame, and the host keeps
//      at most `DEVICE_VIEW_FRAMES_IN_FLIGHT` frames on the way. Use it behind the tunnel, where the
//      socket buffer does not show a slow link.
// 4. `POST /v1/devices/view/close` with `{ sessionId }` ends the session and closes the socket. A
//    socket close also ends it.
//
// ## Socket messages
//
// Host to client:
// - Binary: one complete JPEG image per message, nothing else. A frame is sent when the screen
//   changes; a still screen sends few frames.
// - Text: JSON `DeviceViewHostMessage`. `{ "type": "config", "width", "height", "orientation" }`
//   comes first and again when the screen size or orientation changes. `width` and `height` are
//   the device screen in pixels, not the frame size: use the frame's own pixels to draw it.
//   A client ignores a message type that it does not know.
//
// Client to host, as text JSON (`DeviceViewInput`):
// - `{ "type": "touch", "phase": "begin" | "move" | "end", "x": 0..1, "y": 0..1 }`: one finger.
//   `x` and `y` are fractions of the frame (0,0 is the top left), so the client never needs the
//   device's pixel size. A tap is `begin` then `end` at the same point; a swipe adds `move`s.
// - `{ "type": "button", "button": "home" }`: a hardware button. Only `home` today.
// - `{ "type": "text", "text": "hello" }`: types text with a US keyboard. Up to
//   `DEVICE_VIEW_MAX_TEXT` characters. `\n` is Return and `\b` is Delete.
// - `{ "type": "key", "key": "Enter" }`: one named key, from `DEVICE_VIEW_KEYS`.
// - `{ "type": "ack" }`: the client drew a frame (only with `ack=1`).
// A message that does not decode closes the socket with code 1008.
//
// The socket closes with code 1000 and a short reason when the view ends: the device shut down,
// the host stopped, or the session was closed.

import { isBoundedString, isIdentifier } from "../ipc-bounded-values";
import { isDynamicRecord, isNumber, isString } from "../runtime-values";
import { adminRoute, empty, fields, identifier, list, type OptionalRouteCodec, string } from "./admin-wire";

export const DEVICE_VIEW_CAPABILITY = "device-view-v1";

export const DEVICE_VIEW_ROUTES = {
  list: "/v1/devices/list",
  open: "/v1/devices/view/open",
  close: "/v1/devices/view/close",
} as const;

/** The most devices one list carries. */
export const DEVICE_VIEW_MAX_DEVICES = 64;
/** The longest text one `text` input types. */
export const DEVICE_VIEW_MAX_TEXT = 2_000;
/** A frame is one JPEG. The cap refuses a stream that is not one. */
export const DEVICE_VIEW_MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** The frame width a host sends when the client asks for none. */
export const DEVICE_VIEW_DEFAULT_MAX_WIDTH = 600;
export const DEVICE_VIEW_DEFAULT_FPS = 15;
/** Frames on the way to a client that acknowledges frames. */
export const DEVICE_VIEW_FRAMES_IN_FLIGHT = 2;
export const DEVICE_VIEW_MAX_WIDTH_QUERY = "maxWidth";
export const DEVICE_VIEW_FPS_QUERY = "fps";
export const DEVICE_VIEW_ACK_QUERY = "ack";

/** The named keys of a `key` input. */
export const DEVICE_VIEW_KEYS = [
  "Enter",
  "Backspace",
  "Tab",
  "Escape",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
] as const;
export type DeviceViewKey = (typeof DEVICE_VIEW_KEYS)[number];

/** The hardware buttons of a `button` input. */
export const DEVICE_VIEW_BUTTONS = ["home"] as const;
export type DeviceViewButton = (typeof DEVICE_VIEW_BUTTONS)[number];

/**
 * One device that the host can show. `source` says where it runs: `simulator` is an iOS simulator
 * on the host. A later source, such as a cloud phone, adds a value; a client shows a device of a
 * source that it does not know with its name only.
 */
export interface DeviceSummary {
  id: string;
  name: string;
  source: string;
  /** `ios` today. */
  platform: string;
  /** Such as `iOS 27.2`, or empty when the host does not know. */
  osVersion: string;
}

export interface DeviceList {
  devices: DeviceSummary[];
}

export interface DeviceViewSession {
  id: string;
  deviceId: string;
  /** Where the socket is. The host builds it, so the client never assembles a path of its own. */
  streamPath: string;
}

export interface DeviceViewConfig {
  width: number;
  height: number;
  orientation: string;
}

export type DeviceViewHostMessage = { type: "config" } & DeviceViewConfig;

export type DeviceViewInput =
  | { type: "touch"; phase: "begin" | "move" | "end"; x: number; y: number }
  | { type: "button"; button: DeviceViewButton }
  | { type: "text"; text: string }
  | { type: "key"; key: DeviceViewKey }
  | { type: "ack" };

const device = fields({
  id: identifier,
  name: string(200),
  source: string(32),
  platform: string(32),
  osVersion: string(64),
});

export const DEVICE_VIEW_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [DEVICE_VIEW_ROUTES.list, adminRoute(empty, fields({ devices: list(device, DEVICE_VIEW_MAX_DEVICES) }))],
  [
    DEVICE_VIEW_ROUTES.open,
    adminRoute(
      fields({ deviceId: identifier }),
      fields({ id: identifier, deviceId: identifier, streamPath: string(256) }),
    ),
  ],
  [DEVICE_VIEW_ROUTES.close, adminRoute(fields({ sessionId: identifier }), empty)],
]);

/** The one path a host's tunnel opens a socket for, and the one the host's router answers. */
export function deviceViewStreamPath(sessionId: string): string {
  if (!isIdentifier(sessionId) || !/^[A-Za-z0-9_-]{1,64}$/u.test(sessionId))
    throw new Error("Invalid device view session ID.");
  return `/v1/devices/view/sessions/${sessionId}/stream`;
}

export function deviceViewStreamSessionId(path: string): string | null {
  const match = /^\/v1\/devices\/view\/sessions\/([A-Za-z0-9_-]{1,64})\/stream$/u.exec(pathname(path));
  return match?.[1] ?? null;
}

/** What a client asked for on the socket path. Values out of bounds fall back to the defaults. */
export function deviceViewClientOptions(url: URL): { maxWidth: number; fps: number; acks: boolean } {
  const maxWidth = Number(url.searchParams.get(DEVICE_VIEW_MAX_WIDTH_QUERY));
  const fps = Number(url.searchParams.get(DEVICE_VIEW_FPS_QUERY));
  return {
    maxWidth:
      Number.isInteger(maxWidth) && maxWidth >= 120 && maxWidth <= 2_048 ? maxWidth : DEVICE_VIEW_DEFAULT_MAX_WIDTH,
    fps: Number.isInteger(fps) && fps >= 1 && fps <= 30 ? fps : DEVICE_VIEW_DEFAULT_FPS,
    acks: url.searchParams.get(DEVICE_VIEW_ACK_QUERY) === "1",
  };
}

function decodeDevice(value: unknown): DeviceSummary {
  if (
    !isDynamicRecord(value) ||
    !isIdentifier(value.id) ||
    !isBoundedString(value.name, 200) ||
    !isBoundedString(value.source, 32) ||
    !isBoundedString(value.platform, 32) ||
    !isBoundedString(value.osVersion, 64)
  )
    throw new Error("Invalid device.");
  return {
    id: value.id,
    name: value.name,
    source: value.source,
    platform: value.platform,
    osVersion: value.osVersion,
  };
}

export function decodeDeviceList(value: unknown): DeviceList {
  if (!isDynamicRecord(value) || !Array.isArray(value.devices) || value.devices.length > DEVICE_VIEW_MAX_DEVICES)
    throw new Error("Invalid device list.");
  return { devices: value.devices.map(decodeDevice) };
}

export function decodeDeviceViewSession(value: unknown): DeviceViewSession {
  if (
    !isDynamicRecord(value) ||
    !isIdentifier(value.id) ||
    !isIdentifier(value.deviceId) ||
    !isBoundedString(value.streamPath, 256) ||
    deviceViewStreamSessionId(value.streamPath) !== value.id
  )
    throw new Error("Invalid device view session.");
  return { id: value.id, deviceId: value.deviceId, streamPath: value.streamPath };
}

export function encodeDeviceViewHostMessage(message: DeviceViewHostMessage): string {
  return JSON.stringify(message);
}

/** Null for a message type that this client does not know: a newer host can send more. */
export function decodeDeviceViewHostMessage(text: string): DeviceViewHostMessage | null {
  return decodeDeviceViewHostMessageValue(JSON.parse(text));
}

function decodeDeviceViewHostMessageValue(value: unknown): DeviceViewHostMessage | null {
  if (!isDynamicRecord(value) || !isString(value.type)) throw new Error("Invalid device view message.");
  if (value.type !== "config") return null;
  if (!dimension(value.width) || !dimension(value.height) || !isBoundedString(value.orientation, 32))
    throw new Error("Invalid device view message.");
  return { type: "config", width: value.width, height: value.height, orientation: value.orientation };
}

export function encodeDeviceViewInput(input: DeviceViewInput): string {
  return JSON.stringify(input);
}

/** The host decodes what a member sends. */
export function decodeDeviceViewInput(text: string): DeviceViewInput {
  return decodeDeviceViewInputValue(JSON.parse(text));
}

/** The same bounds for a value that never was text: what a renderer sends its own main process. */
export function decodeDeviceViewInputValue(value: unknown): DeviceViewInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid device view input.");
  switch (value.type) {
    case "touch":
      if (value.phase !== "begin" && value.phase !== "move" && value.phase !== "end")
        throw new Error("Invalid device view input.");
      return { type: "touch", phase: value.phase, x: fraction(value.x), y: fraction(value.y) };
    case "button": {
      const button = DEVICE_VIEW_BUTTONS.find((name) => name === value.button);
      if (!button) throw new Error("Invalid device view input.");
      return { type: "button", button };
    }
    case "text":
      if (!isBoundedString(value.text, DEVICE_VIEW_MAX_TEXT) || value.text.length === 0)
        throw new Error("Invalid device view input.");
      return { type: "text", text: value.text };
    case "key": {
      const key = DEVICE_VIEW_KEYS.find((name) => name === value.key);
      if (!key) throw new Error("Invalid device view input.");
      return { type: "key", key };
    }
    case "ack":
      return { type: "ack" };
    default:
      throw new Error("Invalid device view input.");
  }
}

function fraction(value: unknown): number {
  if (!isNumber(value) || !Number.isFinite(value) || value < 0 || value > 1)
    throw new Error("Invalid device view input.");
  return value;
}

function dimension(value: unknown): value is number {
  return isNumber(value) && Number.isInteger(value) && value >= 0 && value <= 65_535;
}

function pathname(path: string): string {
  return new URL(path, "http://openbot.invalid").pathname;
}
