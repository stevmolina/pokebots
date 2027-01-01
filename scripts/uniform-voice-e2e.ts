// TMPDIR=$PWD/.openbot-build bun --conditions=browser scripts/uniform-voice-e2e.ts
// Real Team routes, relay protocol and agent service. Both providers run in this process or the test home.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { type AgentTaskRuntime, AUTO_MACHINE_ID, HOME_MACHINE_ID } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { AGENT_THREAD_ACCOUNT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { AGENT_THREAD_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import {
  encodeTeamCapabilitiesV10,
  expandTeamCapabilitiesV10,
  teamCapabilitiesForProtocol,
} from "@pokebots/contracts/team-protocol/current";
import { GEMINI_LIVE_ROUTES, MANAGED_LIVE_TASK_CAPABILITY } from "@pokebots/contracts/team-protocol/gemini-live-v1";
import {
  LIVE_VOICE_DRAFT_CAPABILITY,
  LIVE_VOICE_DRAFT_ROUTE,
  type VoiceDraftInput,
  voiceDraftBody,
} from "@pokebots/contracts/team-protocol/live-voice-draft-v1";
import {
  LIVE_VOICE_THREAD_CAPABILITY,
  LIVE_VOICE_THREAD_ROUTES,
} from "@pokebots/contracts/team-protocol/live-voice-thread-v1";
import { LIVE_VOICE_CAPABILITY, LIVE_VOICE_ROUTES } from "@pokebots/contracts/team-protocol/live-voice-v1";
import type { TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/webrtc-framing";
import { TOOL_NAMESPACE } from "@pokebots/contracts/tool-names";
import { sourceText } from "@pokebots/i18n/source";
import { createGeminiLiveCall, geminiLiveHostRequests } from "@pokebots/team-client/gemini-live-call";
import { Effect } from "effect";
import { createRoot, flush, onCleanup } from "solid-js";
import { draftStartRunOn } from "../apps/mobile/src/features/chat/model/draft-run-on";
import type { AgentClient } from "../src/backend/agent-client";
import type { ResponseDecoder } from "../src/backend/protocol";
import type { TeamApiLiveVoice } from "../src/main/team-api/dependencies";
import type { TeamApiRequestContext } from "../src/main/team-api/request-context";
import {
  CLAUDE_MODEL,
  checks,
  createHome,
  installStandIn,
  MEMBER,
  pass,
  runCauseEffect,
  waitFor,
} from "./session-runner-e2e-support";

const { LiveVoice } = await import("../src/backend/agent/live-voice");
const { providerSync } = await import("../src/backend/provider-client-effects");
const { attachInternalJsonBody, attachInternalProtocol } = await import("../src/main/team-api/request-helpers");
const { GeminiLiveRoute } = await import("../src/main/team-api/route-gemini-live");
const { routeLiveVoice, TeamLiveVoiceSessions } = await import("../src/main/team-api/route-live-voice");

class Relay extends EventEmitter implements AgentClient {
  readonly provider = "codex";
  readonly running = true;
  readonly responses: string[] = [];
  start() {}
  stop() {
    return Effect.void;
  }
  notify() {}
  respond(_id: unknown, value: unknown) {
    this.responses.push(JSON.stringify(value));
  }
  respondError() {
    assert.fail("Unexpected relay error");
  }
  request<T>(method: string, params: unknown, decode: ResponseDecoder<T>) {
    return providerSync(() => {
      if (method === "thread/realtime/start") {
        assert.ok(isDynamicRecord(params));
        assert.deepEqual(params.transport, { type: "webrtc", sdp: "offer" });
        this.emit("notification", { method: "thread/realtime/sdp", params: { threadId: "relay", sdp: "answer" } });
      }
      return decode(method === "thread/start" ? { thread: { id: "relay" } } : {});
    });
  }
}
function tool(tag: string) {
  return {
    id: 1,
    method: "item/tool/call",
    params: {
      threadId: "relay",
      namespace: TOOL_NAMESPACE,
      tool: "ask_agent",
      arguments: { request: `[turn:${tag}] Hello` },
    },
  };
}
await installStandIn();

const turns = new Map<string, string>();
class Agent extends EventEmitter implements AgentClient {
  readonly provider = "claude";
  running = false;
  start() {
    this.running = true;
  }
  stop() {
    this.running = false;
    return Effect.void;
  }
  notify() {}
  respond() {}
  respondError() {}
  request<T>(method: string, params: unknown, decode: ResponseDecoder<T>) {
    return providerSync(() => {
      const body = isDynamicRecord(params) ? params : {};
      switch (method) {
        case "account/read":
          return decode({ account: { type: "claude", email: "test@example.com" } });
        case "account/rateLimits/read":
          return decode({ rateLimits: null, rateLimitsByLimitId: null });
        case "model/list":
          return decode({ data: [{ model: CLAUDE_MODEL, displayName: "Claude" }] });
        case "thread/start":
          return decode({ thread: { id: crypto.randomUUID(), turns: [] } });
        case "thread/read":
        case "thread/resume":
          return decode({ thread: { id: body.threadId, turns: [] } });
        case "turn/start": {
          const threadId = String(body.threadId);
          const id = crypto.randomUUID();
          const tag = [...JSON.stringify(body.input).matchAll(/\[turn:([a-zA-Z]+)\]/gu)].at(-1)?.[1] ?? "other";
          if (!JSON.stringify(body.input).includes("title summarizing the user")) turns.set(tag, threadId);

          setImmediate(() => {
            this.emit("notification", { method: "turn/started", params: { threadId, turn: { id } } });
            this.emit("notification", {
              method: "item/completed",
              params: {
                threadId,
                turnId: id,
                item: { id: crypto.randomUUID(), type: "agentMessage", phase: "final_answer", text: `Done: ${tag}` },
              },
            });
            this.emit("notification", {
              method: "turn/completed",
              params: { threadId, turn: { id, status: "completed" } },
            });
          });
          return decode({ turn: { id, status: "inProgress", items: [] } });
        }
        default:
          return decode({});
      }
    });
  }
}
const h = await createHome({ serviceOptions: { clientFactory: () => new Agent() } });
let relay = new Relay();
let sends = 0;
const voice = new LiveVoice({
  agent: (id) => {
    const agent = h.service.listAgents().find((agent) => agent.id === id);
    assert.ok(agent);
    return agent;
  },
  thread: () => {}, // The real service below checks each request and its destination.
  relay: () => {
    relay = new Relay();
    return Effect.succeed({ client: relay, model: "test", effort: "low" as const });
  },
  send: (...args) => {
    sends++;
    return h.service.sendGeminiVoiceRequest(...args);
  },
  reply: (id, delivery) => {
    const text = h.service.geminiVoiceReply(id, delivery);
    return text === null ? null : { success: true, text };
  },
  busy: () => false,
  answer: () => null,
  summarize: (_, text) => Effect.succeed(text),
  emit: () => {},
  redact: (text) => text,
});
h.service.on("event", (event) => voice.observe(event));
let latestDelivery = "";
let lastReservation: VoiceDraftInput | undefined;
let reservationFull = false;
const runnerId = "test-runner";
const api: TeamApiLiveVoice = {
  reserveVoiceThread: (input, memberId) => {
    if (reservationFull) throw new Error(sourceText("error.voice.live.disconnected"));
    lastReservation = input;
    return h.service.reserveVoiceThread(input, memberId);
  },
  gemini: {
    send: (...args) =>
      h.service.sendGeminiVoiceRequest(...args).pipe(
        Effect.tap((id) =>
          Effect.sync(() => {
            latestDelivery = id;
          }),
        ),
      ),
    reply: (...args) => h.service.geminiVoiceReply(...args),
  },
  startLiveVoice: (...args) => voice.start(...args).pipe(Effect.orDie),
  stopLiveVoice: (...args) => voice.stop(...args),
  subscribe: () => () => {},
};
const gemini = new GeminiLiveRoute();
const sessions = new TeamLiveVoiceSessions();
const modern = [
  LIVE_VOICE_CAPABILITY,
  LIVE_VOICE_THREAD_CAPABILITY,
  LIVE_VOICE_DRAFT_CAPABILITY,
  MANAGED_LIVE_TASK_CAPABILITY,
];
async function post(
  path: string,
  body: TeamProtocolV2Json,
  features = modern,
  memberId = MEMBER,
  role: TeamApiRequestContext["member"]["role"] = "member",
) {
  const request = new IncomingMessage(new Socket());
  const capabilities = new Set(features);
  request.method = "POST";
  request.url = path;
  attachInternalProtocol(request, 10, capabilities);
  attachInternalJsonBody(request, body, Buffer.byteLength(JSON.stringify(body)));
  let result: unknown;
  const context: TeamApiRequestContext = {
    request,
    response: new ServerResponse(request),
    method: "POST",
    url: new URL(path, "https://host.test"),
    protocol: 10,
    capabilities,
    member: {
      id: memberId,
      username: "test",
      email: null,
      name: "Test",
      role,
      createdAt: "2026-10-17T00:00:00.000Z",
      disabled: false,
    },
    localAccess: false,
    token: "synthetic",
    agentLevel: () => "chat",
    sessionId: memberId,
    sessionExpiresAt: "2030-01-01T00:00:00.000Z",
    json: (status, value) => {
      assert.equal(status, 200);
      result = value;
      return "handled";
    },
    empty: () => "handled",
  };
  const hiddenAgentIds = new Set<string>();
  if ((await gemini.handle(context, api, h.service, hiddenAgentIds)) === "unmatched") {
    const outcome = await routeLiveVoice(context, {
      liveVoice: api,
      agents: h.service,
      hiddenAgentIds,
      sessions,
      canRunOn: (memberId, _, machine) => memberId === MEMBER && machine === runnerId,
      hasEventConnection: () => true,
    });
    if (outcome === "unmatched") return { unmatched: true };
  }
  assert.ok(isDynamicRecord(result));
  return result;
}
let passed = false;
try {
  const baseline = JSON.parse(
    readFileSync("packages/contracts/src/team-protocol/fixtures/v10/baseline-capabilities.json", "utf8"),
  );
  assert.deepEqual([...teamCapabilitiesForProtocol(9)], baseline);
  const capabilities = teamCapabilitiesForProtocol(10);
  assert.ok(capabilities.includes(LIVE_VOICE_DRAFT_CAPABILITY));
  const oldCapabilities = capabilities.filter((name) => name !== LIVE_VOICE_DRAFT_CAPABILITY);
  assert.deepEqual(
    new Set(expandTeamCapabilitiesV10(encodeTeamCapabilitiesV10(oldCapabilities))),
    new Set(oldCapabilities),
  );
  assert.deepEqual(new Set(expandTeamCapabilitiesV10(encodeTeamCapabilitiesV10(capabilities))), new Set(capabilities));
  pass("Protocol 9 matches the frozen fixture. Protocol 10 negotiates servers with and without fresh voice.");
  const { id: agentId } = await runCauseEffect(
    h.service.createAgent({
      name: "Voice",
      description: "Synthetic",
      avatarSeed: "voice",
      avatarHue: null,
      initialMessage: "[turn:hello] Hello",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const idle = () =>
    h.service
      .listQueue(agentId)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status));
  await waitFor("hello", () => turns.has("hello") && idle());
  const tasks = () => h.service.listTasks(agentId).tasks;
  const before = tasks().length;
  const placement = [...modern, AGENT_THREAD_PLACEMENT_CAPABILITY];
  const autoPlacement = [...placement, AGENT_THREAD_AUTO_CAPABILITY];
  const accounts = [...modern, AGENT_THREAD_RUNTIME_CAPABILITY, AGENT_THREAD_ACCOUNT_CAPABILITY];
  const runtime = {
    provider: "claude",
    model: CLAUDE_MODEL,
    reasoningEffort: "low",
    providerAccountId: "a0123456789abcdef",
  } satisfies AgentTaskRuntime;
  const draftRequest = (
    pick: string | undefined,
    features: string[],
    pickedRuntime?: AgentTaskRuntime,
    expected?: string,
  ) => {
    const request = voiceDraftBody({
      agentId,
      ...(pickedRuntime ? { runtime: pickedRuntime } : {}),
      runOn: draftStartRunOn(pick, pickedRuntime, {
        supported: features.includes(AGENT_THREAD_PLACEMENT_CAPABILITY),
        auto: features.includes(AGENT_THREAD_AUTO_CAPABILITY),
      }),
    });
    assert.deepEqual(request, {
      agentId,
      ...(expected ? { runOn: expected } : {}),
      ...(pickedRuntime ? { runtime: pickedRuntime } : {}),
    });
    return request;
  };
  async function reserve(body: TeamProtocolV2Json, features = modern, role: "owner" | "member" = "member") {
    const { taskId } = await post(LIVE_VOICE_DRAFT_ROUTE, body, features, MEMBER, role);
    assert.ok(typeof taskId === "string");
    assert.equal(tasks().length, before);
    return taskId;
  }
  const taskId = await reserve({ agentId, runOn: HOME_MACHINE_ID });
  assert.deepEqual(lastReservation, { agentId });
  await reserve(draftRequest(HOME_MACHINE_ID, autoPlacement), autoPlacement);
  await reserve(draftRequest(AUTO_MACHINE_ID, placement), placement);
  await reserve(draftRequest(runnerId, modern), modern);
  assert.deepEqual(lastReservation, { agentId });
  await reserve(draftRequest(undefined, autoPlacement, undefined, AUTO_MACHINE_ID), autoPlacement);
  assert.deepEqual(lastReservation, { agentId, runOn: AUTO_MACHINE_ID });
  await reserve(draftRequest(runnerId, placement, undefined, runnerId), placement);
  assert.deepEqual(lastReservation, { agentId, runOn: runnerId });
  const accountPlacement = [...accounts, ...autoPlacement];
  await reserve(draftRequest(undefined, accountPlacement, runtime), accountPlacement, "owner");
  assert.deepEqual(lastReservation, { agentId, runtime });
  await reserve({ agentId, runOn: HOME_MACHINE_ID, runtime }, accounts, "owner");
  assert.deepEqual(lastReservation, { agentId, runtime });
  pass(
    "New-chat voice reserves on Home for older clients, unsupported placement, and provider accounts. Auto and a chosen runner keep their placement.",
  );

  const lastAccepted = lastReservation;
  await assert.rejects(
    post(
      LIVE_VOICE_DRAFT_ROUTE,
      { agentId, runOn: HOME_MACHINE_ID, runtime: { ...runtime, providerAccountId: "bad" } },
      accounts,
    ),
    { status: 400 },
  );
  await assert.rejects(post(LIVE_VOICE_DRAFT_ROUTE, { agentId, runOn: runnerId }, modern), { status: 400 });
  await assert.rejects(post(LIVE_VOICE_DRAFT_ROUTE, { agentId, runOn: "bad machine" }, placement), { status: 400 });
  await assert.rejects(post(LIVE_VOICE_DRAFT_ROUTE, { agentId, runOn: AUTO_MACHINE_ID }, placement), { status: 400 });
  await assert.rejects(post(LIVE_VOICE_DRAFT_ROUTE, { agentId, runOn: "unavailable" }, placement), { status: 409 });
  await assert.rejects(post(LIVE_VOICE_DRAFT_ROUTE, { agentId, runOn: runnerId, runtime }, accountPlacement), {
    status: 400,
  });
  await assert.rejects(post(LIVE_VOICE_DRAFT_ROUTE, { agentId, runOn: HOME_MACHINE_ID, runtime }, accounts), {
    status: 403,
  });
  assert.equal(lastReservation, lastAccepted);
  reservationFull = true;
  await assert.rejects(post(LIVE_VOICE_DRAFT_ROUTE, { agentId }), {
    status: 409,
    message: sourceText("error.voice.live.disconnected"),
  });
  reservationFull = false;
  pass(
    "The voice route rejects invalid or unauthorized choices and returns a safe error when it cannot reserve a chat.",
  );
  assert.notEqual(taskId, await reserve({ agentId }));
  const old = [LIVE_VOICE_CAPABILITY];
  assert.deepEqual(await post(LIVE_VOICE_DRAFT_ROUTE, { agentId }, old), { unmatched: true });
  await assert.rejects(post(LIVE_VOICE_THREAD_ROUTES.start, { agentId, taskId, sdp: "offer" }, old));
  await assert.rejects(post(GEMINI_LIVE_ROUTES.ask, { agentId, taskId, text: "wrong owner" }, modern, "second"));
  assert.equal(tasks().length, before);
  pass("Unused calls leave no history. Old servers and other members cannot direct a call to a draft.");
  async function ask(destination: string | null, tag: string) {
    const { id } = await post(GEMINI_LIVE_ROUTES.ask, {
      agentId,
      ...(destination ? { taskId: destination } : {}),
      text: `[turn:${tag}] Hello`,
    });
    assert.ok(typeof id === "string");
    await waitFor(tag, () => h.service.geminiVoiceReply(agentId, latestDelivery));
    assert.deepEqual(await post(GEMINI_LIVE_ROUTES.reply, { id }), { answer: `Done: ${tag}` });
    await assert.rejects(post(GEMINI_LIVE_ROUTES.reply, { id }, modern, "second"));
  }
  await ask(taskId, "fresh");
  await ask(null, "main");
  await ask(taskId, "side");
  assert.equal(tasks().length, before + 1);
  pass("Gemini delivers the first request, main and side replies through the Team API.");
  const { taskId: second } = await post(LIVE_VOICE_DRAFT_ROUTE, { agentId });
  assert.ok(typeof second === "string");
  const start = async (id: string | null) => {
    const result = await post(
      id ? LIVE_VOICE_THREAD_ROUTES.start : LIVE_VOICE_ROUTES.start,
      { agentId, sdp: "offer", ...(id ? { taskId: id } : {}) },
      id ? modern : old,
    );
    assert.equal(result.sdp, "answer");
    assert.ok(typeof result.sessionId === "string");
    return result.sessionId;
  };
  async function speak(tag: string) {
    relay.emit("request", tool(tag));
    await waitFor(tag, () => relay.responses.some((text) => text.includes(`Done: ${tag}`)));
  }
  await start(second);
  await speak("gptFresh");
  const stale = relay.listeners("request")[0];
  assert.ok(stale);
  await start(null);
  stale(tool("stale"));
  await speak("gptMain");
  const sessionId = await start(taskId);
  await speak("gptSide");
  const ended = relay.listeners("request")[0];
  assert.ok(ended);
  await post(LIVE_VOICE_ROUTES.stop, { sessionId });
  ended(tool("ended"));
  assert.equal(sends, 3);
  assert.equal(tasks().length, before + 2);
  const texts = (id: string) =>
    h.service
      .readTask(agentId, id)
      .messages.map((message) => message.text)
      .filter((text) => text.startsWith("Done: "));
  assert.deepEqual(texts(taskId), ["Done: fresh", "Done: side", "Done: gptSide"]);
  assert.deepEqual(texts(second), ["Done: gptFresh"]);
  pass("GPT sends WebRTC offers and routes tools and replies. A switch and stop discard stale calls.");
  assert.equal(turns.get("main"), turns.get("gptMain"));
  assert.equal(turns.get("fresh"), turns.get("side"));
  assert.equal(turns.get("fresh"), turns.get("gptSide"));
  assert.equal(new Set(["main", "fresh", "gptFresh"].map((key) => turns.get(key))).size, 3);
  pass("Each voice call uses the provider session of the selected chat.");
  const original = globalThis.WebSocket;
  const sent: string[] = [];
  let receive: (message: unknown) => void = (message: unknown) => {
    throw new Error(String(message));
  };
  class SocketDouble {
    static OPEN = 1;
    readyState = 1;
    onmessage?: (event: { data: string }) => void;
    send(data: string) {
      sent.push(data);
    }
    close() {}
    constructor() {
      receive = (value: unknown) => this.onmessage?.({ data: JSON.stringify(value) });
    }
  }
  Object.assign(globalThis, { WebSocket: SocketDouble });
  const requests = geminiLiveHostRequests(async (_method, path, decode, body) => {
    assert.ok(body);
    return decode(await post(path, body));
  });
  const call = createGeminiLiveCall({
    port: { ask: requests.ask, reply: requests.reply, token: async () => ({ token: "test" }) },
    target: { agentId, taskId: second },
    audio: { play() {}, stop() {} },
    fullDuplex: true,
    disconnectedMessage: () => "closed",
    onPhase() {},
    onMetrics() {},
    onFail: assert.fail,
  });
  try {
    await call.connect();
    receive({ setupComplete: true });
    const message = {
      toolCall: {
        functionCalls: [{ id: "synthetic", name: "ask_agent", args: { request: "[turn:socket] Check the chat" } }],
      },
    };
    receive(message);
    receive({ serverContent: { turnComplete: true } });
    await waitFor("Gemini socket answer", () => sent.some((value) => value.includes("Done: socket")));
    assert.equal(turns.get("socket"), turns.get("gptFresh"));
    call.close();
    const length = sent.length;
    receive({
      toolCall: { functionCalls: [{ id: "late", name: "ask_agent", args: { request: "[turn:late] Stale" } }] },
    });
    assert.equal(sent.length, length);
    pass("The Gemini socket returns the answer to its own call and discards a late tool.");
  } finally {
    call.close();
    Object.assign(globalThis, { WebSocket: original });
  }
  const mobilePath = "../apps/mobile/src/features/chat/model/local-session";
  const { isLocalSessionId } = await import(mobilePath);
  const target = { id: agentId, serverId: "sample" };
  const routes: Array<{ pathname: string; params: { taskId?: string; messageId?: string } }> = [];
  let dismissals = 0;
  Bun.plugin({
    name: "tablet-router",
    setup(build) {
      build.module("expo-router", () => ({
        loader: "object",
        exports: {
          router: {
            canDismiss: () => true,
            dismissAll: () => {
              dismissals++;
            },
            push: (route: (typeof routes)[number]) => routes.push(route),
          },
          useGlobalSearchParams() {},
          useSegments() {},
        },
      }));
      build.module("expo-crypto", () => ({ loader: "object", exports: { randomUUID: () => crypto.randomUUID() } }));
      build.module("heroui-native/hooks", () => ({ loader: "object", exports: { useThemeColor() {} } }));
      build.module("uniwind", () => ({ loader: "object", exports: { useCSSVariable() {} } }));
    },
  });
  const panePath = "../apps/mobile/src/features/agents/components/chat-list-pane-context";
  const { openSearchedChat, openChatFromPane } = await import(panePath);
  const same = { topChatId: agentId, selectedChatId: agentId };
  openChatFromPane(same, agentId, () => assert.fail("Repeated list row opened"));
  openSearchedChat(null, target, true);
  openSearchedChat(same, target, true);
  openSearchedChat(same, target, true, "message");
  assert.equal(dismissals, 2);
  assert.ok(isLocalSessionId(routes[0]?.params.taskId));
  assert.ok(isLocalSessionId(routes[1]?.params.taskId));
  assert.notEqual(routes[0]?.params.taskId, routes[1]?.params.taskId);
  assert.deepEqual(routes[2]?.params, { agentId, serverId: "sample", messageId: "message" });
  pass("Phone search and same-agent tablet search make separate drafts. Message links keep their destination.");
  const threadPath = "../packages/ui/src/features/conversation/threads";
  const { threadLists } = await import(`${threadPath}/thread-items`);
  const { recentSessions } = await import(`${threadPath}/session-chats`);
  const order = (ids: string[], time: string) => {
    const list = threadLists({
      main: { title: "main", updatedAt: time, status: { kind: "working" } },
      tasks: ids.map((id) => ({ ...tasks()[0], id, updatedAt: "2026-10-10" })),
      activeId: "main",
      draft: false,
      hidden: new Set(),
      waitsFor: () => undefined,
    });
    return recentSessions(list, Date.now()).map((item: { key: string }) => item.key);
  };
  assert.deepEqual(order(["b", "a"], "2026-10-09"), ["a", "b", "main"]);
  assert.deepEqual(order(["a", "b"], "2026-10-11"), ["main", "a", "b"]);
  assert.deepEqual(order(["b", "a"], "2026-10-10"), ["a", "b", "main"]);
  pass("Activity orders open chats. Equal times keep a stable order across refreshes.");
  // The actual tab controller only needs storage. Supply the toast port without loading browser icons.
  Bun.plugin({
    name: "voice-chat-ui",
    setup(build) {
      build.module("@pokebots/ui", () => ({ loader: "object", exports: { TOAST_DURATION: 1000, toast: {} } }));
    },
  });
  const data = new Map<string, string>();
  Object.assign(globalThis, {
    window: {
      localStorage: {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => data.set(key, value),
      },
    },
  });
  const path = "../src/renderer/src/features/agent-threads/agent-thread-tabs";
  const { createAgentThreadTabs } = await import(path);
  const { tabs, dispose } = createRoot((dispose) => ({
    dispose,
    tabs: createAgentThreadTabs({
      serverId: () => "test",
      activeAgentId: () => agentId,
      tasks: {
        snapshot: () => ({ tasks: tasks() }),
        autoPlaceable: () => false,
        showConversations() {},
        conversation: () => ({}),
      },
    }),
  }));
  try {
    tabs.startSearchDraft(agentId);
    flush();
    const previous = tabs.draftId(agentId);
    tabs.setDraftRunOn(agentId, "first");
    flush();
    tabs.startSearchDraft(agentId);
    flush();
    assert.notEqual(tabs.draftId(agentId), previous);
    assert.equal(tabs.draftRunOn(agentId), null);
    tabs.startNew(agentId, previous);
    flush();
    assert.equal(tabs.draftRunOn(agentId), "first");
    tabs.open(agentId, taskId);
    assert.equal(tabs.activeId(agentId), taskId);
    tabs.open(agentId, "main");
    assert.equal(tabs.activeId(agentId), "main");
    pass("Desktop and browser tabs separate repeated searches and restore the draft machine and explicit history.");
  } finally {
    dispose();
  }
  const voicePath = "../src/renderer/src/features/conversation/stores/voice-session-store";
  const { createVoiceSessions } = await import(voicePath);
  const scope = createRoot((dispose) => ({ dispose, calls: createVoiceSessions() }));
  const firstCall = { serverId: "sample", agentId, taskId };
  const nextCall = { ...firstCall, serverId: "other" };
  let released = 0;
  const capture = () => {
    onCleanup(() => {
      released++;
    });
    return {};
  };
  scope.calls.start(firstCall);
  flush();
  scope.calls.open(firstCall, "gemini-live", capture);
  scope.calls.start(nextCall);
  flush();
  assert.equal(released, 1);
  scope.calls.open(nextCall, "codex-live", capture);
  assert.equal(
    scope.calls.open(firstCall, "gemini-live", () => assert.fail("Stale settings opened a call")),
    undefined,
  );
  scope.calls.stop(firstCall);
  assert.equal(scope.calls.running(nextCall), "codex-live");
  scope.dispose();
  assert.equal(released, 2);
  pass("Switching hosts with matching ids releases the microphone. Stale opens and stops do not affect the new call.");
  passed = true;
} finally {
  await runCauseEffect(voice.dispose());
  await h.close();
  writeFileSync(".openbot-build/uniform-voice.json", JSON.stringify({ passed, checks }, null, 2));
}
