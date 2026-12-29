// Checks that a direct message alerts only the recipient's phones that can open it.
//
// The real phone notification service runs with a recording send. Nothing leaves this process.
// A phone without `push-notification-direct-v1` gets none. The sender and another member get none.
// Mute, a level of nothing, a missing token, a disabled member, an empty message, a message to
// oneself, and a message the recipient already read send nothing. A read that throws still sends.
// A level of needs-me sends. An agent level of nothing does not stop a direct message, and turning
// side-thread alerts off does not stop one. The preview is only inside the seal. The web path names
// the other member and not an agent. A tap with an empty agent id and a member id names that member.
//
// The phone has no direct-message conversation, so this check does not open one. The web client has
// no direct-message screen either.
// Run it with `bun scripts/member-dm-notifications-e2e.ts`.
// Writes .openbot-build/member-dm-notifications-e2e/report.json.
import assert from "node:assert/strict";
import { randomBytes, webcrypto } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  AgentEvent,
  AgentSummary,
  ConversationPage,
  DirectMessage,
  ServerNotificationLevel,
} from "@pokebots/contracts/ipc";
import {
  encodeTeamCapabilitiesV10,
  TEAM_PROTOCOL_V10_CAPABILITY_LIMIT,
  teamCapabilitiesForProtocol,
} from "@pokebots/contracts/team-protocol";
import { PUSH_NOTIFICATION_DIRECT_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notification-direct-v1";
import { PUSH_NOTIFICATION_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notification-threads-v1";
import { type WebPushPayload, webPushOpenTarget } from "@pokebots/contracts/web-push";
import { translateFor } from "@pokebots/i18n";
import { createOpenBotLogger, redactText } from "@pokebots/logging";
import { encodeLiveActivityBytes, LIVE_ACTIVITY_SECRET_BYTES } from "@pokebots/team-client/live-activity-seal";
import { type PushNotificationContent, pushNotificationKeys } from "@pokebots/team-client/push-notification-seal";
import { Effect } from "effect";
import { openSealedLiveActivity } from "../apps/mobile/src/features/live-activity/model/live-activity-open";
import { notificationTargetFromData } from "../apps/mobile/src/features/push-notifications/notification-target";
import { type NotificationRelayRequest, PushNotificationService } from "../src/main/push-notifications";

const OUT = resolve(import.meta.dirname, "../.openbot-build/member-dm-notifications-e2e");
const STEP_DEADLINE_MS = 20_000;
const SERVER = "fixture-server";
const RECIPIENT = "recipient-member";
const SENDER = "sender-member";
const OTHER = "other-member";
const AGENT = "agent-a";
const LABEL = "Sender Sampson";
const PREVIEW = "swordfish-preview-text";
const IPHONE = "recipient-iphone";
const IPAD = "recipient-ipad";
const ANDROID = "recipient-android";
const WEB = "recipient-web";
const SENDER_PHONE = "sender-iphone";
const OTHER_PHONE = "other-iphone";
const OLD_PHONE = "recipient-old-iphone";
const MUTED = "recipient-muted-iphone";
const SILENT = "recipient-silent-iphone";
const ALERT_PHONES = [IPHONE, IPAD, ANDROID, WEB];
const english = translateFor("en");
const logger = createOpenBotLogger("member-dm-notifications-e2e");

const events = new EventEmitter<{ event: [AgentEvent] }>();
const sent: NotificationRelayRequest[] = [];
const warnings: string[] = [];
const waiters = new Set<() => void>();
const inactive = new Set<string>();
const serverLevels = new Map<string, ServerNotificationLevel>();
const agentLevels = new Map<string, ServerNotificationLevel>();
let readThrough = 0;
let readThrows = false;
const notifications = true;
const unread = new Map<string, number>();

const subscriber = await (async () => {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const raw = Buffer.from(await webcrypto.subtle.exportKey("raw", pair.publicKey));
  const auth = randomBytes(16);
  return { pair, p256dh: raw.toString("base64url"), auth: auth.toString("base64url"), authBytes: auth, raw };
})();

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
  agents: {
    on: (_name: "event", listener: (event: AgentEvent) => void) => events.on("event", listener),
    off: (_name: "event", listener: (event: AgentEvent) => void) => events.off("event", listener),
    listAgents: () => [agentSummary()],
    readConversationPageFor: () => Effect.succeed(emptyPage()),
    readTask: () => {
      throw new Error("This check has no side thread.");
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
  },
  store: { list: () => [], replace: () => Effect.void },
  send: (request) =>
    Effect.sync(() => {
      sent.push(request);
      for (const wake of waiters) wake();
      return "sent" as const;
    }),
  hiddenAgentIds: () => new Set(),
  memberActive: (memberId) => !inactive.has(memberId),
  lastUseElsewhere: () => Date.now(),
  atHostComputer: () => true,
  memberLevels: (memberId) => ({ server: serverLevels.get(memberId) ?? null, agents: agentLevels }),
  liveActivityShows: () => false,
  directReadThrough: () => {
    if (readThrows) throw new Error("The read cursor is not available.");
    return readThrough;
  },
  memberLabel: (memberId) => (memberId === SENDER ? LABEL : null),
  randomBytes: (size) => new Uint8Array(randomBytes(size)),
  logger: {
    warn(message: string, ...values: unknown[]) {
      warnings.push(JSON.stringify([message, ...values]));
    },
  },
});

const secrets = new Map(
  [IPHONE, IPAD, ANDROID, SENDER_PHONE, OTHER_PHONE, OLD_PHONE, MUTED, SILENT].map((session) => [
    session,
    randomBytes(LIVE_ACTIVITY_SECRET_BYTES),
  ]),
);

function message(id: string, sequence: number, text = PREVIEW, recipient = RECIPIENT, sender = SENDER): DirectMessage {
  return {
    id,
    threadId: `direct-${sender}-${recipient}`,
    senderMemberId: sender,
    recipientMemberId: recipient,
    text,
    createdAt: "2026-12-29T00:00:00.000Z",
    sequence,
  };
}

function iosValue(sessionId: string, preview: boolean, mutedUntil: number | null, token: string | null) {
  const secret = secrets.get(sessionId);
  assert.ok(secret);
  return {
    serverId: SERVER,
    token,
    environment: "development" as const,
    secret: encodeLiveActivityBytes(secret),
    locale: "en",
    away: false,
    level: "all" as const,
    mutedUntil,
    preview,
    sound: "default" as const,
    liveActivityStartedAt: null,
  };
}

function registerPhone(
  sessionId: string,
  memberId: string,
  capabilities: string[],
  preview: boolean,
  mutedUntil: number | null = null,
  token: string | null = `${sessionId}-token`.padEnd(64, "ab"),
): void {
  phones.register(
    sessionId,
    { memberId, protocol: 10, capabilities: new Set(capabilities) },
    { value: iosValue(sessionId, preview, mutedUntil, token) },
  );
}

function registerAndroid(sessionId: string, memberId: string, capabilities: string[], preview: boolean): void {
  const secret = secrets.get(sessionId);
  assert.ok(secret);
  phones.register(
    sessionId,
    { memberId, protocol: 10, capabilities: new Set(capabilities) },
    {
      platform: "android",
      value: {
        serverId: SERVER,
        token: `${sessionId}-android-token`.padEnd(40, "a"),
        secret: encodeLiveActivityBytes(secret),
        locale: "en",
        away: false,
        level: "all",
        mutedUntil: null,
        preview,
        sound: "default",
      },
    },
  );
}

function registerWeb(sessionId: string, memberId: string, capabilities: string[], preview: boolean): void {
  phones.register(
    sessionId,
    { memberId, protocol: 10, capabilities: new Set(capabilities) },
    {
      platform: "web",
      value: {
        serverId: SERVER,
        endpoint: "https://fcm.googleapis.com/fcm/send/member-dm-e2e",
        p256dh: subscriber.p256dh,
        auth: subscriber.auth,
        locale: "en",
        away: true,
        level: "all",
        mutedUntil: null,
        preview,
      },
    },
  );
}

function opened(request: NotificationRelayRequest): PushNotificationContent {
  assert.notEqual(request.platform, "web");
  const secret = secrets.get(request.push.sessionId);
  assert.ok(secret, "A send went to an unknown phone.");
  const keys = pushNotificationKeys(secret);
  const sealed = "sealed" in request.push ? request.push.sealed : "";
  const text = openSealedLiveActivity(sealed, encodeLiveActivityBytes(keys.seal), encodeLiveActivityBytes(keys.tag));
  assert.ok(text, "The phone cannot open the send.");
  return JSON.parse(text);
}

/** Opens an aes128gcm body as a browser does (RFC 8291, RFC 8188). */
async function decryptWebPush(body: Buffer): Promise<string> {
  const salt = body.subarray(0, 16);
  const keyIdLength = body.readUInt8(20);
  assert.equal(keyIdLength, 65, "The key id is not a P-256 public key.");
  const senderKey = body.subarray(21, 21 + keyIdLength);
  const ciphertext = body.subarray(21 + keyIdLength);
  const sender = await webcrypto.subtle.importKey("raw", senderKey, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = await webcrypto.subtle.deriveBits({ name: "ECDH", public: sender }, subscriber.pair.privateKey, 256);
  const hkdf = async (saltBytes: Uint8Array, ikm: ArrayBuffer | Uint8Array, info: Uint8Array, bytes: number) => {
    const key = await webcrypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return webcrypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: saltBytes, info }, key, bytes * 8);
  };
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), subscriber.raw, senderKey]);
  const ikm = await hkdf(subscriber.authBytes, shared, keyInfo, 32);
  const cek = await hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const aes = await webcrypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const padded = Buffer.from(await webcrypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, ciphertext));
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  assert.equal(padded[end], 0x02, "The record has no last-record delimiter.");
  return padded.subarray(0, end).toString("utf8");
}

async function openWeb(request: NotificationRelayRequest): Promise<WebPushPayload> {
  assert.equal(request.platform, "web");
  const text = await decryptWebPush(Buffer.from(request.push.body, "base64url"));
  return JSON.parse(text);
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

async function settle(): Promise<void> {
  await new Promise((resolveWait) => setTimeout(resolveWait, 50));
}

async function exactly(from: number, count: number): Promise<NotificationRelayRequest[]> {
  const batch = await sendsUntil(from, count);
  await settle();
  assert.equal(sent.length, from + count);
  return batch;
}

async function none(from: number): Promise<void> {
  await settle();
  assert.equal(sent.length, from);
}

function sessionsOf(requests: NotificationRelayRequest[]): string[] {
  return requests.map((request) => request.push.sessionId).sort();
}

function assertPrivate(request: NotificationRelayRequest, shown: string): void {
  const wire = JSON.stringify(request);
  assert.equal(wire.includes(PREVIEW), false);
  assert.equal(wire.includes(shown), false);
  assert.equal(wire.includes(LABEL), false);
  assert.equal(warnings.join("\n").includes(PREVIEW), false);
  assert.equal(warnings.join("\n").includes(shown), false);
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

const directCapabilities = [PUSH_NOTIFICATION_DIRECT_CAPABILITY, PUSH_NOTIFICATION_THREADS_CAPABILITY];
let passed = false;
try {
  await step("protocol 10 names the direct alert and protocol 9 does not", async () => {
    const current = teamCapabilitiesForProtocol(10);
    assert.equal(current.includes(PUSH_NOTIFICATION_DIRECT_CAPABILITY), true);
    const delta = encodeTeamCapabilitiesV10(current);
    assert.equal(delta.capabilities.includes(PUSH_NOTIFICATION_DIRECT_CAPABILITY), true);
    assert.ok(delta.capabilities.length <= TEAM_PROTOCOL_V10_CAPABILITY_LIMIT);
    assert.equal(teamCapabilitiesForProtocol(9).includes(PUSH_NOTIFICATION_DIRECT_CAPABILITY), false);
    return { delta: delta.capabilities.length, limit: TEAM_PROTOCOL_V10_CAPABILITY_LIMIT };
  });

  await step("a tap with an empty agent names the member and not an agent", async () => {
    const direct = notificationTargetFromData({
      agentId: "",
      serverId: SERVER,
      threadId: null,
      directMemberId: SENDER,
    });
    assert.equal(direct?.directMemberId, SENDER);
    assert.equal(direct?.agentId, "");
    const agent = notificationTargetFromData({ agentId: AGENT, serverId: SERVER, threadId: null });
    assert.equal(agent?.agentId, AGENT);
    assert.equal(agent?.directMemberId, undefined);
    assert.equal(notificationTargetFromData({ agentId: "", serverId: SERVER }), null);
    return { direct: direct?.directMemberId, agent: agent?.agentId };
  });

  phones.start();
  const shown = redactText(PREVIEW);
  registerPhone(IPHONE, RECIPIENT, directCapabilities, false);
  registerPhone(IPAD, RECIPIENT, directCapabilities, true);
  registerAndroid(ANDROID, RECIPIENT, directCapabilities, true);
  registerWeb(WEB, RECIPIENT, directCapabilities, true);
  registerPhone(SENDER_PHONE, SENDER, directCapabilities, true);
  registerPhone(OTHER_PHONE, OTHER, directCapabilities, true);
  registerPhone(OLD_PHONE, RECIPIENT, [PUSH_NOTIFICATION_THREADS_CAPABILITY], true);
  registerPhone(MUTED, RECIPIENT, directCapabilities, true, Math.floor(Date.now() / 1000) + 3_600);
  registerPhone(SILENT, RECIPIENT, directCapabilities, true, null, null);

  await step("only the recipient phones that can open it get one sealed alert", async () => {
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-1", 1));
    const batch = await exactly(from, ALERT_PHONES.length);
    assert.deepEqual(sessionsOf(batch), [...ALERT_PHONES].sort());
    const iphone = batch.find((request) => request.push.sessionId === IPHONE);
    const ipad = batch.find((request) => request.push.sessionId === IPAD);
    const android = batch.find((request) => request.push.sessionId === ANDROID);
    const web = batch.find((request) => request.push.sessionId === WEB);
    assert.ok(iphone && ipad && android && web);
    const quiet = opened(iphone);
    const loud = opened(ipad);
    const handset = opened(android);
    assert.equal(quiet.kind, "direct");
    assert.equal(quiet.agentId, "");
    assert.equal(quiet.threadId, null);
    assert.equal(quiet.directMemberId, SENDER);
    assert.equal(quiet.title, LABEL);
    assert.equal(quiet.body, english("notification.directBody"));
    assert.equal(quiet.body.includes(PREVIEW), false);
    for (const content of [loud, handset]) {
      assert.equal(content.kind, "direct");
      assert.equal(content.agentId, "");
      assert.equal(content.directMemberId, SENDER);
      assert.equal(content.title, LABEL);
      assert.equal(content.body, shown);
    }
    assert.equal(web.platform, "web");
    assert.equal(web.push.urgency, "normal");
    const payload = await openWeb(web);
    assert.equal(payload.title, LABEL);
    assert.equal(payload.body, shown);
    assert.equal(payload.tag, `${SERVER}:direct:${SENDER}`);
    const target = webPushOpenTarget(new URL(payload.path, "https://openbot.example").search);
    assert.deepEqual(target, { serverId: SERVER, agentId: null, channelId: null, memberId: SENDER });
    assert.equal(payload.path.includes("pushAgent"), false);
    for (const request of batch) assertPrivate(request, shown);
    return { sessions: sessionsOf(batch), body: shown };
  });

  await step("the same message alerts once", async () => {
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-1", 1));
    await none(from);
    return { sends: 0 };
  });

  await step("a message to oneself and an empty message send nothing", async () => {
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-self", 2, PREVIEW, RECIPIENT, RECIPIENT));
    phones.notifyDirectMessage(message("dm-blank", 2, "   "));
    await none(from);
    return { sends: 0 };
  });

  await step("a message the recipient already read sends nothing", async () => {
    readThrough = 4;
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-read", 4));
    await none(from);
    readThrough = 0;
    return { sends: 0 };
  });

  await step("a read cursor that throws still sends", async () => {
    readThrows = true;
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-read-failed", 5, "later note"));
    const batch = await exactly(from, ALERT_PHONES.length);
    readThrows = false;
    assert.deepEqual(sessionsOf(batch), [...ALERT_PHONES].sort());
    return { sends: batch.length };
  });

  await step("a level of nothing sends nothing and needs-me still sends", async () => {
    serverLevels.set(RECIPIENT, "nothing");
    const quietFrom = sent.length;
    phones.notifyDirectMessage(message("dm-nothing", 6, "later note"));
    await none(quietFrom);
    serverLevels.set(RECIPIENT, "needs-me");
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-needs", 7, "later note"));
    const batch = await exactly(from, ALERT_PHONES.length);
    serverLevels.delete(RECIPIENT);
    assert.deepEqual(sessionsOf(batch), [...ALERT_PHONES].sort());
    return { needsMe: batch.length };
  });

  await step("an agent level of nothing does not stop a direct message", async () => {
    agentLevels.set(AGENT, "nothing");
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-agent-level", 8, "later note"));
    const batch = await exactly(from, ALERT_PHONES.length);
    agentLevels.delete(AGENT);
    assert.deepEqual(sessionsOf(batch), [...ALERT_PHONES].sort());
    return { sends: batch.length };
  });

  await step("turning side-thread alerts off does not stop a direct message", async () => {
    for (const sessionId of ALERT_PHONES) phones.setThreadReplies(sessionId, false);
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-threads-off", 9, "later note"));
    const batch = await exactly(from, ALERT_PHONES.length);
    assert.deepEqual(sessionsOf(batch), [...ALERT_PHONES].sort());
    return { sends: batch.length };
  });

  await step("a disabled recipient gets nothing and the registration is removed", async () => {
    inactive.add(RECIPIENT);
    const from = sent.length;
    phones.notifyDirectMessage(message("dm-disabled", 10, "later note"));
    await none(from);
    assert.equal(phones.computerInput("unused", RECIPIENT, 0), false);
    assert.equal(phones.computerInput("unused", SENDER, 0), true);
    assert.equal(phones.computerInput("unused", OTHER, 0), true);
    inactive.delete(RECIPIENT);
    return { recipientPhones: false };
  });

  await step("an agent reply still alerts a phone that cannot open a direct message", async () => {
    registerPhone(OLD_PHONE, RECIPIENT, [PUSH_NOTIFICATION_THREADS_CAPABILITY], false);
    unread.set(AGENT, 1);
    const from = sent.length;
    events.emit("event", {
      type: "turn-completed",
      agentId: AGENT,
      threadId: AGENT,
      turnId: "turn-1",
      status: "completed",
      origin: "user",
    });
    const batch = await exactly(from, 3);
    assert.deepEqual(sessionsOf(batch), [OLD_PHONE, OTHER_PHONE, SENDER_PHONE].sort());
    const old = batch.find((request) => request.push.sessionId === OLD_PHONE);
    assert.ok(old);
    const content = opened(old);
    assert.equal(content.kind, "reply");
    assert.equal(content.agentId, AGENT);
    assert.equal(content.directMemberId, undefined);
    assert.equal(
      batch.every((request) => request.platform !== "web" && opened(request).kind !== "direct"),
      true,
    );
    return { sessions: sessionsOf(batch), kind: content.kind };
  });

  assert.equal(JSON.stringify(sent).includes(PREVIEW), false);
  assert.equal(warnings.join("\n").includes(PREVIEW), false);
  passed = true;
} catch (error) {
  passed = false;
  const detail = error instanceof Error ? error.message : String(error);
  if (!steps.some((item) => !item.passed)) steps.push({ name: "run", passed: false, detail });
  logger.warn(detail);
} finally {
  await Effect.runPromise(phones.dispose());
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, "report.json"),
    `${JSON.stringify(
      {
        passed,
        surface: "PushNotificationService.notifyDirectMessage -> injected relay send",
        transport: "injected local send adapter; no account, APNs, FCM, provider, or model",
        limits: {
          mobile: "The tap opens a screen for the sender. The phone cannot show the conversation or send a reply.",
          web: "The click connects the server. The web client has no direct-message screen.",
        },
        steps,
        sends: sent.length,
        warnings: warnings.length,
      },
      null,
      2,
    )}\n`,
  );
}
logger.info(`member-dm-notifications-e2e: ${passed ? "passed" : "failed"} (${join(OUT, "report.json")})`);
process.exit(passed ? 0 : 1);
