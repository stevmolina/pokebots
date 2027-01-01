// Run with bun --conditions=browser scripts/room-refresh-e2e.ts.
// Drive the two renderer stores and count calls at their port, with a clock and four quiet hosts.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoot, createSignal, flush } from "solid-js";

// The Node project must not follow imports into renderer JSX.
const renderer = (file: string) =>
  pathToFileURL(resolve(import.meta.dirname, "../src/renderer/src/features/shared-rooms", file)).href;
interface RoomState {
  connected: boolean;
  invitations?: { id: string }[];
}
interface Lists {
  invitations: { id: string }[];
  rooms: { unreadCount: number }[];
}
type HostEvent = { type: "shared-rooms-changed" } | { type: "channels-changed"; channelId: string };

const [active, select] = createSignal("local");
const [account, signIn] = createSignal("first");
const [enabled, enable] = createSignal(true);
const [supported, support] = createSignal(true);
const [sequence, reconnect] = createSignal(1);
const [owner, own] = createSignal(true);
const servers = () =>
  ["local", "work", "home", "other"].map((id) => ({
    id,
    kind: id === "local" ? "local" : "remote",
    state: "online",
    role: id === "work" && !owner() ? "member" : "owner",
    connectionSequence: id === "work" ? sequence() : 1,
    compatibility: { capabilities: ["shared-rooms-v1", "channel-chats-v1"] },
  }));
const machineOptions = { servers, enabled, activeServerId: active, accountId: account };
const {
  createMachineRooms,
}: {
  createMachineRooms(options: typeof machineOptions): {
    entry(id: string): Lists | undefined;
    markRead(rooms: { serverId: string; channelId: string }[]): Promise<void>;
  };
} = await import(renderer("all-machines-rooms-store.ts"));
const {
  createSharedRoomsStore,
}: {
  createSharedRoomsStore(options: typeof liveOptions): { state: Pick<Lists, "invitations">; refresh(): Promise<void> };
} = await import(renderer("shared-rooms-store.ts"));

const calls: string[] = [];
let invitations: { id: string }[] = [];
let unread = 0;
let receive: ((input: { serverId: string; event: HostEvent }) => void) | undefined;
let held: { id: string; answer: Promise<RoomState> } | undefined;
function hold(id: string) {
  let release: () => void = () => {};
  const answer = new Promise<RoomState>((resolve) => {
    release = () => resolve({ connected: true, invitations: [{ id: "stale" }] });
  });
  held = { id, answer };
  return release;
}
async function execute(request: { kind: string }, id = active()): Promise<RoomState> {
  calls.push(`${request.kind}:${id}`);
  if (held?.id === id) {
    const { answer } = held;
    held = undefined;
    return answer;
  }
  return { connected: true, invitations };
}
const liveOptions = {
  env: { execute, activeServerId: active },
  supported,
  scopeKey: () => `${account()}:${active()}`,
  reload: async () => {},
};
const agent = {
  onScopedEvent(listener: NonNullable<typeof receive>) {
    receive = listener;
    return () => {
      receive = undefined;
    };
  },
  async readChannel() {
    return { throughSequence: 4 };
  },
  async channelCommand(command: { type: string; throughSequence: number }) {
    if (command.type === "read" && command.throughSequence === 4) unread = 0;
  },
  async listChannels(id: string) {
    calls.push(`channels:${id}`);
    return [{ id: "room", room: {}, unreadCount: unread }];
  },
};

let focused = true;
const page = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => focused });
let now = 0;
let next = 0;
const timers = new Map<number, { run: () => void; due: number; interval: number }>();
function timer(run: () => void, delay: number, interval = 0) {
  timers.set(++next, { run, due: now + delay, interval });
  return next;
}
const browser = Object.assign(new EventTarget(), {
  pokebots: { agent, sharedRooms: { execute } },
  setInterval: (run: () => void, ms: number) => timer(run, ms, ms),
  setTimeout: (run: () => void, ms: number) => timer(run, ms),
  clearInterval: (id: number) => timers.delete(id),
  clearTimeout: (id: number) => timers.delete(id),
});
Object.assign(globalThis, { window: browser, document: page });
async function settle() {
  flush();
  await new Promise<void>((done) => setImmediate(done));
  flush();
}
async function advance(ms: number) {
  const end = now + ms;
  for (;;) {
    const first = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
    if (!first || first[1].due > end) break;
    const [id, task] = first;
    now = task.due;
    if (task.interval) task.due += task.interval;
    else timers.delete(id);
    task.run();
    await settle();
  }
  now = end;
}
const { machines, live, dispose } = createRoot((dispose) => ({
  machines: createMachineRooms(machineOptions),
  live: createSharedRoomsStore(liveOptions),
  dispose,
}));
const event = (event: HostEvent) => receive?.({ serverId: "work", event });
const changed = () => event({ type: "shared-rooms-changed" });
const before = 90 * (4 + 4 + 1);
async function quiet() {
  calls.length = 0;
  await advance(30 * 60_000);
  return {
    active: calls.filter((call) => call === "state:local").length,
    channels: calls.filter((call) => call.startsWith("channels:")).length,
    total: calls.length,
    saved: before - calls.length,
  };
}

try {
  await settle();
  assert.ok(receive);
  assert.equal(machines.entry("work")?.rooms.length, 1);
  const foreground = await quiet();
  assert.deepEqual(foreground, { active: 90, channels: 90, total: 270, saved: 540 });
  assert.ok(!calls.includes("channels:local"));
  focused = false;
  browser.dispatchEvent(new Event("blur"));
  const background = await quiet();
  assert.deepEqual(background, { active: 6, channels: 18, total: 42, saved: 768 });
  calls.length = 0;
  focused = true;
  browser.dispatchEvent(new Event("focus"));
  await settle();
  assert.equal(calls.length, 7);
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal((await quiet()).total, 0);
  invitations = [{ id: "invite" }];
  changed();
  await settle();
  assert.equal(machines.entry("work")?.invitations[0]?.id, "invite");
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.equal(live.state.invitations[0]?.id, "invite");

  unread = 2;
  calls.length = 0;
  for (let i = 0; i < 10; i++) event({ type: "channels-changed", channelId: "room" });
  await advance(2_000);
  assert.deepEqual(calls, ["channels:work"]);
  assert.equal(machines.entry("work")?.rooms[0]?.unreadCount, 2);

  calls.length = 0;
  await machines.markRead([{ serverId: "work", channelId: "room" }]);
  await settle();
  assert.equal(machines.entry("work")?.rooms[0]?.unreadCount, 0);
  assert.deepEqual(calls, ["channels:work"]);

  const delayed = hold("work");
  changed();
  const delayedActive = hold("local");
  const delayedRead = live.refresh();
  calls.length = 0;
  await advance(60_000);
  assert.ok(!calls.includes("state:work") && !calls.includes("state:local"));
  assert.ok(calls.includes("channels:work"), "slow invitations must not block unread counts");
  delayed();
  delayedActive();
  await delayedRead;
  await settle();
  const old = hold("work");
  changed();
  invitations = [];
  own(false);
  await settle();
  assert.equal(machines.entry("work"), undefined);
  own(true);
  await settle();
  old();
  await settle();
  assert.equal(machines.entry("work")?.invitations.length, 0);
  unread = 1;
  reconnect(2);
  await settle();
  assert.equal(machines.entry("work")?.rooms[0]?.unreadCount, 1);

  const late = hold("local");
  const pending = live.refresh();
  support(false);
  await settle();
  late();
  await pending;
  await settle();
  assert.equal(live.state.invitations.length, 0);
  support(true);
  await settle();
  const earlier = hold("local");
  const slow = live.refresh();
  await live.refresh();
  earlier();
  await slow;
  await settle();
  assert.equal(live.state.invitations.length, 0, "an older poll cannot replace a newer reply");
  select("work");
  await settle();
  assert.ok(machines.entry("local"));
  calls.length = 0;
  changed();
  await settle();
  assert.equal(calls.length, 0, "the live controller handles events on the open server");
  const prior = hold("home");
  receive({ serverId: "home", event: { type: "shared-rooms-changed" } });
  signIn("second");
  await settle();
  prior();
  await settle();
  assert.equal(machines.entry("home")?.invitations.length, 0);
  enable(false);
  await settle();
  assert.equal(machines.entry("home"), undefined);
  dispose();
  assert.equal(timers.size, 0);
  assert.equal(receive, undefined);
  const output = resolve(import.meta.dirname, "../.openbot-build/room-refresh-e2e");
  await mkdir(output, { recursive: true });
  const report = { minutes: 30, before, foreground, background };
  await writeFile(resolve(output, "report.json"), JSON.stringify(report, null, 2));
} catch (error) {
  dispose();
  throw error;
}
