// Verifies and benchmarks Phase 2 WebRTC & transport optimizations end-to-end:
// 1. In-process TeamApiServer.dispatchInternalRequest vs 127.0.0.1 loopback HTTP fetch
// 2. Single-pass RPC frame parse & encodeTeamProtocolV2TrustedFrame vs throw-per-RPC + double decode
// 3. Fast strict parseBridgeMessage vs 35-field Zod schema parse on hot MessagePort envelopes
// 4. TeamWebRtcPayloadDecoder in-order and out-of-order OBW2 fragment reassembly + overlap rejection
//
// Run with: `bun --conditions=browser scripts/perf-phase2-transport-e2e.ts`
// Writes a repeatable JSON report to `.openbot-build/perf-phase2-transport-e2e/report.json`.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  encodeTeamCapabilitiesV10,
  TEAM_CURRENT_CAPABILITIES,
  teamCapabilitiesForProtocol,
  teamCapabilityLists,
} from "@pokebots/contracts/team-protocol/current";
import {
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  encodeTeamProtocolV2TrustedFrame,
} from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { encodeTeamWebRtcPayload, TeamWebRtcPayloadDecoder } from "@pokebots/team-client/webrtc-framing";
import { plugin } from "bun";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

plugin({
  name: "perf-phase2-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => "1.0.0", isPackaged: false, on: () => undefined },
        BrowserWindow: Object.assign(class extends Inert {}, { getAllWindows: () => [] }),
        MessageChannelMain: class extends Inert {},
        Notification: Object.assign(class extends Inert {}, { isSupported: () => false }),
        clipboard: {},
        dialog: {},
        ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: {},
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});

const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");
const { parseBridgeMessage } = await import("../src/main/team-webrtc-bridge-message");

const ROOT = resolve(import.meta.dirname, "..");
const OUT_DIR = resolve(ROOT, ".openbot-build", "perf-phase2-transport-e2e");

const unused = () => Effect.die(new Error("Unused browser method in transport benchmark."));

const stubAgentBrowser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => undefined,
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => undefined,
  onControlChanged: () => () => undefined,
  onDocumentChanged: () => () => undefined,
  clearControls: () => undefined,
  endControl: () => undefined,
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

const stubTeamBrowser: TeamApiBrowser = {
  listTabs: () => [],
  getControlState: () => ({ sessions: [] }),
  open: unused,
  activate: unused,
  navigate: unused,
  reload: unused,
  stop: unused,
  setColorScheme: unused,
  takeUserControl: unused,
  startTeach: unused,
  stopTeach: () => [],
  releaseUserControl: () => undefined,
  releaseUserControlHeldBy: () => undefined,
  releaseUserControlRefused: () => undefined,
  close: unused,
  capturePreview: unused,
  setVisible: unused,
  getDisplayState: () => ({ tabs: [], activeTabId: null }),
  loadUrl: unused,
  isPrivate: () => false,
  startView: unused,
  dispatchViewInput: unused,
  copyViewSelection: unused,
  importSignIn: unused,
};

async function benchInProcessVsLoopback(tempRoot: string) {
  const userData = join(tempRoot, "user-data");
  const home = join(tempRoot, "home");
  await mkdir(userData, { recursive: true });
  await mkdir(home, { recursive: true });

  const database = new PokebotsDatabase(userData);
  const agentStore = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
  const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  const store = new TeamStore(join(userData, "team.json"));
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(store.initialize());
  await runCauseEffect(store.configure("Bench Host", "owner", "password-123"));
  const owner = store.listMembers()[0];
  assert.ok(owner);
  const session = store.openRemoteSession({
    sessionId: "bench-session-1",
    userId: "user-1",
    membershipId: owner.id,
    role: "owner",
    expiresAt: Date.now() + 3_600_000,
  });

  const agents = new AgentService({ store: agentStore, mailbox, browser: stubAgentBrowser, sidebarLayout: sidebar });
  const server = new TeamApiServer({
    appVersion: "1.0.0",
    store,
    agents,
    mailbox,
    browser: stubTeamBrowser,
    sidebarLayout: sidebar,
  });

  const port = await Effect.runPromise(server.start());
  try {
    const caps = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10);
    const encodedCaps = encodeTeamCapabilitiesV10(caps);
    const capSet = new Set<string>(caps);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.sessionToken}`,
      "Content-Type": "application/json",
      "OpenBot-Protocol-Version": String(TEAM_PROTOCOL_V10),
      "OpenBot-App-Version": "1.0.0",
      "OpenBot-Capabilities": encodedCaps.capabilities.join(","),
      ...(encodedCaps.absent.length ? { "OpenBot-Absent-Capabilities": encodedCaps.absent.join(",") } : {}),
    };
    const internalHeaders: Record<string, string> = {
      Authorization: `Bearer ${session.sessionToken}`,
      "Content-Type": "application/json",
      "OpenBot-Protocol-Version": String(TEAM_PROTOCOL_V10),
      "OpenBot-App-Version": "1.0.0",
    };
    const runs = 200;

    // Warmup both paths across authenticated `/v1/agents`
    for (let i = 0; i < 10; i += 1) {
      const r1 = await fetch(`http://127.0.0.1:${port}/v1/agents`, { headers });
      assert.equal(r1.status, 200);
      await r1.json();
      const r2 = await server.dispatchInternalRequest({
        method: "GET",
        path: "/v1/agents",
        headers: internalHeaders,
        protocol: TEAM_PROTOCOL_V10,
        capabilities: capSet,
      });
      assert.equal(r2.status, 200);
      assert.ok(r2.jsonText !== undefined);
      JSON.parse(r2.jsonText);
    }

    const loopbackStart = performance.now();
    for (let i = 0; i < runs; i += 1) {
      const res = await fetch(`http://127.0.0.1:${port}/v1/agents`, { headers });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(Array.isArray(body));
    }
    const loopbackMs = performance.now() - loopbackStart;

    const inProcStart = performance.now();
    for (let i = 0; i < runs; i += 1) {
      const res = await server.dispatchInternalRequest({
        method: "GET",
        path: "/v1/agents",
        headers: internalHeaders,
        protocol: TEAM_PROTOCOL_V10,
        capabilities: capSet,
      });
      assert.equal(res.status, 200);
      assert.ok(res.jsonText !== undefined);
      const body = JSON.parse(res.jsonText);
      assert.ok(Array.isArray(body));
    }
    const inProcMs = performance.now() - inProcStart;

    // Verify 401 auth gate & 404 route parity on internal dispatcher
    const unauth = await server.dispatchInternalRequest({
      method: "GET",
      path: "/v1/agents",
      headers: {
        "OpenBot-Protocol-Version": String(TEAM_PROTOCOL_V10),
        "OpenBot-App-Version": "1.0.0",
        "OpenBot-Capabilities": encodedCaps.capabilities.join(","),
      },
    });
    assert.equal(unauth.status, 401);
    const missing = await server.dispatchInternalRequest({ method: "GET", path: "/v1/does-not-exist", headers });
    assert.equal(missing.status, 404);

    assert.ok(inProcMs < loopbackMs, `Expected in-process dispatch (${inProcMs}ms) < loopback (${loopbackMs}ms)`);
    return {
      requests: runs,
      beforeLoopbackHttpMs: Math.round(loopbackMs * 10) / 10,
      afterInProcessMs: Math.round(inProcMs * 10) / 10,
      speedupX: Math.round((loopbackMs / Math.max(inProcMs, 0.05)) * 10) / 10,
    };
  } finally {
    await Effect.runPromise(server.stop());
    await runCauseEffect(agents.stop()).catch(() => undefined);
    database.close();
  }
}

function benchRpcFrameParsingAndEncoding() {
  const lists = teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));
  const sampleReqFrame = encodeTeamProtocolV2Frame({
    version: 2,
    type: "request",
    requestId: "req-bench-1",
    operation: "http.request",
    payload: {
      method: "GET",
      path: "/v1/agents",
      body: null,
      ...lists,
      capabilitiesKey: "p10",
      compressResponse: true,
    },
  });
  const sampleResObject = {
    version: 2 as const,
    type: "response" as const,
    requestId: "req-bench-1",
    result: {
      status: 200,
      body: Array.from({ length: 40 }, (_, i) => ({
        id: `agent-${i}`,
        name: `Agent ${i}`,
        provider: "claude",
        model: "claude-sonnet-4-6",
        status: "idle",
        capabilities: TEAM_CURRENT_CAPABILITIES.slice(0, 10),
      })),
    },
  };
  const iterations = 2_000;

  // Before pattern: throw-per-RPC via decodeTeamProtocolV2AuthFrame + 2nd JSON.parse + double encode decode
  const beforeStart = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    let auth = null;
    try {
      auth = decodeTeamProtocolV2AuthFrame(sampleReqFrame);
    } catch {
      auth = null;
    }
    assert.equal(auth, null);
    if (sampleReqFrame.includes('"capabilitiesKey"')) {
      JSON.parse(sampleReqFrame);
    }
    const decoded = decodeTeamProtocolV2RpcFrame(sampleReqFrame);
    assert.equal(decoded.type, "request");
    const validated = decodeTeamProtocolV2RpcFrame(sampleResObject);
    const encoded = encodeTeamProtocolV2Frame(validated);
    assert.ok(encoded.length > 0);
  }
  const beforeMs = performance.now() - beforeStart;

  // After pattern: single JSON.parse + type check + decodeTeamProtocolV2RpcFrame(parsed) + encodeTeamProtocolV2TrustedFrame
  const afterStart = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    const parsed = JSON.parse(sampleReqFrame);
    assert.ok(isDynamicRecord(parsed));
    const isAuth =
      parsed.type === "auth-init" ||
      parsed.type === "auth-ready" ||
      parsed.type === "auth-complete" ||
      parsed.type === "auth-confirmed";
    assert.equal(isAuth, false);
    const decoded = decodeTeamProtocolV2RpcFrame(parsed);
    assert.equal(decoded.type, "request");
    const encoded = encodeTeamProtocolV2TrustedFrame(sampleResObject);
    assert.ok(encoded.length > 0);
  }
  const afterMs = performance.now() - afterStart;

  assert.ok(afterMs < beforeMs, `Expected fast frame path (${afterMs}ms) < throw-per-RPC (${beforeMs}ms)`);
  return {
    iterations,
    beforeThrowAndMultiPassMs: Math.round(beforeMs * 10) / 10,
    afterSinglePassMs: Math.round(afterMs * 10) / 10,
    speedupX: Math.round((beforeMs / Math.max(afterMs, 0.05)) * 10) / 10,
  };
}

function benchBridgeMessageValidation() {
  const zodSchema = z
    .object({
      type: z.string().optional(),
      commandId: z.string().optional(),
      peerId: z.string().optional(),
      hostId: z.string().optional(),
      channel: z.enum(["rpc", "rpc-bulk", "events", "files", "desktop"]).optional(),
      data: z.union([z.string(), z.instanceof(ArrayBuffer)]).optional(),
      path: z.enum(["p2p", "relay"]).optional(),
      iceCandidate: z.enum(["host", "srflx", "relay", "unknown"]).optional(),
      code: z.string().optional(),
      message: z.string().optional(),
      terminal: z.boolean().optional(),
      connectionId: z.string().optional(),
      sessionId: z.string().optional(),
      userId: z.string().optional(),
      membershipId: z.string().optional(),
      role: z.enum(["owner", "admin", "member"]).optional(),
      sessionExpiresAt: z.number().int().positive().optional(),
      localFingerprint: z.string().min(1).max(256).optional(),
      remoteFingerprint: z.string().min(1).max(256).optional(),
    })
    .loose();

  const samples = [
    { type: "data", peerId: "peer-1", channel: "rpc", data: '{"version":2,"type":"response","requestId":"1"}' },
    { type: "command-complete", commandId: "1234" },
    { type: "egress-data", peerId: "peer-1", data: "ctrl" },
    { type: "ice-path", peerId: "peer-1", path: "p2p", iceCandidate: "host" },
  ];
  const iterations = 10_000;

  const beforeStart = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    const msg = samples[i % samples.length];
    const parsed = zodSchema.parse(msg);
    assert.ok(parsed.type);
  }
  const beforeMs = performance.now() - beforeStart;

  const afterStart = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    const msg = samples[i % samples.length];
    const parsed = parseBridgeMessage(msg);
    assert.ok(parsed.type);
  }
  const afterMs = performance.now() - afterStart;

  assert.ok(afterMs < beforeMs, `Expected fast bridge validator (${afterMs}ms) < Zod (${beforeMs}ms)`);
  return {
    iterations,
    beforeZodParseMs: Math.round(beforeMs * 10) / 10,
    afterFastValidatorMs: Math.round(afterMs * 10) / 10,
    speedupX: Math.round((beforeMs / Math.max(afterMs, 0.05)) * 10) / 10,
  };
}

function verifyOutOfOrderPayloadDecoder() {
  const payload = "A".repeat(40_000) + "B".repeat(40_000) + "C".repeat(40_000);
  const frames = encodeTeamWebRtcPayload(payload, 16 * 1024, 999);
  assert.ok(frames.length >= 7, `Expected multi-chunk payload, got ${frames.length} chunks`);

  // In-order assembly
  const inOrder = new TeamWebRtcPayloadDecoder();
  let assembled: string | ArrayBuffer | undefined;
  for (const frame of frames) assembled = inOrder.push(frame);
  assert.equal(assembled, payload);

  // Out-of-order assembly (reverse order)
  const outOfOrder = new TeamWebRtcPayloadDecoder();
  assembled = undefined;
  for (const frame of [...frames].reverse()) assembled = outOfOrder.push(frame);
  assert.equal(assembled, payload);

  // Overlapping fragment must still fail closed
  const overlapTest = new TeamWebRtcPayloadDecoder();
  const second = frames[1];
  assert.ok(second !== undefined);
  overlapTest.push(second);
  assert.throws(() => overlapTest.push(second), /overlap/u);

  return { chunks: frames.length, bytes: payload.length, inOrderOk: true, outOfOrderOk: true, overlapRejected: true };
}

async function main() {
  const tempRoot = await mkdtemp(join(tmpdir(), "openbot-perf-phase2-"));
  try {
    const report = {
      createdAt: new Date().toISOString(),
      benchmarks: {
        inProcessVsLoopback: await benchInProcessVsLoopback(tempRoot),
        rpcFrameParsingAndEncoding: benchRpcFrameParsingAndEncoding(),
        bridgeMessageValidation: benchBridgeMessageValidation(),
        payloadDecoderOutOfOrder: verifyOutOfOrderPayloadDecoder(),
      },
    };
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(join(OUT_DIR, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

await main();
