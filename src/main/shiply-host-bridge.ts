// "Offer this computer's devices": the booted simulators of this computer, for the Shiply link of
// the owner of the host, while the owner has the switch on. The computer calls Shiply
// (`host/poll`); Shiply never calls the computer. A simulator that a person drives answers `busy`.
// A lease records the screen and uploads the video when it ends.

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { DeviceViewInput, DeviceViewKey } from "@pokebots/contracts/team-protocol/device-view-v1";
import { decodeShiplyInputAction, type ShiplyInputAction } from "@pokebots/contracts/team-protocol/shiply-v1";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect } from "effect";
import type { DeviceSource, DeviceWatch } from "./device-service";
import { type ShiplyAccounts, type ShiplyWait, shiplyLabel, waitFor } from "./shiply-accounts";
import { parseJson } from "./shiply-api";

const logger = createPokebotsLogger("shiply-host-bridge");
const POLL_TIMEOUT_MS = 40_000;
const MAX_REPLAY_UPLOAD_BYTES = 32 * 1024 * 1024;
const FIRST_FRAME_MS = 10_000;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 30_000;
const FRAME_WIDTH = 900;
const DRAG_STEPS = 10;

interface ShiplyRecording {
  /** Ends the recording and gives the file, or null when there is none. */
  stop(): Promise<string | null>;
  /** Deletes the file. */
  discard(): Promise<void>;
}

export type ShiplyRecorder = (deviceId: string) => Promise<ShiplyRecording>;

interface Lease {
  id: string;
  device: string;
  /** Not in every message of Shiply. The replay upload sends it when it is known. */
  task: string | null;
  watch: DeviceWatch;
  frame: Uint8Array | null;
  sentSize: { width: number; height: number } | null;
  waiting: Set<() => void>;
  recording: ShiplyRecording | null;
  until: number;
  gone: boolean;
}

interface Reply {
  id: string;
  ok: boolean;
  data?: string;
  error?: string;
}

export interface ShiplyHostBridgeOptions {
  accounts: ShiplyAccounts;
  devices: DeviceSource | null;
  /** The member key of the owner of this host. */
  owner: () => string;
  computerName: () => string;
  record?: ShiplyRecorder | undefined;
  frameSize: (bytes: Uint8Array) => { width: number; height: number };
  shrinkFrame?: ((bytes: Uint8Array, maxWidth: number) => Uint8Array) | undefined;
  wait?: ShiplyWait | undefined;
  /** The offer or the link changed what `connected` answers. */
  onStateChanged?: (member: string) => void;
}

export class ShiplyHostBridge {
  readonly #options: ShiplyHostBridgeOptions;
  readonly #leases = new Map<string, Lease>();
  #loop: AbortController | null = null;
  #member: string | null = null;
  #running: Promise<void> = Promise.resolve();
  #connected = false;
  #stopped = false;

  constructor(options: ShiplyHostBridgeOptions) {
    this.#options = options;
  }

  get supported(): boolean {
    return this.#options.devices?.available ?? false;
  }

  /** True while Shiply accepts the polls. */
  connected(): boolean {
    return this.#connected;
  }

  /** Starts or stops the polls after the switch, the link or the signed-in person changed. */
  readonly sync = (): void => {
    const { accounts } = this.#options;
    const member = this.#options.owner();
    const wanted =
      !this.#stopped && this.supported && accounts.store.hostOffer(member) && accounts.hasHostScope(member);
    if (this.#loop && (!wanted || member !== this.#member)) {
      this.#loop.abort();
      this.#loop = null;
    }
    if (!wanted || this.#loop) return;
    const loop = new AbortController();
    this.#loop = loop;
    this.#member = member;
    this.#running = this.#running.then(() => this.#run(member, loop.signal));
  };

  /** At app exit and when the link ends: stops the polls and every recording. */
  stop(): Effect.Effect<void> {
    return Effect.promise(async () => {
      this.#stopped = true;
      this.#loop?.abort();
      this.#loop = null;
      await this.#running;
    });
  }

  async #run(member: string, signal: AbortSignal): Promise<void> {
    const wait = this.#options.wait ?? waitFor;
    let replies: Reply[] = [];
    let failures = 0;
    while (!signal.aborted) {
      if (member !== this.#options.owner()) break;
      try {
        const devices = await this.#offered();
        const sent = replies;
        const response = await this.#options.accounts.call(member, {
          method: "POST",
          path: "/api/v1/host/poll",
          json: {
            host: {
              id: this.#options.accounts.store.hostId,
              name: shiplyLabel(this.#options.computerName(), "Pokebots"),
            },
            devices,
            replies: sent,
          },
          signal,
          timeoutMs: POLL_TIMEOUT_MS,
        });
        replies = [];
        failures = 0;
        this.#setConnected(member, true);
        const answer = parseJson(response);
        const leases = records(answer.leases);
        await this.#keepLeases(member, leases);
        for (const command of records(answer.commands)) {
          if (signal.aborted) break;
          const lease = leases.find((entry) => entry.lease === command.lease);
          replies.push(await this.#command(member, { ...command, task: lease?.task ?? command.task }));
        }
        // A server that answers at once must not make a busy loop.
        if (replies.length === 0) await wait(250, signal);
      } catch {
        if (signal.aborted) break;
        this.#setConnected(member, false);
        failures += 1;
        await wait(Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(failures - 1, 5)), signal);
      }
      if (!this.#options.accounts.linked(member)) break;
    }
    for (const lease of [...this.#leases.values()]) await this.#finish(member, lease);
    this.#setConnected(member, false);
  }

  async #offered() {
    const source = this.#options.devices;
    if (!source) return [];
    const devices = await Effect.runPromise(source.list().pipe(Effect.orElseSucceed(() => [])));
    return devices
      .filter(
        (device) =>
          device.source === "simulator" && device.simulatorModel && /^[A-Za-z0-9_.:-]{1,100}$/u.test(device.id),
      )
      .slice(0, 64)
      .map((device) => ({
        id: device.id,
        name: shiplyLabel(device.name, "Simulator"),
        os: "ios",
        kind: "simulator",
        model: device.simulatorModel,
        osVersion: device.osVersion?.slice(0, 40) ?? null,
        capabilities: ["screen", "tap", "input"],
      }));
  }

  /** Ends each held lease that Shiply no longer names, or whose time is over. */
  async #keepLeases(member: string, named: DynamicRecord[]): Promise<void> {
    for (const lease of [...this.#leases.values()]) {
      const current = named.find((entry) => entry.lease === lease.id);
      if (current && typeof current.until === "number") lease.until = current.until;
      if (current && typeof current.task === "string") lease.task = current.task;
      if (!current || (lease.until > 0 && lease.until < Date.now())) await this.#finish(member, lease);
    }
  }

  async #command(member: string, command: DynamicRecord): Promise<Reply> {
    const id = String(command.id);
    const fail = (error: string): Reply => ({ id, ok: false, error });
    const { device, lease: leaseId, action, deadline } = command;
    if (typeof device !== "string" || typeof leaseId !== "string" || !isDynamicRecord(action)) return fail("invalid");
    if (typeof deadline === "number" && deadline > 0 && deadline < Date.now()) return fail("expired");
    try {
      if (action.type === "stop") {
        const lease = this.#leases.get(leaseId);
        if (lease) await this.#finish(member, lease);
        return { id, ok: true };
      }
      if (action.type === "start") {
        if (this.#leases.has(leaseId)) return { id, ok: true };
        if (this.#busy(device, leaseId)) return fail("busy");
        await this.#start(device, leaseId, typeof command.task === "string" ? command.task : null);
        return { id, ok: true };
      }
      const lease = this.#leases.get(leaseId);
      if (!lease || lease.gone || lease.device !== device) return fail("unavailable");
      if (action.type === "screen") {
        const frame = await this.#frame(lease);
        if (!frame) return fail("unavailable");
        const scaled = this.#options.shrinkFrame?.(frame, FRAME_WIDTH) ?? frame;
        if (scaled.byteLength > 4 * 1024 * 1024) return fail("unavailable");
        lease.sentSize = this.#options.frameSize(scaled);
        return { id, ok: true, data: Buffer.from(scaled).toString("base64") };
      }
      if (this.#options.devices?.personDriving?.(device)) return fail("busy");
      let input: ShiplyInputAction;
      try {
        const frame = lease.frame;
        const size = lease.sentSize ?? (frame ? this.#options.frameSize(frame) : null);
        input = decodeShiplyInputAction(atFractions(action, size));
      } catch {
        return fail("unsupported");
      }
      return (await this.#input(lease, input)) ? { id, ok: true } : fail("unsupported");
    } catch {
      return fail("unavailable");
    }
  }

  #busy(device: string, leaseId: string): boolean {
    if (this.#options.devices?.personDriving?.(device)) return true;
    return [...this.#leases.values()].some((lease) => lease.device === device && lease.id !== leaseId);
  }

  async #start(device: string, leaseId: string, task: string | null): Promise<void> {
    const source = this.#options.devices;
    if (!source) throw new Error("No devices.");
    const waiting = new Set<() => void>();
    const state: Pick<Lease, "frame" | "gone"> = { frame: null, gone: false };
    let lease: Lease | null = null;
    const watch = await Effect.runPromise(
      source.watch(
        device,
        {
          frame: (jpeg) => {
            state.frame = jpeg;
            if (lease) lease.frame = jpeg;
            for (const wake of waiting) wake();
          },
          config: () => undefined,
          ended: () => {
            state.gone = true;
            if (lease) lease.gone = true;
          },
        },
        { automated: true },
      ),
    );
    const recording = await this.#options.record?.(device).catch(() => {
      logger.warn("A Shiply lease could not record the simulator.");
      return null;
    });
    lease = {
      id: leaseId,
      device,
      task,
      watch,
      frame: state.frame,
      sentSize: null,
      waiting,
      recording: recording ?? null,
      until: 0,
      gone: state.gone,
    };
    this.#leases.set(leaseId, lease);
  }

  async #frame(lease: Lease): Promise<Uint8Array | null> {
    if (lease.frame) return lease.frame;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wake = () => {};
    await new Promise<void>((resolve) => {
      wake = resolve;
      lease.waiting.add(wake);
      timer = setTimeout(resolve, FIRST_FRAME_MS);
    });
    clearTimeout(timer);
    lease.waiting.delete(wake);
    return lease.frame;
  }

  async #input(lease: Lease, action: ShiplyInputAction): Promise<boolean> {
    const send = (input: DeviceViewInput) => lease.watch.input(input);
    const touch = (phase: "begin" | "move" | "end", x: number, y: number) =>
      send({ type: "touch", phase, x: clamp(x), y: clamp(y) });
    const drag = async (x: number, y: number, endX: number, endY: number, duration: number) => {
      touch("begin", x, y);
      for (let step = 1; step <= DRAG_STEPS; step += 1) {
        await waitFor(duration / DRAG_STEPS, new AbortController().signal);
        touch("move", x + ((endX - x) * step) / DRAG_STEPS, y + ((endY - y) * step) / DRAG_STEPS);
      }
      touch("end", endX, endY);
    };
    switch (action.type) {
      case "tap":
        touch("begin", action.x, action.y);
        touch("end", action.x, action.y);
        return true;
      case "drag":
        await drag(action.x, action.y, action.endX, action.endY, action.duration);
        return true;
      case "scroll": {
        // The finger moves against the direction of the scroll.
        const distance = Math.min(0.6, action.amount / 1_000);
        const [dx, dy] = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[action.direction];
        await drag(action.x, action.y, action.x + (dx ?? 0) * distance, action.y + (dy ?? 0) * distance, 250);
        return true;
      }
      case "type":
        send({ type: "text", text: action.text });
        return true;
      case "press-key": {
        if (action.modifier === "command") return false;
        const named = KEYS.get(action.key);
        if (named) send({ type: "key", key: named });
        else if (action.key.length === 1)
          send({ type: "text", text: action.modifier === "shift" ? action.key.toUpperCase() : action.key });
        else return false;
        return true;
      }
    }
  }

  async #finish(member: string, lease: Lease): Promise<void> {
    if (!this.#leases.delete(lease.id)) return;
    await Effect.runPromise(lease.watch.stop());
    const recording = lease.recording;
    if (!recording) return;
    try {
      const file = await recording.stop();
      if (!file || !lease.task || !this.#options.accounts.linked(member)) return;
      if ((await stat(file)).size > MAX_REPLAY_UPLOAD_BYTES) {
        logger.warn("A simulator video is too large to upload.");
        return;
      }
      const query = new URLSearchParams({ task: lease.task, lease: lease.id });
      await this.#options.accounts.call(member, {
        method: "POST",
        path: `/api/v1/host/replay?${query.toString()}`,
        body: { type: "video/mp4", bytes: new Uint8Array(await readFile(file)) },
        timeoutMs: 30_000,
      });
    } catch {
      logger.warn("A simulator video could not be uploaded.");
    } finally {
      await recording.discard().catch(() => undefined);
    }
  }

  #setConnected(member: string, connected: boolean): void {
    if (this.#connected === connected) return;
    this.#connected = connected;
    this.#options.onStateChanged?.(member);
  }
}

function atFractions(action: DynamicRecord, size: Lease["sentSize"]): DynamicRecord {
  if (action.type !== "tap" && action.type !== "drag" && action.type !== "scroll") return action;
  if (!size?.width || !size.height) return {};
  const at = (value: unknown, length: number) =>
    typeof value === "number" && Number.isInteger(value) ? clamp(value / Math.max(1, length - 1)) : value;
  const points = { x: at(action.x, size.width), y: at(action.y, size.height) };
  return action.type === "drag"
    ? { ...action, ...points, endX: at(action.endX, size.width), endY: at(action.endY, size.height) }
    : { ...action, ...points };
}

/** Records a booted simulator with `simctl`. SIGINT makes it write a complete file. */
export const recordSimulator: ShiplyRecorder = async (deviceId) => {
  const folder = await mkdtemp(join(tmpdir(), "pokebots-shiply-"));
  const file = join(folder, "replay.mp4");
  const child = spawn("/usr/bin/xcrun", ["simctl", "io", deviceId, "recordVideo", "--codec", "h264", "--force", file], {
    stdio: "ignore",
  });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  return {
    async stop() {
      child.kill("SIGINT");
      const kill = setTimeout(() => child.kill("SIGKILL"), 10_000);
      await exited;
      clearTimeout(kill);
      return (await stat(file).catch(() => null)) ? file : null;
    },
    discard: () => rm(folder, { recursive: true, force: true }),
  };
};

const KEYS: ReadonlyMap<string, DeviceViewKey> = new Map([
  ["enter", "Enter"],
  ["return", "Enter"],
  ["backspace", "Backspace"],
  ["delete", "Backspace"],
  ["tab", "Tab"],
  ["escape", "Escape"],
  ["esc", "Escape"],
  ["left", "ArrowLeft"],
  ["right", "ArrowRight"],
  ["up", "ArrowUp"],
  ["down", "ArrowDown"],
]);

function records(value: unknown): DynamicRecord[] {
  return Array.isArray(value) ? value.filter(isDynamicRecord) : [];
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}
