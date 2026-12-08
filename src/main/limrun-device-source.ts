// A Limrun cloud iPhone as a device the Device pane can show.
//
// List and input use the Limrun API with the key from `LIM_API_KEY` or from `lim login`
// (`~/.lim/config.yaml`). The screen is a JPEG from the instance screenshot call. Limrun's
// signed stream URL is for its web viewer, so this process does not open it. The key and the
// instance token are never logged.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Ios, Limrun, NotFoundError } from "@limrun/api";
import {
  DEVICE_VIEW_MAX_FRAME_BYTES,
  type DeviceSummary,
  type DeviceViewConfig,
  type DeviceViewInput,
  type DeviceViewKey,
} from "@pokebots/contracts/team-protocol/device-view-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createOpenBotLogger, redactText, registerSecretValues } from "@pokebots/logging";
import { Effect, Option, Schema } from "effect";
import { parse as parseYaml } from "yaml";
import { DeviceError, type DeviceSource, type DeviceWatch, type DeviceWatcher } from "./device-service";

const logger = createOpenBotLogger("limrun-device");
const LimrunConfigFile = Schema.Struct({
  "api-key": Schema.String,
  "api-endpoint": Schema.optional(Schema.String),
});
const decodeLimrunConfig = Schema.decodeUnknownOption(LimrunConfigFile);

/** Prefix of a cloud iPhone id, so it cannot collide with a simulator UDID. */
export const LIMRUN_DEVICE_PREFIX = "limrun:";
const POLL_MS = 200;
const IDLE_STOP_MS = 20_000;
const MAX_FRAME_MISSES = 5;
const STATE_CHECK_EVERY = 40;
const MOVE_POINTS = 2;

const KEY_NAMES: Record<DeviceViewKey, string> = {
  Enter: "enter",
  Backspace: "backspace",
  Tab: "tab",
  Escape: "escape",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

interface LimrunCredentials {
  apiKey: string;
  baseURL?: string;
}

interface ReadyPhone {
  apiUrl: string;
  token: string;
}

interface PhoneSession {
  phoneId: string;
  client: Ios.InstanceClient;
  watchers: Set<DeviceWatcher>;
  config: DeviceViewConfig | null;
  lastFrame: Uint8Array | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  timer: ReturnType<typeof setTimeout> | null;
  chain: Promise<void>;
  misses: number;
  ticks: number;
  ended: boolean;
  /** The finger is down. Points are in the screenshot's coordinate space. */
  touch: { x: number; y: number; moved: boolean } | null;
}

/** True when this computer has a Limrun key. The value is not returned. */
export function limrunCredentialsPresent(): boolean {
  return readLimrunCredentials() !== null;
}

export class LimrunDeviceSource implements DeviceSource {
  readonly #sessions = new Map<string, PhoneSession>();
  #api: Limrun | null = null;
  #stopped = false;

  get available(): boolean {
    return readLimrunCredentials() !== null;
  }

  readonly list = Effect.fn("LimrunDeviceSource.list")(function* (this: LimrunDeviceSource) {
    if (!this.available || this.#stopped) return [];
    return yield* Effect.tryPromise({
      try: () => this.#listReady(),
      catch: (error) => {
        logger.warn("Limrun device list failed.", { detail: safeDetail(error) });
        return new DeviceError({ message: sourceText("error.backend.deviceListFailed") });
      },
    });
  }).bind(this);

  readonly watch = Effect.fn("LimrunDeviceSource.watch")(function* (
    this: LimrunDeviceSource,
    deviceId: string,
    watcher: DeviceWatcher,
  ) {
    if (!this.available || this.#stopped)
      return yield* new DeviceError({ message: sourceText("error.backend.deviceUnavailable") });
    const phoneId = phoneIdOf(deviceId);
    if (!phoneId) return yield* new DeviceError({ message: sourceText("error.backend.deviceNotRunning") });
    const session = yield* Effect.tryPromise({
      try: () => this.#session(phoneId),
      catch: (error) =>
        error instanceof DeviceError
          ? error
          : new DeviceError({ message: sourceText("error.backend.deviceViewFailed") }),
    });
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = null;
    session.watchers.add(watcher);
    // A tick that starts before this watcher exists stops itself. Start again when the session is idle.
    if (!session.timer) this.#schedule(session, 0);
    if (session.config) watcher.config(session.config);
    if (session.lastFrame) watcher.frame(session.lastFrame);
    const watch: DeviceWatch = {
      input: (input) => this.#input(session, input),
      stop: () =>
        Effect.sync(() => {
          if (!session.watchers.delete(watcher) || session.watchers.size > 0 || session.ended) return;
          session.idleTimer = setTimeout(() => this.#drop(session, null), IDLE_STOP_MS);
          session.idleTimer.unref?.();
        }),
    };
    return watch;
  }).bind(this);

  readonly stop = Effect.fn("LimrunDeviceSource.stop")(function* (this: LimrunDeviceSource) {
    this.#stopped = true;
    for (const session of [...this.#sessions.values()])
      this.#drop(session, sourceText("error.backend.deviceViewEnded"));
    this.#api = null;
    yield* Effect.void;
  }).bind(this);

  async #listReady(): Promise<DeviceSummary[]> {
    const api = this.#client();
    if (!api) return [];
    const devices: DeviceSummary[] = [];
    for await (const item of api.iosInstances.list({ state: "ready" })) {
      if (item.status.state !== "ready") continue;
      const id = item.metadata.id;
      if (!/^[A-Za-z0-9_-]{1,120}$/u.test(id)) continue;
      devices.push({
        id: `${LIMRUN_DEVICE_PREFIX}${id}`,
        name: cloudPhoneName(item.metadata.displayName),
        source: "limrun",
        platform: "ios",
        osVersion: "",
      });
      if (devices.length >= 64) break;
    }
    return devices;
  }

  async #session(phoneId: string): Promise<PhoneSession> {
    const running = this.#sessions.get(phoneId);
    if (running && !running.ended) return running;
    const phone = await this.#readyPhone(phoneId);
    if (!phone) throw new DeviceError({ message: sourceText("error.backend.deviceNotRunning") });
    const client = await Ios.createInstanceClient({
      apiUrl: phone.apiUrl,
      token: phone.token,
      logLevel: "none",
      maxReconnectAttempts: 2,
    });
    const session: PhoneSession = {
      phoneId,
      client,
      watchers: new Set(),
      config: null,
      lastFrame: null,
      idleTimer: null,
      timer: null,
      chain: Promise.resolve(),
      misses: 0,
      ticks: 0,
      ended: false,
      touch: null,
    };
    this.#sessions.set(phoneId, session);
    return session;
  }

  async #readyPhone(phoneId: string): Promise<ReadyPhone | null> {
    const api = this.#client();
    if (!api) return null;
    try {
      const instance = await api.iosInstances.get(phoneId);
      const apiUrl = instance.status.apiUrl;
      const token = instance.status.token;
      if (instance.status.state !== "ready" || !apiUrl || !token) return null;
      return { apiUrl, token };
    } catch (error) {
      if (instanceGone(error)) return null;
      throw error;
    }
  }

  #client(): Limrun | null {
    const credentials = readLimrunCredentials();
    if (!credentials) {
      this.#api = null;
      return null;
    }
    this.#api ??= new Limrun({
      apiKey: credentials.apiKey,
      ...(credentials.baseURL ? { baseURL: credentials.baseURL } : {}),
      logLevel: "off",
      maxRetries: 1,
      userAgent: "pokebots",
    });
    return this.#api;
  }

  #schedule(session: PhoneSession, delay: number): void {
    if (session.ended || session.timer) return;
    session.timer = setTimeout(() => {
      session.timer = null;
      void this.#tick(session);
    }, delay);
    session.timer.unref?.();
  }

  async #tick(session: PhoneSession): Promise<void> {
    if (session.ended || session.watchers.size === 0) return;
    try {
      const shot = await this.#run(session, () => session.client.screenshot({ format: "jpeg", size: "scaled" }));
      session.misses = 0;
      const frame = decodeFrame(shot.base64);
      if (frame) {
        const config = screenConfig(shot.width, shot.height);
        if (!sameConfig(session.config, config)) {
          session.config = config;
          for (const watcher of session.watchers) watcher.config(config);
        }
        if (!session.lastFrame || !sameBytes(session.lastFrame, frame)) {
          session.lastFrame = frame;
          for (const watcher of session.watchers) watcher.frame(frame);
        }
      }
      session.ticks += 1;
      if (session.ticks % STATE_CHECK_EVERY === 0) {
        const phone = await this.#readyPhone(session.phoneId);
        if (!phone) {
          this.#drop(session, sourceText("error.backend.deviceLimrunEnded"));
          return;
        }
      }
    } catch (error) {
      if (instanceGone(error)) {
        this.#drop(session, sourceText("error.backend.deviceLimrunEnded"));
        return;
      }
      session.misses += 1;
      logger.warn("Limrun screenshot failed.", { detail: safeDetail(error) });
      if (session.misses >= MAX_FRAME_MISSES) {
        this.#drop(session, sourceText("error.backend.deviceViewFailed"));
        return;
      }
    }
    this.#schedule(session, POLL_MS);
  }

  #input(session: PhoneSession, input: DeviceViewInput): void {
    if (session.ended || input.type === "ack") return;
    void this.#run(session, () => this.#sendInput(session, input)).catch((error: unknown) => {
      logger.warn("Limrun input failed.", { detail: safeDetail(error) });
    });
  }

  async #sendInput(session: PhoneSession, input: DeviceViewInput): Promise<void> {
    const width = session.config?.width ?? 0;
    const height = session.config?.height ?? 0;
    if (input.type === "touch") {
      if (width < 1 || height < 1) return;
      const x = Math.round(input.x * width);
      const y = Math.round(input.y * height);
      if (input.phase === "begin") {
        session.touch = { x, y, moved: false };
        await session.client.performActions([{ type: "touchDown", x, y, screenWidth: width, screenHeight: height }]);
        return;
      }
      const down = session.touch;
      if (!down) return;
      if (input.phase === "move") {
        if (Math.hypot(x - down.x, y - down.y) < MOVE_POINTS) return;
        down.x = x;
        down.y = y;
        down.moved = true;
        await session.client.performActions([{ type: "touchMove", x, y, screenWidth: width, screenHeight: height }]);
        return;
      }
      session.touch = null;
      await session.client.performActions([{ type: "touchUp", x, y, screenWidth: width, screenHeight: height }]);
      return;
    }
    if (input.type === "button") {
      session.touch = null;
      await session.client.performActions([
        { type: "buttonDown", button: "home" },
        { type: "buttonUp", button: "home" },
      ]);
      return;
    }
    if (input.type === "key") {
      await session.client.pressKey(KEY_NAMES[input.key]);
      return;
    }
    if (input.type === "text") await typeText(session.client, input.text);
  }

  #run<T>(session: PhoneSession, task: () => Promise<T>): Promise<T> {
    const run = session.chain.then(task, task);
    session.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  #drop(session: PhoneSession, reason: string | null): void {
    if (session.ended) return;
    session.ended = true;
    if (session.timer) clearTimeout(session.timer);
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.timer = null;
    session.idleTimer = null;
    this.#sessions.delete(session.phoneId);
    try {
      session.client.disconnect();
    } catch {
      // The socket is already closed.
    }
    const ended = reason ?? sourceText("error.backend.deviceViewEnded");
    for (const watcher of session.watchers) watcher.ended(ended);
    session.watchers.clear();
  }
}

/** The simulator source and the cloud source, as one device source. */
export function combineDeviceSources(sources: readonly DeviceSource[]): DeviceSource {
  return {
    get available() {
      return sources.some((source) => source.available);
    },
    list: Effect.fn("combineDeviceSources.list")(function* () {
      const devices: DeviceSummary[] = [];
      let answered = false;
      for (const source of sources) {
        if (!source.available) continue;
        const listed = yield* source.list().pipe(Effect.orElseSucceed(() => null));
        if (!listed) continue;
        answered = true;
        for (const device of listed) {
          if (devices.length >= 64) break;
          devices.push(device);
        }
      }
      if (!answered && sources.some((source) => source.available))
        return yield* new DeviceError({ message: sourceText("error.backend.deviceListFailed") });
      return devices;
    }),
    watch: (deviceId, watcher) => {
      const source = deviceId.startsWith(LIMRUN_DEVICE_PREFIX)
        ? sources.find((item) => item instanceof LimrunDeviceSource)
        : sources.find((item) => !(item instanceof LimrunDeviceSource));
      if (!source?.available)
        return Effect.fail(new DeviceError({ message: sourceText("error.backend.deviceUnavailable") }));
      return source.watch(deviceId, watcher);
    },
  };
}

function phoneIdOf(deviceId: string): string | null {
  if (!deviceId.startsWith(LIMRUN_DEVICE_PREFIX)) return null;
  const id = deviceId.slice(LIMRUN_DEVICE_PREFIX.length);
  return /^[A-Za-z0-9_-]{1,120}$/u.test(id) ? id : null;
}

function cloudPhoneName(displayName: string | undefined): string {
  const name =
    displayName
      ?.replace(/[\r\n]/gu, " ")
      .trim()
      .slice(0, 80) ?? "";
  return name ? sourceText("status.device.limrunNamed", { name }) : sourceText("status.device.limrunName");
}

function readLimrunCredentials(): LimrunCredentials | null {
  const fromEnv = process.env.LIM_API_KEY?.trim();
  if (fromEnv) return credentials(fromEnv, process.env.LIM_API_ENDPOINT);
  const path = join(homedir(), ".lim", "config.yaml");
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try {
    parsed = parseYaml(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  const decoded = decodeLimrunConfig(parsed);
  if (Option.isNone(decoded)) return null;
  const apiKey = decoded.value["api-key"].trim();
  if (apiKey === "") return null;
  return credentials(apiKey, decoded.value["api-endpoint"]);
}

function credentials(apiKey: string, endpoint: unknown): LimrunCredentials {
  const key = apiKey.trim();
  registerSecretValues([key]);
  return typeof endpoint === "string" && endpoint.trim() !== ""
    ? { apiKey: key, baseURL: endpoint.trim() }
    : { apiKey: key };
}

function decodeFrame(base64: string): Uint8Array | null {
  const bytes = Buffer.from(base64, "base64");
  if (bytes.byteLength < 4 || bytes.byteLength > DEVICE_VIEW_MAX_FRAME_BYTES) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  return new Uint8Array(bytes);
}

function screenConfig(width: number, height: number): DeviceViewConfig {
  const safeWidth = Number.isFinite(width) && width > 0 ? Math.round(width) : 0;
  const safeHeight = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
  return {
    width: safeWidth,
    height: safeHeight,
    orientation: safeWidth > safeHeight ? "landscape" : "portrait",
  };
}

function sameConfig(current: DeviceViewConfig | null, next: DeviceViewConfig): boolean {
  return current?.width === next.width && current.height === next.height && current.orientation === next.orientation;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  return Buffer.from(left.buffer, left.byteOffset, left.byteLength).equals(
    Buffer.from(right.buffer, right.byteOffset, right.byteLength),
  );
}

async function typeText(client: Ios.InstanceClient, text: string): Promise<void> {
  let part = "";
  const send = async (value: string) => {
    if (value.length > 0) await client.typeText(value, false, { requireFocus: false });
  };
  for (const char of text) {
    if (char === "\n" || char === "\b") {
      await send(part);
      part = "";
      await client.pressKey(char === "\n" ? "enter" : "backspace");
    } else part += char;
  }
  await send(part);
}

function instanceGone(error: unknown): boolean {
  if (error instanceof NotFoundError) return true;
  if (!error || typeof error !== "object") return false;
  const status = "status" in error ? error.status : undefined;
  return status === 404 || status === 410;
}

function safeDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : "request failed";
  return redactText(message).slice(0, 180);
}
