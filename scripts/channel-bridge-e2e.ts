// Checks bridged channels end to end on the real SQLite, the real channel service, the real Rooms
// client and the real bridge, with a local fixture of the Rooms REST API (v1) between two hosts.
// No agent, provider, account or network is started.
//
// Two hosts, "Personal VPS" (A) and "Resorsi VPS" (B), each with its own temporary profile and Rooms
// sign-in. A links a channel to a new room and makes an invite link; B joins the room into a new
// channel with one agent. A person's message on A shows on B with its sender and origin server, and
// starts work there; an agent's answer on B shows on A as an agent with B's name and starts no work;
// a mention of an agent here starts its work. No message comes back to the room it came from (no
// echo), and the fixture keeps the Rooms loop cap: the agent posts that it refuses pause the link.
// After a restart, nothing is posted or shown twice. Unlink stops both directions and the other
// server drops the server that left. The Team API codec carries `bridge` only with channel-bridge-v1.
//
// Run: bun scripts/channel-bridge-e2e.ts
// Writes .openbot-build/channel-bridge-e2e/report.json and exits non-zero on a failure.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bridgedAuthorOrigin, storedBridge } from "@pokebots/contracts/channel-bridge";
import type { AgentSummary, ChannelMessage, ChannelTask } from "@pokebots/contracts/ipc";
import { CHANNEL_BRIDGE_CODECS, CHANNEL_BRIDGE_ROUTE } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import { CHANNEL_ROUTES } from "@pokebots/contracts/team-protocol/channels-v1";
import { teamSideRouteCodec } from "@pokebots/contracts/team-protocol/side-routes";
import { Effect, Exit, Schema } from "effect";
import { ChannelImages } from "../src/backend/channel-images";
import { ChannelService } from "../src/backend/channel-service";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { ChannelBridgeService } from "../src/main/channel-bridge-service";
import { RoomsService } from "../src/main/rooms-service";

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-bridge-e2e");
const WAIT_MS = 15_000;
const LOOP_CAP = 4;

interface Report {
  checks: string[];
  room: Array<{ id: number; kind: string; author: string; body: string }>;
  channelA: Array<Pick<ChannelMessage, "author"> & { text: string }>;
  channelB: Array<Pick<ChannelMessage, "author"> & { text: string }>;
  passed: boolean;
  failure?: string;
}
const report: Report = { checks: [], room: [], channelA: [], channelB: [], passed: false };
const check = (name: string, ok: boolean, detail?: unknown) => {
  assert.ok(ok, `${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
  report.checks.push(name);
  process.stdout.write(`ok  ${name}\n`);
};

/* ---------------------------------------------------------------------------------------------
 * A fixture of the Rooms REST API v1: people by bearer token, rooms, invites, messages with ids in
 * one sequence, `?agent=` posts that count toward the loop cap, a person's post that resets it, and
 * a person's wait that returns every message after `since`.
 * ------------------------------------------------------------------------------------------- */
interface FixtureMessage {
  id: number;
  room: string;
  thread: null;
  author: string;
  kind: "human" | "agent" | "system";
  body: string;
  mentions: string[];
  at: string;
  agent: string | null;
}
const people: Record<string, { id: string; name: string; tag: string }> = {
  "token-a": { id: "user-a", name: "Steven", tag: "aaaa" },
  "token-b": { id: "user-b", name: "Vic", tag: "bbbb" },
};
const rooms = new Map<
  string,
  { id: string; name: string; notice: string; owner: string; members: Set<string>; paused: boolean; streak: number }
>();
const invites = new Map<string, string>();
const messages: FixtureMessage[] = [];
let nextMessage = 1;
const waiters = new Set<() => void>();

function summary(room: NonNullable<ReturnType<typeof rooms.get>>, userId: string) {
  return {
    id: room.id,
    name: room.name,
    notice: room.notice,
    paused: room.paused,
    role: room.owner === userId ? "owner" : "member",
  };
}

/** The JSON fields that the fixture reads from a request. */
const decodeBody = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    notice: Schema.optionalKey(Schema.NullOr(Schema.String)),
    invite: Schema.optionalKey(Schema.String),
    body: Schema.optionalKey(Schema.String),
    uses: Schema.optionalKey(Schema.Number),
    expires_hours: Schema.optionalKey(Schema.Number),
  }),
);

const fixture = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer /u, "");
    const person = people[token];
    if (!person) return Response.json({ error: { code: "unauthorized" } }, { status: 401 });
    const path = url.pathname.replace(/^\/api\/v1/u, "");
    const body = request.method === "POST" ? decodeBody(await request.json().catch(() => ({}))) : {};
    if (path === "/rooms" && request.method === "GET")
      return Response.json({
        rooms: [...rooms.values()]
          .filter((room) => room.members.has(person.id))
          .map((room) => summary(room, person.id)),
      });
    if (path === "/rooms" && request.method === "POST") {
      const id = `r_${rooms.size + 1}`;
      const room = {
        id,
        name: String(body.name),
        notice: String(body.notice ?? ""),
        owner: person.id,
        members: new Set([person.id]),
        paused: false,
        streak: 0,
      };
      rooms.set(id, room);
      return Response.json({ room: summary(room, person.id) });
    }
    if (path === "/join") {
      const roomId = invites.get(String(body.invite).split("/").at(-1) ?? "");
      const room = roomId ? rooms.get(roomId) : undefined;
      if (!room) return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
      room.members.add(person.id);
      return Response.json({ room: summary(room, person.id), memory: null });
    }
    const match = /^\/rooms\/([^/]+)(\/.*)?$/u.exec(path);
    const room = match?.[1] ? rooms.get(match[1]) : undefined;
    if (!room?.members.has(person.id)) return Response.json({ error: { code: "not_found" } }, { status: 404 });
    const rest = match?.[2] ?? "";
    if (rest === "") return Response.json({ room: summary(room, person.id), members: [], agents: [] });
    if (rest === "/invite") {
      if (room.owner !== person.id) return Response.json({ error: { code: "forbidden" } }, { status: 403 });
      const invite = `invite-${invites.size + 1}`;
      invites.set(invite, room.id);
      return Response.json({ invite: `https://rooms.example/join/${invite}`, uses: body.uses, expires_at: null });
    }
    const since = Number(url.searchParams.get("since") ?? "0");
    const after = () => messages.filter((message) => message.room === room.id && message.id > since).slice(0, 50);
    const shown = (list: FixtureMessage[]) => list.map(({ agent: _agent, ...message }) => message);
    if (rest === "/messages" && request.method === "GET")
      return Response.json({ room: summary(room, person.id), messages: shown(after()) });
    if (rest === "/messages" && request.method === "POST") {
      const agent = url.searchParams.get("agent");
      if (agent) {
        if (room.paused) return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
        if (room.streak + 1 > LOOP_CAP) {
          room.paused = true;
          return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
        }
        room.streak += 1;
      } else room.streak = 0;
      const message: FixtureMessage = {
        id: nextMessage++,
        room: room.id,
        thread: null,
        author: agent ? `${agent} · ${person.name} #${person.tag}` : `${person.name} #${person.tag}`,
        kind: agent ? "agent" : "human",
        body: String(body.body),
        mentions: [],
        at: new Date().toISOString(),
        agent,
      };
      messages.push(message);
      for (const wake of [...waiters]) wake();
      return Response.json({ id: message.id, message, room: summary(room, person.id) });
    }
    if (rest === "/wait") {
      const deadline = Date.now() + Math.min(Number(url.searchParams.get("timeout") ?? "20"), 2) * 1000;
      while (!after().length && Date.now() < deadline) {
        await new Promise<void>((done) => {
          const wake = () => {
            waiters.delete(wake);
            done();
          };
          waiters.add(wake);
          setTimeout(wake, 100);
        });
      }
      return Response.json({ room: summary(room, person.id), messages: shown(after()) });
    }
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  },
});

/* ---------------------------------------------------------------------------------------------
 * Two hosts.
 * ------------------------------------------------------------------------------------------- */
function agentSummary(root: string, id: string, name: string): AgentSummary {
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
    workspacePath: join(root, "agents", id),
    preview: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
  };
}

interface Host {
  name: string;
  directory: string;
  database: OpenBotDatabase;
  channels: ChannelService;
  bridge: ChannelBridgeService;
  scheduled: string[];
  agents: AgentSummary[];
}

async function openHost(name: string, token: string, directory: string, agents: Array<[string, string]>) {
  const database = new OpenBotDatabase(directory);
  await Effect.runPromise(database.initialize());
  const scheduled: string[] = [];
  const summaries = agents.map(([id, agentName]) => agentSummary(directory, id, agentName));
  const channels = new ChannelService(
    database,
    new MailboxStore(directory, join(directory, "shared"), database),
    new ChannelImages(join(directory, "channel-images")),
    {
      agents: () => summaries,
      // Routing gives a request with no address to the lead; no other model runs here.
      generate: (lead) => Effect.succeed(JSON.stringify({ agentIds: [lead.id] })),
      schedule: (agentId) => scheduled.push(agentId),
      interrupt: () => Effect.void,
      busy: () => true,
      changed: () => {},
      error: () => {},
    },
  );
  const rooms = new RoomsService(
    { accessToken: () => Effect.succeed(token), refreshAccessToken: () => Effect.succeed(null) },
    `http://127.0.0.1:${fixture.port}/api/v1`,
  );
  const bridge = new ChannelBridgeService({
    rooms: { call: (input) => rooms.call(input) },
    channels,
    serverName: () => name,
    agentName: (agentId) => summaries.find((agent) => agent.id === agentId)?.name ?? null,
    timing: { scanDelay: 50, retry: 300, busy: 300 },
  });
  await Effect.runPromise(bridge.start());
  return { name, directory, database, channels, bridge, scheduled, agents: summaries } satisfies Host;
}

async function closeHost(host: Host) {
  await Effect.runPromise(host.bridge.stop());
  await Effect.runPromise(host.channels.stop());
  host.database.close();
}

async function until<T>(label: string, read: () => T | undefined | null | false): Promise<T> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

const settle = () => new Promise((done) => setTimeout(done, 600));
const shownMessages = (host: Host, channelId: string) =>
  host.channels.store.messages(channelId).map((entry) => ({ author: entry.author, text: entry.message.text }));
const STEVEN = { id: "member-steven", name: "Steven" };
const VIC = { id: "member-vic", name: "Vic" };

/** A finished answer of a member, as a provider turn leaves it in the channel. */
async function agentAnswer(host: Host, channelId: string, agentId: string, text: string, task?: ChannelTask) {
  const channel = host.channels.store.get(channelId);
  const id = `answer-${crypto.randomUUID()}`;
  const message: ChannelMessage = {
    id,
    channelId,
    sequence: 0,
    author: { kind: "agent", id: agentId, name: host.agents.find((agent) => agent.id === agentId)?.name ?? agentId },
    taskId: task?.id ?? null,
    superseded: false,
    message: {
      id,
      turnId: `turn-${id}`,
      author: "assistant",
      itemType: "final_answer",
      text,
      createdAt: new Date().toISOString(),
      status: "completed",
    },
  };
  const tasks = task ? [{ ...task, state: "completed" as const, revision: task.revision + 1 }] : [];
  host.channels.store.update(channel, { messages: [message], tasks });
  // A turn's capture publishes the change, and the bridge watches that signal. A read publishes too.
  await runCauseEffect(
    host.channels.command(
      {
        type: "read",
        operationId: crypto.randomUUID(),
        channelId,
        throughSequence: host.channels.store.messages(channelId).at(-1)?.sequence ?? 0,
      },
      VIC,
    ),
  );
}

const root = await mkdtemp(join(tmpdir(), "openbot-channel-bridge-"));
let a: Host | null = null;
let b: Host | null = null;
try {
  a = await openHost("Personal VPS", "token-a", join(root, "a"), [["atlas", "Atlas"]]);
  b = await openHost("Resorsi VPS", "token-b", join(root, "b"), [
    ["ledger", "Ledger"],
    ["quill", "Quill"],
  ]);
  const hostA = a;
  const hostB = b;

  // A: a channel with Atlas as its lead, linked to a new room.
  const channelA = "channel-launch";
  await runCauseEffect(
    hostA.channels.command(
      {
        type: "save",
        operationId: "create-launch",
        channelId: channelA,
        draft: {
          name: "launch",
          title: "Friday launch",
          instructions: "",
          members: [{ agentId: "atlas" }],
          leadAgentId: "atlas",
        },
      },
      STEVEN,
    ),
  );
  const linked = await runCauseEffect(
    hostA.bridge.execute({ kind: "create", channelId: channelA, roomName: "Launch room" }, STEVEN),
  );
  check("A links its channel to a new room", linked.connected && linked.bridge?.roomName === "Launch room", linked);
  const linkedBridge = storedBridge(hostA.channels.store.get(channelA));
  check(
    "The link starts after A's own join note",
    linkedBridge !== null && linkedBridge.startAfter === 1 && messages[0]?.body.includes("[pb:j:") === true,
  );
  check(
    "A link of a channel that does not exist is refused",
    Exit.isFailure(
      await Effect.runPromiseExit(hostA.bridge.execute({ kind: "link", channelId: "missing", roomId: "r_1" }, STEVEN)),
    ),
  );
  const invite = await runCauseEffect(hostA.bridge.execute({ kind: "invite", channelId: channelA }, STEVEN));
  check("A makes an invite link", Boolean(invite.invite?.includes("/join/")), invite);

  // B joins the room with Ledger.
  const joined = await runCauseEffect(
    hostB.bridge.execute({ kind: "join", invite: invite.invite ?? "", agentIds: ["ledger"] }, VIC),
  );
  const channelB = joined.channelId ?? "";
  check("B joins the room into a new linked channel", Boolean(channelB) && joined.connected, joined);
  const channelOnB = hostB.channels.store.get(channelB);
  check(
    "B's new channel has the agent that joined as its lead",
    channelOnB.leadAgentId === "ledger" &&
      channelOnB.members.length === 1 &&
      storedBridge(channelOnB)?.roomId === "r_1",
  );
  await until("A sees that B joined", () =>
    storedBridge(hostA.channels.store.get(channelA))?.servers.find((server) => server.name === "Resorsi VPS"),
  );
  check(
    "A lists B with the agents that joined",
    storedBridge(hostA.channels.store.get(channelA))?.servers.some(
      (server) => server.name === "Resorsi VPS" && server.members.includes("Ledger"),
    ) === true,
  );
  await until("B sees A in its room", () =>
    storedBridge(hostB.channels.store.get(channelB))?.servers.find((server) => server.name === "Personal VPS"),
  );

  // A person on A writes. It shows on B with its sender and server, and starts work for B's lead.
  await runCauseEffect(
    hostA.channels.command(
      {
        type: "send",
        operationId: "steven-1",
        channelId: channelA,
        text: "Hi all. Launch is Friday at 10:00.",
        recipientAgentId: null,
        replyToMessageId: null,
        attachmentDraftIds: [],
      },
      STEVEN,
    ),
  );
  const fromA = await until("B shows Steven's message", () =>
    hostB.channels.store.messages(channelB).find((entry) => entry.message.text.startsWith("Hi all.")),
  );
  check(
    "B shows the person's message as Steven from Personal VPS",
    fromA.author.kind === "member" &&
      bridgedAuthorOrigin(fromA.author)?.sender === "Steven" &&
      bridgedAuthorOrigin(fromA.author)?.server === "Personal VPS",
    fromA.author,
  );
  const humanPost = messages.find((message) => message.body.startsWith("Hi all."));
  check("A posted the person's message as the person, not an agent", humanPost?.agent === null, humanPost);
  const remoteTask = await until("B starts work for the person's message", () =>
    hostB.channels.store.tasks(channelB).find((task) => task.requestMessageId === fromA.id),
  );
  check("The person's message is a request on B, for its lead", remoteTask !== undefined);

  // B's agent answers. A shows it as Ledger from Resorsi VPS, and starts no work for it.
  const tasksOnA = hostA.channels.store.tasks(channelA).length;
  await agentAnswer(hostB, channelB, "ledger", "Two prices do not match the plan sheet.", remoteTask);
  const fromB = await until("A shows Ledger's answer", () =>
    hostA.channels.store.messages(channelA).find((entry) => entry.message.text.startsWith("Two prices")),
  );
  check(
    "A shows the agent's answer as Ledger from Resorsi VPS",
    fromB.author.kind === "agent" &&
      bridgedAuthorOrigin(fromB.author)?.sender === "Ledger" &&
      bridgedAuthorOrigin(fromB.author)?.server === "Resorsi VPS",
    fromB.author,
  );
  const agentPost = messages.find((message) => message.body.startsWith("Two prices"));
  check("B posted the answer as the agent Ledger, so the loop cap counts it", agentPost?.agent === "Ledger");
  await settle();
  check(
    "An agent's message that names nobody here starts no work",
    hostA.channels.store.tasks(channelA).length === tasksOnA,
  );

  // A mention of an agent here does start its work.
  await agentAnswer(hostB, channelB, "ledger", "@Atlas can you add both prices to the launch plan?");
  const mention = await until("A shows the mention", () =>
    hostA.channels.store.messages(channelA).find((entry) => entry.message.text.startsWith("@Atlas")),
  );
  const mentionTask = await until("A starts Atlas's work", () =>
    hostA.channels.store.tasks(channelA).find((task) => task.requestMessageId === mention.id),
  );
  check("A remote agent's mention of a member here starts that member's work", mentionTask.ownerAgentId === "atlas");

  // No echo: each message is in the room once, and no host shows its own message from the room.
  await settle();
  const bodies = messages.map((message) => message.body.split("\n\n[pb:")[0]);
  check("Each message is in the room once", new Set(bodies).size === bodies.length, bodies);
  check(
    "No host shows its own message back from the room",
    !hostA.channels.store.messages(channelA).some((entry) => entry.author.id.startsWith(`room:${linkedBridge?.key}`)) &&
      hostA.channels.store.messages(channelA).filter((entry) => entry.message.text.startsWith("Hi all.")).length === 1,
  );

  // The loop cap: agents answer each other until the room refuses; the link then shows the pause.
  for (let index = 0; index < LOOP_CAP + 1; index += 1)
    await agentAnswer(hostB, channelB, "ledger", `Agent message ${index}.`);
  await until("B shows the room paused", () => storedBridge(hostB.channels.store.get(channelB))?.paused === true);
  check(
    "The room's loop cap pauses agent posts, and the link shows it",
    rooms.get("r_1")?.paused === true && messages.filter((message) => message.agent).length <= LOOP_CAP + 1,
  );

  // A restart posts nothing twice and shows nothing twice.
  const roomCount = messages.length;
  const shownOnA = hostA.channels.store.messages(channelA).length;
  await closeHost(hostA);
  a = await openHost("Personal VPS", "token-a", join(root, "a"), [["atlas", "Atlas"]]);
  const reopened = a;
  await settle();
  await settle();
  check("After a restart, nothing is posted again", messages.length === roomCount, {
    before: roomCount,
    after: messages.length,
  });
  check("After a restart, nothing is shown twice", reopened.channels.store.messages(channelA).length === shownOnA, {
    before: shownOnA,
    after: reopened.channels.store.messages(channelA).length,
  });

  // Unlink: the link goes, a note says so, and B drops A from its list.
  const unlinked = await runCauseEffect(reopened.bridge.execute({ kind: "unlink", channelId: channelA }, STEVEN));
  check(
    "A unlinks its channel",
    unlinked.bridge === null && storedBridge(reopened.channels.store.get(channelA)) === null,
  );
  await until("B drops A", () =>
    storedBridge(hostB.channels.store.get(channelB))?.servers.every((server) => server.name !== "Personal VPS"),
  );
  check("B drops the server that left", true);
  const afterUnlink = messages.length;
  await runCauseEffect(
    reopened.channels.command(
      {
        type: "send",
        operationId: "steven-after-unlink",
        channelId: channelA,
        text: "This stays here.",
        recipientAgentId: null,
        replyToMessageId: null,
        attachmentDraftIds: [],
      },
      STEVEN,
    ),
  );
  await settle();
  check("After unlink, a message here does not go to the room", messages.length === afterUnlink);

  // The Team API: a channel keeps `bridge` only for a client with channel-bridge-v1, without the key.
  const codec = teamSideRouteCodec(CHANNEL_ROUTES.list);
  const summaries = hostB.channels.store.list(VIC.id, true);
  const withBridge = codec?.response(CHANNEL_ROUTES.list, 200, summaries, { channelBridge: true });
  const without = codec?.response(CHANNEL_ROUTES.list, 200, summaries, {});
  const projected = Array.isArray(withBridge) ? withBridge[0] : null;
  check(
    "The channel list carries the link with channel-bridge-v1, and no key or cursor",
    typeof projected === "object" &&
      projected !== null &&
      !Array.isArray(projected) &&
      typeof projected.bridge === "object" &&
      !JSON.stringify(projected.bridge).includes("startAfter") &&
      !JSON.stringify(projected.bridge).includes(storedBridge(hostB.channels.store.get(channelB))?.key ?? "@"),
    projected,
  );
  check(
    "A client without channel-bridge-v1 gets no link",
    Array.isArray(without) && !JSON.stringify(without).includes('"bridge"'),
  );
  const route = CHANNEL_BRIDGE_CODECS.get(CHANNEL_BRIDGE_ROUTE);
  check(
    "The admin route refuses an unknown request kind",
    (() => {
      try {
        route?.request({ kind: "drop-everything" });
        return false;
      } catch {
        return true;
      }
    })(),
  );

  report.room = messages.map(({ id, kind, author, body }) => ({ id, kind, author, body }));
  report.channelA = shownMessages(reopened, channelA);
  report.channelB = shownMessages(hostB, channelB);
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
  report.room = messages.map(({ id, kind, author, body }) => ({ id, kind, author, body }));
  process.stderr.write(`${report.failure}\n`);
} finally {
  if (a) await closeHost(a).catch(() => {});
  if (b) await closeHost(b).catch(() => {});
  fixture.stop(true);
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "passed" : "FAILED"}: ${join(OUT, "report.json")}\n`);
  process.exit(report.passed ? 0 : 1);
}
