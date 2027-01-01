// The iOS simulators of this computer that the Device pane shows.
// A Limrun cloud iPhone is a second source (`limrun-device-source.ts`). The app merges the two.
//
// A simulator's screen and input go through `serve-sim`, an Apache-2.0 helper that captures the
// simulator's framebuffer as MJPEG and posts touches and keys through the simulator's HID. One helper
// runs per watched device, on loopback, with its own state folder, so it never reuses a helper of
// another tool. Nothing outside this file talks to the helper: the local pane and remote members get
// frames and send typed input through a watch. The helper's shell route stays off (no
// `--allow-exec`), and its preview page is never opened.
//
// A helper starts on the first watch of its device and stops a short time after the last watch
// ends, when the device shuts down, and when the app stops.

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readlinkSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import { dirname, join, sep } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  DEVICE_VIEW_MAX_FRAME_BYTES,
  type DeviceSummary,
  type DeviceViewConfig,
  type DeviceViewInput,
  type DeviceViewKey,
} from "@pokebots/contracts/team-protocol/device-view-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Schema } from "effect";
import type * as Ws from "ws";

const requireModule = createRequire(import.meta.url);
const webSockets: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));
const logger = createPokebotsLogger("device-service");

export class DeviceError extends Schema.TaggedError<DeviceError>()("DeviceError", { message: Schema.String }) {}

/** The helper process. In the app it is an Electron utility process; the app ships `runAsNode: false`. */
export interface DeviceHelperProcess {
  kill(): void;
  onExit(listener: (code: number | null) => void): void;
  /** The end of the helper's output, for the log when it does not start. */
  recentOutput(): string;
}

type SpawnDeviceHelper = (script: string, args: string[], env: Record<string, string>) => DeviceHelperProcess;

interface HostDeviceSummary extends DeviceSummary {
  /** The device class reported by simctl. User-selected names do not identify a model. */
  simulatorModel?: "iphone" | "ipad" | "watch";
}

export interface DeviceServiceOptions {
  /** The helper's own state folder. It must not be shared with another tool's serve-sim. */
  stateDirectory: string;
  spawnHelper: SpawnDeviceHelper;
  /** Lists booted simulators. Defaults to `xcrun simctl list -j devices booted`. */
  listBooted?: () => Promise<HostDeviceSummary[]>;
  /** How long a helper runs after its last watch ends, so a pane that reopens is fast. */
  idleStopMs?: number;
  /** Overrides the platform check, for a test. */
  available?: boolean;
}

/** What a watch hears. `frame` is one JPEG of the device's screen at full size. */
export interface DeviceWatcher {
  frame(jpeg: Uint8Array): void;
  config(config: DeviceViewConfig): void;
  ended(reason: string): void;
}

export interface DeviceWatch {
  input(input: DeviceViewInput): void;
  stop(): Effect.Effect<void>;
}

/** The service a Team API gateway and the local pane read. A test gives its own. */
export interface DeviceSource {
  readonly available: boolean;
  list(): Effect.Effect<HostDeviceSummary[], DeviceError>;
  /** `automated`: the input of this watch comes from software, not from a person. */
  watch(
    deviceId: string,
    watcher: DeviceWatcher,
    options?: { automated?: boolean },
  ): Effect.Effect<DeviceWatch, DeviceError>;
  /** True when a person sent input to the device a short time ago. */
  personDriving?(deviceId: string): boolean;
}

const HELPER_START_TIMEOUT_MS = 20_000;
const DEFAULT_IDLE_STOP_MS = 20_000;
/** How long after its last input a person still drives a device. */
const PERSON_DRIVING_MS = 30_000;
const MAX_BUFFERED_STREAM_BYTES = 2 * DEVICE_VIEW_MAX_FRAME_BYTES;
/** What serve-sim's control socket reads after the tag. */
type ControlMessage =
  | { type: "begin" | "move" | "end"; x: number; y: number }
  | { button: "home" }
  | { type: "down" | "up"; usage: number };
/** The tags of serve-sim's control socket: `[tag][JSON]`. */
const TAG_TOUCH = 0x03;
const TAG_BUTTON = 0x04;
const TAG_KEY = 0x06;
const TAG_CONFIG = 0x82;
/** HID usage of the left Shift key. */
const SHIFT = 225;
/** The gap between the key messages of typed text. The helper does not wait for one key before the next. */
const KEY_GAP_MS = 6;

interface Helper {
  deviceId: string;
  process: DeviceHelperProcess;
  port: number;
  watchers: Set<DeviceWatcher>;
  control: Ws.WebSocket | null;
  stream: http.ClientRequest | null;
  lastFrame: Uint8Array | null;
  config: DeviceViewConfig | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  /** Typed text waits here, so two inputs do not interleave their keys. */
  keys: Promise<void>;
  ended: boolean;
}

export function devicesSupportedOn(platform: NodeJS.Platform, arch: string): boolean {
  return platform === "darwin" && arch === "arm64" && simulatorToolsInstalled();
}

/**
 * Whether the selected developer folder has `simctl`, read from the file system. `/usr/bin/xcrun` on a Mac
 * without Xcode is a stub that opens the "install developer tools" dialog, so it never runs to find out.
 */
function simulatorToolsInstalled(): boolean {
  const candidates = [process.env.DEVELOPER_DIR, selectedDeveloperDir(), ...installedXcodeDeveloperDirs()];
  return candidates.some((dir) => dir !== undefined && existsSync(join(dir, "usr", "bin", "simctl")));
}

/** Every `Xcode*.app` in /Applications, such as a beta, since `simctl` works from any of them. */
function installedXcodeDeveloperDirs(): string[] {
  try {
    return readdirSync("/Applications")
      .filter((name) => name.startsWith("Xcode") && name.endsWith(".app"))
      .map((name) => join("/Applications", name, "Contents", "Developer"));
  } catch {
    return [];
  }
}

function selectedDeveloperDir(): string | undefined {
  try {
    return readlinkSync("/var/db/xcode_select_link");
  } catch {
    return undefined;
  }
}

/** `serve-sim`'s CLI, outside `app.asar` in a packaged app: a utility process cannot load its native addon from the archive. */
function serveSimScriptPath(): string {
  const script = join(dirname(requireModule.resolve("serve-sim/middleware")), "serve-sim.js");
  return script.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);
}

export class DeviceService implements DeviceSource {
  readonly available: boolean;
  readonly #options: DeviceServiceOptions;
  readonly #helpers = new Map<string, Helper>();
  readonly #starting = new Map<string, Promise<Helper>>();
  readonly #personInputAt = new Map<string, number>();
  #stopped = false;

  constructor(options: DeviceServiceOptions) {
    this.#options = options;
    this.available = options.available ?? devicesSupportedOn(process.platform, process.arch);
  }

  readonly list = Effect.fn("DeviceService.list")(function* (this: DeviceService) {
    if (!this.available) return [];
    const listBooted = this.#options.listBooted ?? listBootedSimulators;
    return yield* Effect.tryPromise({
      try: () => listBooted(),
      catch: () => new DeviceError({ message: sourceText("error.backend.deviceListFailed") }),
    });
  }).bind(this);

  readonly watch = Effect.fn("DeviceService.watch")(function* (
    this: DeviceService,
    deviceId: string,
    watcher: DeviceWatcher,
    options?: { automated?: boolean },
  ) {
    if (!this.available || this.#stopped)
      return yield* new DeviceError({ message: sourceText("error.backend.deviceUnavailable") });
    const helper = yield* Effect.tryPromise({
      try: () => this.#helper(deviceId),
      catch: (error) =>
        error instanceof DeviceError
          ? error
          : new DeviceError({ message: sourceText("error.backend.deviceViewFailed") }),
    });
    if (helper.idleTimer) clearTimeout(helper.idleTimer);
    helper.idleTimer = null;
    helper.watchers.add(watcher);
    if (helper.config) watcher.config(helper.config);
    if (helper.lastFrame) watcher.frame(helper.lastFrame);
    const watch: DeviceWatch = {
      input: (input) => {
        if (!options?.automated && input.type !== "ack") this.#personInputAt.set(deviceId, Date.now());
        this.#input(helper, input);
      },
      stop: () =>
        Effect.sync(() => {
          if (!helper.watchers.delete(watcher) || helper.watchers.size > 0 || helper.ended) return;
          helper.idleTimer = setTimeout(
            () => this.#stopHelper(helper, null),
            this.#options.idleStopMs ?? DEFAULT_IDLE_STOP_MS,
          );
          helper.idleTimer.unref?.();
        }),
    };
    return watch;
  }).bind(this);

  personDriving(deviceId: string): boolean {
    return Date.now() - (this.#personInputAt.get(deviceId) ?? 0) < PERSON_DRIVING_MS;
  }

  /** Stops every helper. The app calls this when it quits. */
  readonly stop = Effect.fn("DeviceService.stop")(function* (this: DeviceService) {
    this.#stopped = true;
    for (const helper of [...this.#helpers.values()])
      this.#stopHelper(helper, sourceText("error.backend.deviceViewEnded"));
    yield* Effect.void;
  }).bind(this);

  async #helper(deviceId: string): Promise<Helper> {
    const running = this.#helpers.get(deviceId);
    if (running && !running.ended) return running;
    const starting = this.#starting.get(deviceId);
    if (starting) return starting;
    const start = this.#startHelper(deviceId).finally(() => this.#starting.delete(deviceId));
    this.#starting.set(deviceId, start);
    return start;
  }

  async #startHelper(deviceId: string): Promise<Helper> {
    const listBooted = this.#options.listBooted ?? listBootedSimulators;
    const booted = await listBooted().catch(() => []);
    if (!booted.some((device) => device.id === deviceId))
      throw new DeviceError({ message: sourceText("error.backend.deviceNotRunning") });
    await mkdir(this.#options.stateDirectory, { recursive: true });
    const port = await freeLoopbackPort();
    // serve-sim keeps its state under `$TMPDIR/serve-sim`; a folder of our own keeps it from
    // attaching to a helper that another tool started, which would need that tool's token.
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
    env.TMPDIR = `${this.#options.stateDirectory}${sep}`;
    const child = this.#options.spawnHelper(
      serveSimScriptPath(),
      [deviceId, "--port", String(port), "--host", "127.0.0.1", "--exit-on-simulator-shutdown"],
      env,
    );
    const helper: Helper = {
      deviceId,
      process: child,
      port,
      watchers: new Set(),
      control: null,
      stream: null,
      lastFrame: null,
      config: null,
      idleTimer: null,
      keys: Promise.resolve(),
      ended: false,
    };
    let exited = false;
    child.onExit((code) => {
      exited = true;
      if (!helper.ended) logger.warn("Device helper exited.", { code, output: child.recentOutput() });
      this.#stopHelper(helper, sourceText("error.backend.deviceViewEnded"));
    });
    try {
      const deadline = Date.now() + HELPER_START_TIMEOUT_MS;
      while (!(await healthy(this.#url(helper, "health")))) {
        if (exited || Date.now() > deadline) throw new Error("The device helper did not start.");
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      this.#helpers.set(deviceId, helper);
      this.#openControl(helper);
      this.#openStream(helper);
      return helper;
    } catch (error) {
      logger.warn("Device helper failed to start.", {
        error: error instanceof Error ? error.message : String(error),
        output: child.recentOutput(),
      });
      helper.ended = true;
      child.kill();
      throw new DeviceError({ message: sourceText("error.backend.deviceViewFailed") });
    }
  }

  #url(helper: Helper, route: string): string {
    return `http://127.0.0.1:${helper.port}/helper/${encodeURIComponent(helper.deviceId)}/${route}`;
  }

  #openControl(helper: Helper): void {
    const socket = new webSockets.WebSocket(this.#url(helper, "ws").replace(/^http:/u, "ws:"));
    helper.control = socket;
    socket.on("message", (data: Buffer, binary: boolean) => {
      if (!binary || data.length < 2 || data[0] !== TAG_CONFIG) return;
      try {
        const value = JSON.parse(data.subarray(1).toString("utf8"));
        if (!isDynamicRecord(value) || typeof value.width !== "number" || typeof value.height !== "number") return;
        const config = {
          width: Math.round(value.width),
          height: Math.round(value.height),
          orientation: typeof value.orientation === "string" ? value.orientation.slice(0, 32) : "portrait",
        };
        helper.config = config;
        for (const watcher of helper.watchers) watcher.config(config);
      } catch {
        // A config the helper could not encode is not one to show.
      }
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      if (helper.control === socket) helper.control = null;
      if (!helper.ended) this.#stopHelper(helper, sourceText("error.backend.deviceViewEnded"));
    });
  }

  #openStream(helper: Helper): void {
    const request = http.get(this.#url(helper, "stream.mjpeg"), (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        this.#stopHelper(helper, sourceText("error.backend.deviceViewFailed"));
        return;
      }
      const parser = createMjpegParser((jpeg) => {
        const previous = helper.lastFrame;
        // The helper repeats a still screen every second. The same picture is not a new frame.
        if (previous && previous.byteLength === jpeg.byteLength && Buffer.from(previous).equals(jpeg)) return;
        helper.lastFrame = jpeg;
        for (const watcher of helper.watchers) watcher.frame(jpeg);
      });
      response.on("data", (chunk: Buffer) => {
        if (!parser(chunk)) {
          request.destroy();
          this.#stopHelper(helper, sourceText("error.backend.deviceViewFailed"));
        }
      });
      response.on("end", () => this.#stopHelper(helper, sourceText("error.backend.deviceViewEnded")));
    });
    helper.stream = request;
    request.on("error", () => {
      if (!helper.ended) this.#stopHelper(helper, sourceText("error.backend.deviceViewEnded"));
    });
  }

  #input(helper: Helper, input: DeviceViewInput): void {
    if (helper.ended) return;
    switch (input.type) {
      case "touch":
        this.#send(helper, TAG_TOUCH, { type: input.phase, x: input.x, y: input.y });
        return;
      case "button":
        this.#send(helper, TAG_BUTTON, { button: input.button });
        return;
      case "key":
        this.#type(helper, [{ usage: NAMED_KEYS[input.key], shift: false }]);
        return;
      case "text":
        this.#type(helper, textKeys(input.text));
        return;
      case "ack":
        return;
    }
  }

  #type(helper: Helper, keys: readonly { usage: number; shift: boolean }[]): void {
    helper.keys = helper.keys.then(async () => {
      for (const key of keys) {
        if (helper.ended) return;
        if (key.shift) await this.#key(helper, "down", SHIFT);
        await this.#key(helper, "down", key.usage);
        await this.#key(helper, "up", key.usage);
        if (key.shift) await this.#key(helper, "up", SHIFT);
      }
    });
  }

  async #key(helper: Helper, type: "down" | "up", usage: number): Promise<void> {
    this.#send(helper, TAG_KEY, { type, usage });
    await new Promise((resolve) => setTimeout(resolve, KEY_GAP_MS));
  }

  #send(helper: Helper, tag: number, message: ControlMessage): void {
    const socket = helper.control;
    if (!socket || socket.readyState !== webSockets.WebSocket.OPEN) return;
    socket.send(Buffer.concat([Buffer.from([tag]), Buffer.from(JSON.stringify(message))]));
  }

  /** `reason` null is an idle stop: no watcher is left to tell. */
  #stopHelper(helper: Helper, reason: string | null): void {
    if (helper.ended) return;
    helper.ended = true;
    if (helper.idleTimer) clearTimeout(helper.idleTimer);
    helper.idleTimer = null;
    if (this.#helpers.get(helper.deviceId) === helper) this.#helpers.delete(helper.deviceId);
    helper.stream?.destroy();
    helper.control?.close();
    helper.process.kill();
    const watchers = [...helper.watchers];
    helper.watchers.clear();
    for (const watcher of watchers) watcher.ended(reason ?? sourceText("error.backend.deviceViewEnded"));
  }
}

/**
 * Reads `multipart/x-mixed-replace` parts by their `Content-Length`. Returns false when the stream is
 * not one: a part without a length, or one larger than a frame can be.
 */
function createMjpegParser(onFrame: (jpeg: Uint8Array) => void): (chunk: Uint8Array) => boolean {
  let buffer = Buffer.alloc(0);
  let expected: number | null = null;
  return (chunk) => {
    buffer = buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([buffer, chunk]);
    for (;;) {
      if (expected === null) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return buffer.length <= 8_192;
        const headers = buffer.subarray(0, end).toString("latin1");
        const match = /content-length:\s*(\d+)/iu.exec(headers);
        if (!match) return false;
        expected = Number(match[1]);
        if (expected <= 0 || expected > DEVICE_VIEW_MAX_FRAME_BYTES) return false;
        buffer = buffer.subarray(end + 4);
      }
      if (buffer.length < expected) return buffer.length <= MAX_BUFFERED_STREAM_BYTES;
      onFrame(new Uint8Array(buffer.subarray(0, expected)));
      buffer = buffer.subarray(expected);
      expected = null;
    }
  };
}

async function healthy(url: string): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const request = http.get(url, { timeout: 1_000 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

async function freeLoopbackPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error("No free port."))));
    });
  });
}

/** Booted simulators, from `xcrun simctl`. A runtime key such as `...SimRuntime.iOS-27-2` names the OS. */
async function listBootedSimulators(): Promise<HostDeviceSummary[]> {
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      "/usr/bin/xcrun",
      ["simctl", "list", "-j", "devices", "booted"],
      { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
  return bootedSimulators(JSON.parse(output));
}

/** The booted devices in the output of `simctl list -j devices`. */
function bootedSimulators(output: unknown): HostDeviceSummary[] {
  const runtimes = isDynamicRecord(output) && isDynamicRecord(output.devices) ? output.devices : {};
  const devices: HostDeviceSummary[] = [];
  for (const [runtime, entries] of Object.entries(runtimes)) {
    if (!Array.isArray(entries)) continue;
    const os = /SimRuntime\.([A-Za-z]+)-([0-9-]+)$/u.exec(runtime);
    for (const entry of entries) {
      if (!isDynamicRecord(entry)) continue;
      if (entry.state !== "Booted" || typeof entry.udid !== "string" || typeof entry.name !== "string") continue;
      const type = typeof entry.deviceTypeIdentifier === "string" ? entry.deviceTypeIdentifier : "";
      const model = /^com\.apple\.CoreSimulator\.SimDeviceType\.(iPhone|iPad|Apple-Watch)(?:-|$)/u.exec(type)?.[1];
      const simulatorModel =
        model === "iPhone" ? "iphone" : model === "iPad" ? "ipad" : model === "Apple-Watch" ? "watch" : null;
      devices.push({
        id: entry.udid,
        name: entry.name.slice(0, 200),
        source: "simulator",
        platform: (os?.[1] ?? "ios").toLowerCase().slice(0, 32),
        osVersion: os ? `${os[1]} ${os[2]?.replaceAll("-", ".")}`.slice(0, 64) : "",
        ...(simulatorModel ? { simulatorModel } : {}),
      });
    }
  }
  return devices;
}

/** HID usages (keyboard page) of the named keys. */
const NAMED_KEYS = {
  Enter: 40,
  Escape: 41,
  Backspace: 42,
  Tab: 43,
  ArrowRight: 79,
  ArrowLeft: 80,
  ArrowDown: 81,
  ArrowUp: 82,
} as const satisfies Record<DeviceViewKey, number>;

const UNSHIFTED = "1234567890-=[]\\;',./`";
const SHIFTED = '!@#$%^&*()_+{}|:"<>?~';
const PUNCTUATION_USAGES = [30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 45, 46, 47, 48, 49, 51, 52, 54, 55, 56, 53];

/** The keys that type `text` on a US keyboard. A character with no key is skipped. */
function textKeys(text: string): { usage: number; shift: boolean }[] {
  const keys: { usage: number; shift: boolean }[] = [];
  for (const character of text) {
    const lower = character.toLowerCase();
    if (lower >= "a" && lower <= "z" && lower.length === 1) {
      keys.push({ usage: 4 + lower.charCodeAt(0) - 97, shift: character !== lower });
      continue;
    }
    if (character === " ") keys.push({ usage: 44, shift: false });
    else if (character === "\n") keys.push({ usage: NAMED_KEYS.Enter, shift: false });
    else if (character === "\t") keys.push({ usage: NAMED_KEYS.Tab, shift: false });
    else if (character === "\b") keys.push({ usage: NAMED_KEYS.Backspace, shift: false });
    else {
      const plain = UNSHIFTED.indexOf(character);
      const shifted = SHIFTED.indexOf(character);
      if (plain >= 0) keys.push({ usage: PUNCTUATION_USAGES[plain] ?? 0, shift: false });
      else if (shifted >= 0) keys.push({ usage: PUNCTUATION_USAGES[shifted] ?? 0, shift: true });
    }
  }
  return keys.filter((key) => key.usage > 0);
}
