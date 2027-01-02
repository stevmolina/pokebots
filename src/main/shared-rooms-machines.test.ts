// Adding your own bots to a shared room: the real SharedRoomsService, ChannelService, bridge, SQLite and
// Rooms client. The Rooms service is the fixture of the E2E check, or a real one: set ROOMS_CHECKOUT and
// ROOMS_PYTHON. No agent or provider runs. All people and bots are sample data.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentSummary } from "@pokebots/contracts/ipc";
import type { SharedRoomGuests, SharedRoomsRequest } from "@pokebots/contracts/shared-rooms";
import { storedSharedRoom } from "@pokebots/contracts/shared-rooms-stored";
import { Effect } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRoomsApiFixture } from "../../scripts/rooms-api-fixture";
import { ChannelImages } from "../backend/channel-images";
import { ChannelService } from "../backend/channel-service";
import { runCauseEffect } from "../backend/effect-boundary";
import { MailboxStore } from "../backend/mailbox-store";
import { PokebotsDatabase } from "../backend/pokebots-database";
import { ChannelBridgeService } from "./channel-bridge-service";
import { RoomsService } from "./rooms-service";
import { SharedRoomsService } from "./shared-rooms-service";

const NAMES = ["ana", "bea", ...Array.from({ length: 12 }, (_, index) => `p${index + 1}`)];
const real = Boolean(process.env.ROOMS_CHECKOUT && process.env.ROOMS_PYTHON);

let root = "";
let origin = "http://rooms.test";
let fetcher: (url: string, init?: RequestInit) => Promise<Response>;
let child: ReturnType<typeof spawn> | undefined;
const closers: (() => Promise<void>)[] = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "rooms-machines-"));
  if (!real) {
    const fixture = createRoomsApiFixture({
      features: true,
      people: Object.fromEntries(
        NAMES.map((name) => [`token-${name}`, { id: `user-${name}`, name, tag: "", email: `${name}@example.com` }]),
      ),
    });
    fetcher = (url, init) => fixture.handle(new Request(url, init));
    return;
  }
  const people = Object.fromEntries(
    NAMES.map((name) => [`token-${name}`, [`user-${name}`, `${name}@example.com`, name]]),
  );
  child = spawn(
    String(process.env.ROOMS_PYTHON),
    [resolve(__dirname, "../../scripts/rooms-fixture.py"), join(root, "rooms.db"), JSON.stringify(people)],
    {
      env: { PATH: process.env.PATH ?? "", PYTHONPATH: process.env.ROOMS_CHECKOUT, PYTHONDONTWRITEBYTECODE: "1" },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  origin = await new Promise<string>((done, fail) => {
    child?.stdout?.once("data", (data) => done(new URL(String(data).trim()).origin));
    child?.once("exit", () => fail(new Error("Rooms did not start")));
  });
  fetcher = fetch;
}, 120_000);
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});
afterAll(async () => {
  child?.kill();
  await rm(root, { recursive: true, force: true });
});

function agent(dir: string, id: string, name: string): AgentSummary {
  return {
    id,
    name,
    title: "",
    description: "",
    notifications: false,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: null,
    workspacePath: join(dir, "agents", id),
    preview: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
  };
}

let machines = 0;
/** One Pokebots host of a person, with its own database and bots. */
async function openHost(person: string, bots: [string, string][]) {
  const machine = `${person}-machine-${++machines}`;
  const dir = join(root, machine);
  const database = new PokebotsDatabase(dir);
  await Effect.runPromise(database.initialize());
  const summaries = bots.map(([id, name]) => agent(dir, id, name));
  const mailbox = new MailboxStore(dir, join(dir, "shared"), database);
  const channels = new ChannelService(database, mailbox, new ChannelImages(join(dir, "images")), {
    agents: () => summaries,
    generate: () => Effect.succeed('{"agentIds":[]}'),
    schedule: () => {},
    interrupt: () => Effect.void,
    busy: () => true,
    changed: () => {},
    error: () => {},
  });
  const rooms = new RoomsService(
    { accessToken: () => Effect.succeed(`token-${person}`), refreshAccessToken: () => Effect.succeed(null) },
    `${origin}/api/v1`,
    fetcher,
  );
  const call: RoomsService["call"] = (input) => rooms.call(input);
  const bridge = new ChannelBridgeService({
    rooms: { call },
    channels,
    serverName: () => machine,
    agentName: (id) => summaries.find((item) => item.id === id)?.name ?? null,
    timing: { scanDelay: 30, retry: 200, busy: 200 },
  });
  const shared = new SharedRoomsService({
    rooms: { call, file: (input) => rooms.file(input) },
    channels,
    mailbox,
    agents: () => summaries,
    privateRoots: () => [dir],
    bridge,
    notify: () => {},
    timing: { invitations: 60_000, cache: 0 },
  });
  await Effect.runPromise(bridge.start());
  await Effect.runPromise(shared.start());
  const owner = { id: `member-${person}`, name: person };
  closers.push(async () => {
    await Effect.runPromise(shared.stop());
    await Effect.runPromise(bridge.stop());
    await Effect.runPromise(channels.stop());
    database.close();
  });
  return {
    run: (request: SharedRoomsRequest) => runCauseEffect(shared.execute(request, owner)),
    /** The bot members of the local chat. */
    members: (channelId: string) => channels.store.get(channelId).members.map((member) => member.agentId),
    settings: (channelId: string) => storedSharedRoom(channels.store.get(channelId))?.settings,
    /** The person of this host writes in the chat. */
    say: (channelId: string, text: string) =>
      runCauseEffect(
        channels.command(
          {
            type: "send",
            operationId: randomUUID(),
            channelId,
            text,
            recipientAgentId: null,
            replyToMessageId: null,
            attachmentDraftIds: [],
          },
          owner,
        ),
      ),
    /** The bots of this host that got a task. They stay queued: every bot reads as busy. */
    started: (channelId: string) => channels.store.tasks(channelId).map((task) => task.ownerAgentId),
    /** How many messages of the room the chat shows. */
    received: (channelId: string, text: string) =>
      channels.store.messages(channelId, undefined, 50).filter((entry) => entry.message.text.includes(text)).length,
    summaries,
  };
}
type Host = Awaited<ReturnType<typeof openHost>>;

interface RoomReply {
  members: { id: string; bots?: { id?: string; name: string; open: boolean }[] }[];
}

async function api(
  person: string,
  path: string,
  body?: { bots: { id: string; name: string; open: boolean }[] },
): Promise<RoomReply> {
  const reply = await fetcher(`${origin}/api/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer token-${person}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return await reply.json();
}

/** The bots that the Rooms service lists for a person, as a member of the room sees them. */
async function listed(roomId: string, person: string): Promise<string[]> {
  const json = await api(person, `/rooms/${roomId}`);
  return (json.members.find((member) => member.id === `user-${person}`)?.bots ?? [])
    .map((bot) => bot.id ?? bot.name)
    .sort();
}
const listedSoon = (roomId: string, person: string, ids: string[]) =>
  vi.waitFor(async () => expect(await listed(roomId, person)).toEqual([...ids].sort()), {
    timeout: 8_000,
    interval: 100,
  });

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("The host gave no value.");
  return value;
}

let rooms = 0;
/** A new room with an invite link. The real service limits the rooms of one person in an hour. */
async function newRoom() {
  const host = await openHost(rooms++ % 2 ? "bea" : "ana", [["owner-bot", "Host"]]);
  const made = await host.run({
    kind: "create",
    name: "Launch",
    people: [],
    agentIds: ["owner-bot"],
    guests: "answer",
  });
  const { link } = await host.run({ kind: "link", channelId: required(made.channelId) });
  return { roomId: required(made.room?.roomId), link: required(link) };
}
const join_ = async (host: Host, link: string, agentIds: string[], guests: SharedRoomGuests = "answer") =>
  required((await host.run({ kind: "join", link, agentIds, guests })).channelId);

const BOTS: [string, string][] = [
  ["pc-designer", "Designer"],
  ["pc-coder", "Coder"],
];

describe("a chosen bot reaches a room that already has a chat", () => {
  it("adds it when the first join had none", async () => {
    const { roomId, link } = await newRoom();
    const host = await openHost("p1", BOTS);
    const channelId = await join_(host, link, []);
    expect(await join_(host, link, ["pc-coder"])).toBe(channelId);
    expect(host.members(channelId)).toEqual(["pc-coder"]);
    await listedSoon(roomId, "p1", ["pc-coder"]);
  });

  it("adds a second bot through 'open' and keeps the settings and the first bot", async () => {
    const { roomId, link } = await newRoom();
    const host = await openHost("p2", BOTS);
    const channelId = await join_(host, link, ["pc-designer"]);
    await host.run({ kind: "settings", channelId, settings: { guests: "off", botGuests: { "pc-designer": "work" } } });
    await host.run({ kind: "open", roomId, agentIds: ["pc-coder"], guests: "answer" });
    expect(host.members(channelId)).toEqual(["pc-designer", "pc-coder"]);
    expect(host.settings(channelId)).toMatchObject({ guests: "off", botGuests: { "pc-designer": "work" } });
    await listedSoon(roomId, "p2", ["pc-designer", "pc-coder"]);
  });

  it("drops no bot when two adds run together", async () => {
    const { roomId, link } = await newRoom();
    const host = await openHost("p3", BOTS);
    const channelId = await join_(host, link, []);
    await Promise.all(
      ["pc-designer", "pc-coder"].map((id) => host.run({ kind: "open", roomId, agentIds: [id], guests: "answer" })),
    );
    expect(host.members(channelId).sort()).toEqual(["pc-coder", "pc-designer"]);
  });

  it("closes a new bot to others when the person asks for that", async () => {
    const { roomId, link } = await newRoom();
    const host = await openHost("p4", BOTS);
    const channelId = await join_(host, link, ["pc-designer"]);
    await host.run({ kind: "open", roomId, agentIds: ["pc-coder"], guests: "off" });
    expect(host.settings(channelId)).toMatchObject({ guests: "answer", botGuests: { "pc-coder": "off" } });
  });

  it("refuses a bot of another server", async () => {
    const { roomId, link } = await newRoom();
    const host = await openHost("p5", BOTS);
    await join_(host, link, []);
    await expect(
      host.run({ kind: "open", roomId, agentIds: ["bot-of-another-machine"], guests: "answer" }),
    ).rejects.toThrow();
  });

  it("lists two bots with one name", async () => {
    const { roomId, link } = await newRoom();
    const host = await openHost("p6", [
      ["pc-a", "Coder"],
      ["pc-b", "coder"],
    ]);
    await join_(host, link, ["pc-a", "pc-b"]);
    await listedSoon(roomId, "p6", ["pc-a", "pc-b"]);
  });
});

describe("two machines of one account", () => {
  const PC: [string, string][] = [["pc-coder", "Coder"]];
  const MAC: [string, string][] = [["mac-designer", "Designer"]];

  it("keeps the bots of both machines in the list", async () => {
    const { roomId, link } = await newRoom();
    const pc = await openHost("p7", PC);
    const mac = await openHost("p7", MAC);
    await join_(pc, link, ["pc-coder"]);
    await join_(mac, link, ["mac-designer"]);
    await listedSoon(roomId, "p7", ["pc-coder", "mac-designer"]);
  });

  it("puts its bots back after a host with an older version replaced the list", async () => {
    const { roomId, link } = await newRoom();
    const pc = await openHost("p8", PC);
    await join_(pc, link, ["pc-coder"]);
    await listedSoon(roomId, "p8", ["pc-coder"]);
    // What a released host sends: only its own bots.
    await api("p8", `/rooms/${roomId}/bots`, { bots: [{ id: "old-bot", name: "Old", open: true }] });
    await listedSoon(roomId, "p8", ["pc-coder", "old-bot"]);
  });

  it("removes only its own bot, and does not bring back what the other machine removed", async () => {
    const { roomId, link } = await newRoom();
    const pc = await openHost("p9", [...PC, ["pc-writer", "Scribe"]]);
    const mac = await openHost("p9", MAC);
    const onPc = await join_(pc, link, ["pc-coder", "pc-writer"]);
    await join_(mac, link, ["mac-designer"]);
    await listedSoon(roomId, "p9", ["pc-coder", "pc-writer", "mac-designer"]);
    // The bot is deleted on its machine: the host no longer knows its id.
    pc.summaries.splice(1, 1);
    await pc.run({ kind: "settings", channelId: onPc, settings: { together: false } });
    await listedSoon(roomId, "p9", ["pc-coder", "mac-designer"]);
  });

  it("starts only the bot of the machine that a mention names", async () => {
    const { roomId, link } = await newRoom();
    const pc = await openHost("p10", PC);
    const mac = await openHost("p10", MAC);
    const onPc = await join_(pc, link, ["pc-coder"]);
    const onMac = await join_(mac, link, ["mac-designer"]);
    await listedSoon(roomId, "p10", ["pc-coder", "mac-designer"]);
    // Each host reads the full list after the other one wrote it.
    await pc.run({ kind: "people", channelId: onPc });
    await mac.run({ kind: "people", channelId: onMac });
    await pc.say(onPc, "@Designer draw the hero");
    await vi.waitFor(() => expect(mac.started(onMac)).toEqual(["mac-designer"]), { timeout: 8_000 });
    expect(pc.started(onPc)).toEqual([]);
  });

  it("starts only the bot of this machine when both machines have one with that name", async () => {
    const { roomId, link } = await newRoom();
    const pc = await openHost("p11", [["pc-chief", "Chief"]]);
    const mac = await openHost("p11", [["mac-chief", "Chief"]]);
    const onPc = await join_(pc, link, ["pc-chief"]);
    const onMac = await join_(mac, link, ["mac-chief"]);
    await listedSoon(roomId, "p11", ["pc-chief", "mac-chief"]);
    await pc.run({ kind: "people", channelId: onPc });
    await mac.run({ kind: "people", channelId: onMac });
    await pc.say(onPc, "@Chief plan the week");
    await vi.waitFor(() => expect(mac.received(onMac, "plan the week")).toBe(1), { timeout: 8_000 });
    expect(pc.started(onPc)).toEqual(["pc-chief"]);
    expect(mac.started(onMac)).toEqual([]);
  });

  it("says so when the room has no place for another bot, and does not drop it in silence", async () => {
    const { roomId, link } = await newRoom();
    const many = Array.from({ length: 24 }, (_, index): [string, string] => [`pc-${index}`, `Worker ${index}`]);
    const pc = await openHost("p12", many);
    const mac = await openHost("p12", MAC);
    await join_(
      pc,
      link,
      many.map(([id]) => id),
    );
    await listedSoon(
      roomId,
      "p12",
      many.map(([id]) => id),
    );
    const onMac = await join_(mac, link, []);
    await expect(mac.run({ kind: "open", roomId, agentIds: ["mac-designer"], guests: "answer" })).rejects.toThrow(
      "at most 24",
    );
    expect(mac.members(onMac)).toEqual([]);
  });
});
