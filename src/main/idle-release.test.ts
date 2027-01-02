import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IdleRelease,
  type IdleReleaseWork,
  type IdleState,
  RELEASE_SETTLE_MS,
  WORK_HOLD_LIMIT_MS,
  watchPower,
} from "./idle-release";

const NOTHING: IdleReleaseWork = { tasks: [], live: [], recent: [] };

interface Computer {
  onBattery: boolean;
  idle: IdleState;
  keepsAwake: boolean;
  work: IdleReleaseWork;
  connected: boolean;
  blockers: Set<number>;
  releases: number;
  restores: number;
}

/** A computer with a power source, a user, work and connections. */
function computer() {
  const state: Computer = {
    onBattery: true,
    idle: "locked",
    keepsAwake: false,
    work: NOTHING,
    connected: true,
    blockers: new Set<number>(),
    releases: 0,
    restores: 0,
  };
  let nextBlocker = 0;
  const idleRelease = new IdleRelease({
    onBattery: () => state.onBattery,
    idleState: () => state.idle,
    keepsAwake: () => state.keepsAwake,
    work: async () => state.work,
    release: async () => {
      state.releases += 1;
      state.connected = false;
    },
    restore: async () => {
      state.restores += 1;
      state.connected = true;
    },
    startBlocker: () => {
      nextBlocker += 1;
      state.blockers.add(nextBlocker);
      return nextBlocker;
    },
    stopBlocker: (id) => void state.blockers.delete(id),
    log: () => undefined,
  });
  return { state, idleRelease };
}

const settle = () => vi.advanceTimersByTimeAsync(RELEASE_SETTLE_MS + 30_000);

describe("IdleRelease", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each<IdleState>(["locked", "idle"])(
    "releases on battery when the computer is %s and nothing runs",
    async (idle) => {
      const { state, idleRelease } = computer();
      state.idle = idle;
      idleRelease.start();
      await vi.advanceTimersByTimeAsync(RELEASE_SETTLE_MS - 15_000);
      expect(state.connected).toBe(true);
      await settle();
      expect(state.connected).toBe(false);
      expect(state.blockers.size).toBe(0);
    },
  );

  it.each([
    ["on the power adapter", { onBattery: false }],
    ["while the user works", { idle: "active" as const }],
    ["when the idle state is unknown", { idle: "unknown" as const }],
    ["when the user keeps the computer awake on battery", { keepsAwake: true }],
    ["while a turn runs", { work: { ...NOTHING, tasks: ["agent-turn"] } }],
    ["during a call", { work: { ...NOTHING, live: ["call"] } }],
    ["during a file transfer", { work: { ...NOTHING, live: ["file-transfer"] } }],
    ["during remote desktop", { work: { ...NOTHING, live: ["remote-desktop"] } }],
    ["while a request waits for its answer", { work: { ...NOTHING, recent: ["request"] } }],
    ["just after a device was used", { work: { ...NOTHING, recent: ["device-use"] } }],
  ])("keeps the connections %s", async (_name, change) => {
    const { state, idleRelease } = computer();
    Object.assign(state, change);
    idleRelease.start();
    await settle();
    expect(state.releases).toBe(0);
  });

  it.each([
    ["the power adapter is connected", { onBattery: false }],
    ["the user comes back", { idle: "active" as const }],
    ["the user turns keep-awake on", { keepsAwake: true }],
    ["a turn starts", { work: { ...NOTHING, tasks: ["routine-run"] } }],
    ["a call starts", { work: { ...NOTHING, live: ["call"] } }],
  ])("connects again once when %s", async (_name, change) => {
    const { state, idleRelease } = computer();
    idleRelease.start();
    await settle();
    expect(state.connected).toBe(false);
    Object.assign(state, change);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(state.connected).toBe(true);
    expect(state.restores).toBe(1);
  });

  it("does not switch back and forth while nothing changes", async () => {
    const { state, idleRelease } = computer();
    idleRelease.start();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(state.restores).toBe(0);
    expect(state.connected).toBe(false);
  });

  it("closes a connection that opened again after the release", async () => {
    const { state, idleRelease } = computer();
    idleRelease.start();
    await settle();
    state.connected = true;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(state.connected).toBe(false);
  });

  it("does not close a connection while a new request on it waits", async () => {
    const { state, idleRelease } = computer();
    idleRelease.start();
    await settle();
    state.connected = true;
    state.work = { ...NOTHING, recent: ["request"] };
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.connected).toBe(true);
  });

  it("waits a minute after work ends, so that the last events arrive", async () => {
    const { state, idleRelease } = computer();
    state.work = { ...NOTHING, tasks: ["agent-turn"] };
    idleRelease.start();
    await settle();
    expect(state.blockers.size).toBe(1);
    state.work = NOTHING;
    await vi.advanceTimersByTimeAsync(RELEASE_SETTLE_MS - 1_000);
    expect(state.connected).toBe(true);
    expect(state.blockers.size).toBe(0);
    await settle();
    expect(state.connected).toBe(false);
  });

  it("holds one blocker while work runs on battery, also while the user works", async () => {
    const { state, idleRelease } = computer();
    state.idle = "active";
    state.work = { ...NOTHING, tasks: ["agent-turn"] };
    idleRelease.start();
    await vi.advanceTimersByTimeAsync(3 * WORK_HOLD_LIMIT_MS);
    expect(state.blockers.size).toBe(1);
    state.onBattery = false;
    await settle();
    expect(state.blockers.size).toBe(0);
  });

  it("lets a turn that never ends hold the computer only for the time limit", async () => {
    const { state, idleRelease } = computer();
    state.work = { ...NOTHING, tasks: ["agent-turn"] };
    idleRelease.start();
    await vi.advanceTimersByTimeAsync(WORK_HOLD_LIMIT_MS - 30_000);
    expect(state.blockers.size).toBe(1);
    expect(state.connected).toBe(true);
    await settle();
    expect(state.blockers.size).toBe(0);
    expect(state.connected).toBe(false);
    await vi.advanceTimersByTimeAsync(WORK_HOLD_LIMIT_MS);
    expect(state.blockers.size).toBe(0);
    expect(state.restores).toBe(0);
  });

  it("never closes the connection of a call, also after the time limit", async () => {
    const { state, idleRelease } = computer();
    state.work = { ...NOTHING, live: ["call"] };
    idleRelease.start();
    await vi.advanceTimersByTimeAsync(2 * WORK_HOLD_LIMIT_MS);
    expect(state.blockers.size).toBe(0);
    expect(state.releases).toBe(0);
  });

  it("connects nothing between suspend and resume, then connects again on resume", async () => {
    const { state, idleRelease } = computer();
    idleRelease.start();
    await settle();
    idleRelease.suspend();
    // A dark wake: timers run, and a routine starts.
    state.work = { ...NOTHING, tasks: ["routine-run"] };
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(state.restores).toBe(0);
    state.work = NOTHING;
    await idleRelease.resume();
    expect(state.connected).toBe(true);
    // Still locked and on battery: it lets go again, but not at once.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state.connected).toBe(true);
    await settle();
    expect(state.connected).toBe(false);
  });

  it("connects again when a user is there and no resume event came", async () => {
    const { state, idleRelease } = computer();
    idleRelease.start();
    await settle();
    idleRelease.suspend();
    state.idle = "active";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(state.connected).toBe(true);
  });

  it("follows the power events, and stops with no blocker and no listener", async () => {
    const { state, idleRelease } = computer();
    const power = new EventEmitter();
    const stop = watchPower(idleRelease, power);
    await settle();
    expect(state.connected).toBe(false);
    power.emit("unlock-screen");
    await vi.advanceTimersByTimeAsync(0);
    expect(state.connected).toBe(true);
    await settle();
    expect(state.connected).toBe(false);
    state.onBattery = false;
    power.emit("on-ac");
    await vi.advanceTimersByTimeAsync(0);
    expect(state.connected).toBe(true);
    state.onBattery = true;
    state.work = { ...NOTHING, tasks: ["agent-turn"] };
    power.emit("on-battery");
    await vi.advanceTimersByTimeAsync(0);
    expect(state.blockers.size).toBe(1);
    await stop();
    expect(state.blockers.size).toBe(0);
    expect(power.eventNames()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
