// Checks that a host sends one message alert to every registered phone, also while a Mac is in use
// and while a phone looks on screen. A channel reply goes out the same way, once, and a read reply
// does not. Mute, level, thread replies and preview still apply. The relay sees a token, a session
// and sealed bytes, not the title.
//
// It runs the real phone notification service with a synthetic agent list, read state and channel
// list, and a send that records the request. It sends nothing.
// Run it with `bun scripts/host-message-notifications-e2e.ts`.
// Writes .openbot-build/host-message-notifications-e2e/report.json.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type AgentEvent,
  type AgentSummary,
  CHANNEL_CHATS_CAPABILITY,
  type ChannelSummary,
  type ConversationPage,
} from "@pokebots/contracts/ipc";
import type { NotificationRelayPush } from "@pokebots/contracts/notification-relay";
import {
  MOBILE_MESSAGE_ALERTS_CAPABILITY,
  TEAM_CHANNEL_ATTENTION_CAPABILITY,
} from "@pokebots/contracts/team-protocol/current";
import { PUSH_NOTIFICATION_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notification-threads-v1";
import { translateFor } from "@pokebots/i18n";
import { createPokebotsLogger } from "@pokebots/logging";
import { encodeLiveActivityBytes, LIVE_ACTIVITY_SECRET_BYTES } from "@pokebots/team-client/live-activity-seal";
import { type PushNotificationContent, pushNotificationKeys } from "@pokebots/team-client/push-notification-seal";
import { Effect } from "effect";
import { openSealedLiveActivity } from "../apps/mobile/src/features/live-activity/model/live-activity-open";
import { type NotificationRelayRequest, PushNotificationService } from "../src/main/push-notifications";

const OUT = resolve(import.meta.dirname, "../.openbot-build/host-message-notifications-e2e");
const STEP_DEADLINE_MS = 20_000;
const MEMBER = "fixture-member";
const IPHONE = "iphone-session";
const IPAD = "ipad-session";
const AGENT = "agent-a";
const CHANNEL_THREAD = "channel-thread-1";
const SECRET = "swordfish";
const english = translateFor("en");
const logger = createPokebotsLogger("host-message-notifications-e2e");

const events = new EventEmitter<{ event: [AgentEvent] }>();
const sent: NotificationRelayRequest[] = [];
const waiters = new Set<() => void>();
let notifications = true;
/** The level the member chose for every device, or null for the level saved on each phone. */
let serverLevel: "all" | "needs-me" | "nothing" | null = null;
let channels: ChannelSummary[] = [];
const unread = new Map<string, number>();

function agentSummary(): AgentSummary {
  return {
    id: AGENT,
    name: "Agent A",
    title: "",
    description: "",
    notifications,
    provider: "codex",
    model: "gpt-5.5",
    reasoningEffort: "medium",
    threadId: AGENT,
    workspacePath: "",
    preview: "Done.",
    updatedAt: null,
    avatarSeed: AGENT,
    avatarHue: null,
    avatarUrl: null,
  };
}

const agents = {
  on: (_name: "event", listener: (event: AgentEvent) => void) => events.on("event", listener),
  off: (_name: "event", listener: (event: AgentEvent) => void) => events.off("event", listener),
  listAgents: () => [agentSummary()],
  readConversationPageFor: () => Effect.succeed(emptyPage()),
  readTask: () => {
    throw new Error("Previews are off in this check.");
  },
  getRuntimeSnapshot: () => {
    throw new Error("Not used by this check.");
  },
  listConversationReads: () =>
    Object.fromEntries(
      [...unread].map(([agentId, unreadCount]) => [
        agentId,
        { unreadCount, firstUnreadMessageId: `${agentId}-message`, throughMessageId: null },
      ]),
    ),
};

/** The agent's own chat has no answer of the checked turn, so the notice uses the fixed text. */
function emptyPage(): ConversationPage {
  return {
    agentId: AGENT,
    threadId: AGENT,
    activeTurnId: null,
    revision: 1,
    messages: [],
    references: {},
    pageInfo: { hasOlder: false, olderCursor: null },
  };
}

const phones = new PushNotificationService({
  agents,
  store: { list: () => [], replace: () => Effect.void },
  send: (request) =>
    Effect.sync(() => {
      sent.push(request);
      for (const wake of waiters) wake();
      return "sent" as const;
    }),
  hiddenAgentIds: () => new Set(),
  hiddenThread: (_memberId, threadId) => threadId === "owner-only",
  memberActive: () => true,
  lastUseElsewhere: () => Date.now(),
  atHostComputer: () => true,
  memberLevels: () => ({ server: serverLevel, agents: new Map() }),
  liveActivityShows: () => false,
  listChannels: () => channels,
  randomBytes: (size) => new Uint8Array(randomBytes(size)),
  logger,
});

const secrets = new Map([IPHONE, IPAD].map((session) => [session, randomBytes(LIVE_ACTIVITY_SECRET_BYTES)]));

function opened(request: NotificationRelayRequest): PushNotificationContent {
  const secret = secrets.get(request.push.sessionId);
  assert.ok(secret, "A send went to an unknown phone.");
  assert.equal(request.platform, "ios");
  const keys = pushNotificationKeys(secret);
  const text = openSealedLiveActivity(
    request.push.sealed,
    encodeLiveActivityBytes(keys.seal),
    encodeLiveActivityBytes(keys.tag),
  );
  assert.ok(text, "The phone cannot open the send.");
  const content: PushNotificationContent = JSON.parse(text);
  return content;
}

function register(sessionId: string, level: "all" | "needs-me", preview: boolean, mutedUntil: number | null) {
  const secret = secrets.get(sessionId);
  assert.ok(secret);
  phones.register(
    sessionId,
    {
      memberId: MEMBER,
      protocol: 10,
      capabilities: new Set([
        MOBILE_MESSAGE_ALERTS_CAPABILITY,
        PUSH_NOTIFICATION_THREADS_CAPABILITY,
        CHANNEL_CHATS_CAPABILITY,
        TEAM_CHANNEL_ATTENTION_CAPABILITY,
      ]),
    },
    {
      value: {
        serverId: "fixture-server",
        token: `${sessionId}-token`.padEnd(64, "ab"),
        environment: "development",
        secret: encodeLiveActivityBytes(secret),
        locale: "en",
        away: false,
        level,
        mutedUntil,
        preview,
        sound: "default",
        liveActivityStartedAt: null,
      },
    },
  );
}

function sendsUntil(from: number, count: number): Promise<NotificationRelayRequest[]> {
  return new Promise((resolveSends, reject) => {
    const deadline = setTimeout(() => {
      waiters.delete(check);
      reject(new Error(`Expected ${count} sends and saw ${sent.length - from} before the deadline.`));
    }, STEP_DEADLINE_MS);
    const check = () => {
      const matching = sent.slice(from);
      if (matching.length < count) return;
      clearTimeout(deadline);
      waiters.delete(check);
      resolveSends(matching.slice(0, count));
    };
    waiters.add(check);
    check();
  });
}

function sessionsOf(requests: NotificationRelayRequest[]): string[] {
  return requests.map((request) => request.push.sessionId).sort();
}

const reply = (turnId: string, origin: "user" | "agent" = "user"): AgentEvent => ({
  type: "turn-completed",
  agentId: AGENT,
  threadId: AGENT,
  turnId,
  status: "completed",
  origin,
});

const sideReply = (turnId: string): AgentEvent => ({
  type: "thread-turn-completed",
  taskId: "task-1",
  routine: false,
  turn: {
    type: "turn-completed",
    agentId: AGENT,
    threadId: "side-thread",
    turnId,
    status: "completed",
  },
});

const approval = (): AgentEvent => ({
  type: "approval",
  approval: {
    requestId: "approval-1",
    agentId: AGENT,
    threadId: AGENT,
    turnId: "turn-approval",
    kind: "command",
    command: "echo ok",
    cwd: null,
    reason: null,
    grantRoot: null,
    permissions: null,
  },
});

const startFailure = (): AgentEvent => ({
  type: "error",
  agentId: AGENT,
  code: "delivery_start_failed",
  message: "Refused.",
});

function channelList(
  status: "streaming" | "completed" | "failed",
  unreadCount: number,
  at: string,
  authorKind: "agent" | "member" = "agent",
): ChannelSummary[] {
  return [
    {
      id: "channel-1",
      name: "Ops",
      title: "",
      instructions: "",
      members: [{ agentId: AGENT }],
      leadAgentId: AGENT,
      archived: false,
      revision: 1,
      createdAt: "2026-10-30T00:00:00.000Z",
      unreadCount,
      activeTasks: 0,
      openTasks: status === "streaming" ? 1 : 0,
      lastMessage: {
        authorName: authorKind === "agent" ? "Agent A" : "Sam",
        author: { kind: authorKind, id: authorKind === "agent" ? AGENT : MEMBER },
        status,
        text: `The secret phrase is ${SECRET}.`,
        at,
      },
      threads: [{ agentId: AGENT, threadId: CHANNEL_THREAD }],
    },
  ];
}

async function changed(count: number): Promise<NotificationRelayRequest[]> {
  const from = sent.length;
  events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: sent.length + 1 });
  return sendsUntil(from, count);
}

const steps: { name: string; passed: boolean; detail?: unknown }[] = [];
async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  try {
    steps.push({ name, passed: true, detail: await run() });
  } catch (error) {
    steps.push({ name, passed: false, detail: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

function assertRelay(request: NotificationRelayRequest, title: string): void {
  assert.equal(request.platform, "ios");
  const push: NotificationRelayPush = request.push;
  assert.deepEqual(Object.keys(push).sort(), ["environment", "sealed", "sessionId", "sound", "timestamp", "token"]);
  assert.equal(typeof push.token, "string");
  assert.equal(typeof push.sessionId, "string");
  assert.equal(typeof push.sealed, "string");
  assert.equal(typeof push.timestamp, "number");
  assert.equal(push.sealed.includes(title), false);
  assert.equal(JSON.stringify(push).includes(SECRET), false);
}

let passed = false;
try {
  phones.start();
  register(IPHONE, "all", false, null);
  register(IPAD, "all", true, null);

  await step("both phones get an agent reply, a thread reply, an approval and a start failure", async () => {
    unread.set(AGENT, 1);
    const from = sent.length;
    events.emit("event", reply("turn-1"));
    events.emit("event", sideReply("turn-side"));
    events.emit("event", approval());
    events.emit("event", startFailure());
    const batch = await sendsUntil(from, 8);
    assert.deepEqual(sessionsOf(batch), [IPHONE, IPHONE, IPHONE, IPHONE, IPAD, IPAD, IPAD, IPAD].sort());
    const kinds = batch.filter((request) => request.push.sessionId === IPHONE).map((request) => opened(request).kind);
    assert.deepEqual(kinds, ["reply", "reply", "approval", "failed"]);
    const side = batch.map(opened).find((content) => content.threadId === "side-thread");
    assert.equal(side?.kind, "reply");
    for (const request of batch) assertRelay(request, "Agent A");
    phones.disconnected(IPHONE);
    phones.disconnected(IPAD);
    assert.equal(sent.length, from + 8, "A lost path sent the same events again.");
    return { sends: 8 };
  });

  await step("a read reply and a teammate reply stay quiet", async () => {
    const from = sent.length;
    unread.set(AGENT, 0);
    events.emit("event", reply("turn-read"));
    events.emit("event", reply("turn-teammate", "agent"));
    events.emit("event", startFailure());
    const batch = await sendsUntil(from, 2);
    assert.equal(batch.length, 2);
    assert.deepEqual(
      batch.map((request) => opened(request).kind),
      ["failed", "failed"],
    );
    return { sends: batch.length };
  });

  await step("mute, nothing and needs-me still filter, and thread replies can be off", async () => {
    unread.set(AGENT, 1);
    register(IPHONE, "all", false, 4_000_000_000);
    const mutedFrom = sent.length;
    events.emit("event", reply("turn-muted"));
    const muted = await sendsUntil(mutedFrom, 1);
    assert.deepEqual(sessionsOf(muted), [IPAD]);

    register(IPHONE, "all", false, null);
    register(IPAD, "all", false, null);
    // Nothing is the level for every device. A phone registration has no such level.
    serverLevel = "nothing";
    const quietFrom = sent.length;
    events.emit("event", reply("turn-nothing"));
    events.emit("event", approval());
    serverLevel = null;
    register(IPHONE, "needs-me", false, null);
    register(IPAD, "needs-me", true, null);
    events.emit("event", reply("turn-needs"));
    events.emit("event", approval());
    const needs = await sendsUntil(quietFrom, 2);
    assert.equal(needs.length, 2, "Nothing or a finished turn at needs-me reached a phone.");
    assert.deepEqual(
      needs.map((request) => opened(request).kind),
      ["approval", "approval"],
    );
    assert.equal(sent.length, quietFrom + 2);

    register(IPHONE, "all", false, null);
    register(IPAD, "all", true, null);
    phones.setThreadReplies(IPHONE, false);
    phones.setThreadReplies(IPAD, false);
    const threadFrom = sent.length;
    events.emit("event", sideReply("turn-threads-off"));
    events.emit("event", reply("turn-own"));
    const own = await sendsUntil(threadFrom, 2);
    assert.equal(own.length, 2);
    assert.deepEqual(
      own.map((request) => opened(request).threadId),
      [AGENT, AGENT],
    );
    phones.setThreadReplies(IPHONE, true);
    phones.setThreadReplies(IPAD, true);
    return { muted: sessionsOf(muted), needs: needs.length };
  });

  await step("preview off hides the words, and a channel reply reaches both phones once", async () => {
    // The first event after registration may already be settled.
    const baseline = sent.length;
    channels = channelList("completed", 1, "2026-10-30T00:00:02.000Z");
    const first = await changed(2);
    assert.equal(first.length, 2);
    const iphoneRequest = first.find((request) => request.push.sessionId === IPHONE);
    const ipadRequest = first.find((request) => request.push.sessionId === IPAD);
    assert.ok(iphoneRequest, "The iPhone got no channel reply.");
    assert.ok(ipadRequest, "The iPad got no channel reply.");
    const iphone = opened(iphoneRequest);
    const ipad = opened(ipadRequest);
    assert.equal(iphone.body, english("notification.channelMessage"));
    assert.equal(iphone.body.includes(SECRET), false);
    assert.equal(iphone.threadId, CHANNEL_THREAD);
    assert.equal(iphone.channelId, "channel-1");
    assert.equal(iphone.kind, "reply");
    assert.equal(ipad.body.includes(SECRET), true);
    assert.equal(ipad.title, english("notification.channelTitle", { agent: "Agent A", channel: "Ops" }));
    for (const request of first) assertRelay(request, iphone.title);
    const againFrom = sent.length;
    channels = channels.map((channel) => ({ ...channel, openTasks: 1 }));
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 2 });
    channels = channels.map((channel) => ({ ...channel, openTasks: 0 }));
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 2 });
    channels = channelList("completed", 1, "2026-10-30T00:00:02.500Z").map((channel) => ({ ...channel, threads: [] }));
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 3 });
    channels = channelList("completed", 1, "2026-10-30T00:00:02.500Z");
    const recovered = await changed(2);
    assert.deepEqual(
      recovered.map((item) => opened(item).threadId),
      [CHANNEL_THREAD, CHANNEL_THREAD],
    );
    channels = channelList("completed", 1, "2026-10-30T00:00:02.750Z").map((channel) => ({
      ...channel,
      threads: [{ agentId: AGENT, threadId: "owner-only" }],
    }));
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 4 });
    events.emit("event", startFailure());
    const again = await sendsUntil(againFrom, 4);
    assert.equal(again.length, 4, "The same channel reply was sent again.");
    assert.equal(sent.length - baseline, 6);
    return { body: iphone.body, threadId: iphone.threadId };
  });

  await step("a read channel, a person's message and a quiet agent send nothing", async () => {
    const from = sent.length;
    channels = channelList("completed", 0, "2026-10-30T00:00:03.000Z");
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 3 });
    channels = channelList("completed", 1, "2026-10-30T00:00:02.750Z").map((channel) => ({
      ...channel,
      threads: [{ agentId: AGENT, threadId: "owner-only" }],
    }));
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 4 });
    channels = channelList("completed", 1, "2026-10-30T00:00:04.000Z", "member");
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 4 });
    notifications = false;
    channels = channelList("completed", 1, "2026-10-30T00:00:05.000Z");
    events.emit("event", { type: "channels-changed", channelId: "channel-1", revision: 5 });
    notifications = true;
    channels = channelList("failed", 1, "2026-10-30T00:00:06.000Z");
    const failed = await changed(2);
    assert.equal(failed.length, 2);
    assert.deepEqual(
      failed.map((request) => opened(request).kind),
      ["failed", "failed"],
    );
    assert.equal(
      failed.map((request) => opened(request).body).every((body) => body === english("notification.failed")),
      true,
    );
    assert.equal(sent.length, from + 2);
    return { sends: failed.length };
  });

  passed = true;
} catch {
  passed = false;
} finally {
  await Effect.runPromise(phones.dispose());
  const listenersRemaining = events.listenerCount("event");
  if (listenersRemaining !== 0) passed = false;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, "report.json"),
    `${JSON.stringify(
      {
        passed,
        surface: "PushNotificationService -> injected relay send",
        transport: "injected local send adapter; no account, APNs, FCM, provider, or model",
        steps,
        sends: sent.length,
        listenersRemaining,
      },
      null,
      2,
    )}\n`,
  );
}
logger.info(`host-message-notifications-e2e: ${passed ? "passed" : "failed"} (${join(OUT, "report.json")})`);
process.exit(passed ? 0 : 1);
