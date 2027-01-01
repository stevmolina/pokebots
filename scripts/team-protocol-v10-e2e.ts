// Checks Team API protocol 10 (`packages/contracts/src/team-protocol/v10.ts`): capability lists that
// do not repeat the frozen protocol 9 baseline. A real `TeamApiServer` runs on loopback with the real
// team, agent, mailbox and sidebar stores on a temporary profile, and a real `TeamWebRtcHostPeer`
// takes WebRTC frames with no Signal. The checks:
// - The baseline that the registry makes is the frozen fixture, and the protocol 9 list.
// - HTTP: a protocol 9 client gets the protocol 9 list, with no `absent`. A protocol 10 client gets
//   the two lists, and `(baseline - absent) + capabilities` is the same set. `mac-apps-limit-v1` is
//   in `absent` on a Mac host, and in the set on other hosts.
// - HTTP: the desktop client (`RemoteServerClient`) negotiates protocol 10 with this host, and
//   protocol 9 with a host that speaks 1-9 only. It never sends protocol 10 to that host.
// - WebRTC: the web client compatibility read (`readWebHostCompatibility`) gets the full set from this
//   host on protocol 10, and stays on protocol 9 with a protocol 9 host. A protocol 9 peer, such as
//   mobile, gets the protocol 9 list.
// - HTTP and WebRTC: a protocol 10 client that names a baseline capability in `absent` does not get
//   it (`reasoning-efforts-v1`). A malformed list fails closed with `protocol_error`. Over HTTP this is
//   on a route behind the protocol gate: `/v1/compatibility` answers above the gate on purpose.
// - WebRTC: a desktop client sends a burst, reads a chat, marks it read, then sees a deletion.
// - WebRTC: a new desktop session and its first ticket are one account request, and two with an older service.
// - WebRTC: a chat preview (`conversation-preview-v1`) fits its bytes on the wire, starts inside a turn, cuts
//   only between characters and continues as the exact chat. Older peers get the ordinary page.
//   Add --slow-link for a simulated 280 ms round trip and 256 kbit/s per direction.
// Run: `bun scripts/team-protocol-v10-e2e.ts`. Writes .openbot-build/team-protocol-v10-e2e/report.json.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type AgentModelOption,
  type ConversationMessage,
  type ConversationPage,
  LEGACY_AGENT_REASONING_EFFORTS,
} from "@pokebots/contracts/ipc";
import {
  createTeamProtocolV2Request,
  decodeTeamProtocolSupportV9,
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_V1,
  TEAM_PROTOCOL_V1_CAPABILITIES,
  TEAM_PROTOCOL_VERSION_HEADER,
  teamProtocolV2AuthenticationTranscript,
} from "@pokebots/contracts/team-protocol";
import {
  CONVERSATION_PREVIEW_CAPABILITY,
  conversationPreviewPath,
} from "@pokebots/contracts/team-protocol/conversation-preview-v1";
import {
  expandTeamCapabilitiesV10,
  TEAM_POKEBOTS_CAPABILITIES,
  TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES,
  TEAM_WEB_CLIENT_PROTOCOL,
  teamCapabilitiesForProtocol,
  teamCapabilityHeaders,
  teamCapabilityLists,
  teamWebRtcClientProtocol,
} from "@pokebots/contracts/team-protocol/current";
import {
  TEAM_REASONING_EFFORTS,
  TEAM_REASONING_EFFORTS_CAPABILITY,
} from "@pokebots/contracts/team-protocol/reasoning-efforts-v1";
import {
  TEAM_LONG_CAPABILITY_LISTS_CAPABILITY,
  TEAM_PROTOCOL_V9,
  TEAM_PROTOCOL_V9_CAPABILITY_LIMIT,
} from "@pokebots/contracts/team-protocol/v9";
import {
  decodeTeamProtocolSupportV10,
  TEAM_ABSENT_CAPABILITIES_HEADER,
  TEAM_CAPABILITY_BASELINE_CAPABILITY,
  TEAM_PROTOCOL_V10,
} from "@pokebots/contracts/team-protocol/v10";
import { decodeTeamProtocolV10WebRtcHttpResponse } from "@pokebots/contracts/team-protocol/v10-webrtc-adapter";
import { teeLogLines } from "@pokebots/logging";
import { shortConnectionId } from "@pokebots/team-client/connection-log";
import { hostGivesPreviews } from "@pokebots/team-client/conversation-preview";
import { DirectLeaseTable } from "@pokebots/team-client/direct-phone-resume";
import { plugin } from "bun";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { applyDevicePeerNotice } from "../src/main/device-peer-log";
import { decodeConversationPageFromHost } from "../src/main/remote-conversation-decoding";
import type { TeamWebRtcChannel } from "../src/main/team-webrtc-bridge";
import { missingReplyOriginals } from "../src/renderer/src/features/conversation/conversation-merge";
import { readWebHostCompatibility } from "../src/renderer/src/features/web-client/web-host-compatibility";

const OUT = resolve(import.meta.dirname, "../.openbot-build/team-protocol-v10-e2e");
const FIXTURES = resolve(import.meta.dirname, "../packages/contracts/src/team-protocol/fixtures");
const HOST_VERSION = "0.0.0-e2e";
const CLIENT_VERSION = "0.74.0";
const STEP_DEADLINE_MS = 30_000;
const OWNER = { username: "owner-user", password: "owner-password-123" };
const MEMBER = { username: "member-user", password: "member-password-123" };
const MAC_APPS_LIMIT = "mac-apps-limit-v1";

// The main process imports Electron for its windows and IPC. No check here opens a window, so each
// name is inert, and a call to one shows as a missing feature in the failing step.
plugin({
  name: "team-api-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => HOST_VERSION, isPackaged: false, on: () => undefined },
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
const { TeamWebRtcBridge } = await import("../src/main/team-webrtc-bridge");
const { TeamWebRtcClientTransport } = await import("../src/main/team-webrtc-client-transport");
const { TeamWebRtcHostPeer } = await import("../src/main/team-webrtc-host-peer");
const { RemoteWorkflowError } = await import("../src/main/remote-service-effects");
const { RemoteServerClient } = await import("../src/main/remote-server-client");
const { savedConversationRoute } = await import("../src/main/remote-conversation-cache");
const { AGENT_ACCESS_FILE, AgentAccessStore } = await import("../src/main/agent-access-store");

interface Step {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}

const report: {
  passed: boolean;
  host: { appVersion: string; platform: string; port: number | null };
  steps: Step[];
} = { passed: false, host: { appVersion: HOST_VERSION, platform: process.platform, port: null }, steps: [] };

/** Runs one check. `summarize` keeps secrets and live objects out of the report. */
async function step<T>(name: string, run: () => Promise<T>, summarize: (value: T) => unknown = (value) => value) {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    // A bound on failure only: each check waits for its answer, and a missing answer must fail.
    const value = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error(`No result within ${STEP_DEADLINE_MS} ms.`)), STEP_DEADLINE_MS);
      }),
    ]);
    report.steps.push({ name, passed: true, detail: summarize(value) });
    return value;
  } catch (error) {
    report.steps.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    clearTimeout(deadline);
  }
}

/** A value that `JSON.parse` gives: the wire body of a response, a frame or a fixture. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

function fixture(path: string): Json {
  return JSON.parse(readFileSync(join(FIXTURES, path), "utf8"));
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, label: string): JsonObject {
  assert.ok(isRecord(value), `${label} is not an object.`);
  return value;
}

function text(value: unknown, label: string): string {
  assert.equal(typeof value, "string", `${label} is not text.`);
  return String(value);
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort();
}

/** No check needs the browser: a call to it is a failure. */
const unused = () => Effect.die(new Error("Not used by this check."));
const agentBrowser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

interface WireResponse {
  status: number;
  body: unknown;
}

/** One HTTP request with the headers of `protocol`. `headers` adds or replaces headers. */
async function http(
  port: number,
  input: { protocol: number; method?: string; path: string; body?: unknown; token?: string },
  headers: Record<string, string>,
): Promise<WireResponse> {
  const response = await fetch(`http://127.0.0.1:${port}${input.path}`, {
    method: input.method ?? "GET",
    headers: {
      Accept: "application/json",
      [TEAM_PROTOCOL_VERSION_HEADER]: String(input.protocol),
      [TEAM_APP_VERSION_HEADER]: CLIENT_VERSION,
      ...(input.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(input.token ? { Authorization: `Bearer ${input.token}` } : {}),
      ...headers,
    },
    body: input.body === undefined ? null : JSON.stringify(input.body),
  });
  const body = await response.text();
  return { status: response.status, body: body ? JSON.parse(body) : null };
}

/** The bridge of a WebRTC client: frames go to the host peer directly, with no Signal. */
class LoopbackBridge extends TeamWebRtcBridge {
  deliver?: (channel: TeamWebRtcChannel, data: string) => void;
  readonly sent: { peerId: string; channel: TeamWebRtcChannel; data: string }[] = [];
  readonly #waiters = new Set<() => void>();

  override readonly send = (peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer) =>
    Effect.sync(() => {
      if (typeof data === "string") {
        this.sent.push({ peerId, channel, data });
        this.deliver?.(channel, data);
      }
      for (const wake of this.#waiters) wake();
    });

  override readonly disconnectPeer = (peerId: string) =>
    Effect.sync(() => {
      queueMicrotask(() => this.emit("disconnected", peerId));
      for (const wake of this.#waiters) wake();
    });

  /** Waits until `pick` accepts a frame on the RPC channel from index `from`. */
  rpcFrom<T>(from: number, pick: (data: string) => T | null): Promise<T> {
    return new Promise((resolveValue) => {
      const check = () => {
        for (const frame of this.sent.slice(from)) {
          if (frame.channel !== "rpc") continue;
          const value = pick(frame.data);
          if (value === null) continue;
          this.#waiters.delete(check);
          resolveValue(value);
          return;
        }
      };
      this.#waiters.add(check);
      check();
    });
  }
}

function authFrame(data: string) {
  try {
    return decodeTeamProtocolV2AuthFrame(data);
  } catch {
    return null;
  }
}

function rpcResponse(requestId: string) {
  return (data: string) => {
    try {
      const frame = decodeTeamProtocolV2RpcFrame(data);
      return frame.type === "response" && frame.requestId === requestId ? frame : null;
    } catch {
      return null;
    }
  };
}

/**
 * A host of protocols 1-9, as released: it answers the frozen protocol 9 compatibility fixture and
 * refuses a protocol that it does not speak with 426. It records the protocol of each request.
 */
function startProtocol9Host(): Promise<{ server: Server; port: number; protocols: string[]; absent: string[] }> {
  const protocols: string[] = [];
  const absent: string[] = [];
  const support = decodeTeamProtocolSupportV9(fixture("v9/host-compatibility.json"));
  const server = createServer((request, response) => {
    const protocol = String(request.headers[TEAM_PROTOCOL_VERSION_HEADER.toLowerCase()] ?? "");
    protocols.push(protocol);
    const absentHeader = request.headers[TEAM_ABSENT_CAPABILITIES_HEADER.toLowerCase()];
    if (absentHeader !== undefined) absent.push(String(absentHeader));
    response.setHeader("Content-Type", "application/json");
    if (request.url !== "/v1/compatibility") {
      response.writeHead(404).end(JSON.stringify({ error: "Not found.", code: "not_found" }));
    } else if (Number(protocol) > TEAM_PROTOCOL_V9) {
      response
        .writeHead(426)
        .end(JSON.stringify({ error: "Update the host.", code: "host_update_required", host: support }));
    } else {
      // As a released host does: a peer of an older protocol sees only the names of its protocol.
      const known = new Set<string>(teamCapabilitiesForProtocol(Number(protocol) || TEAM_PROTOCOL_V1));
      const capabilities = support.capabilities.filter((capability) => known.has(capability));
      response.writeHead(200).end(JSON.stringify({ ...support, capabilities }));
    }
  });
  return new Promise((resolveHost) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert.ok(address !== null && typeof address === "object");
      resolveHost({ server, port: address.port, protocols, absent });
    });
  });
}

const root = await mkdtemp(join(tmpdir(), "openbot-team-protocol-v10-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const database = new PokebotsDatabase(userData);
const agentStore = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
const access = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
let agents: AgentService | null = null;
let server: InstanceType<typeof TeamApiServer> | null = null;
let protocol9Host: Server | null = null;
const peers: InstanceType<typeof TeamWebRtcHostPeer>[] = [];

try {
  await runCauseEffect(sidebar.initialize());
  // The stores only: `AgentService.initialize` would start the provider CLIs, which no step needs.
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(team.initialize());
  agents = new AgentService({ store: agentStore, mailbox, browser: agentBrowser, sidebarLayout: sidebar });
  const identity = await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
  const source = await runCauseEffect(
    agents.createAgentProfile({ name: "Research", description: "Finds sources.", avatarSeed: "r", avatarHue: null }),
  );
  // No provider runs here, so the host lists the model that a provider would have listed, and the
  // agent is on its highest level. Only a client with `reasoning-efforts-v1` gets these levels.
  const wideModel: AgentModelOption = {
    provider: "codex",
    id: "gpt-5.6-sol",
    name: "GPT-5.6 Sol",
    description: "Reasoning model.",
    defaultReasoningEffort: "none",
    supportedReasoningEfforts: [...TEAM_REASONING_EFFORTS],
  };
  const hostAgents = agents;
  const listAgents = hostAgents.listAgents.bind(hostAgents);
  hostAgents.listModels = () => [wideModel];
  hostAgents.listAgents = () =>
    listAgents().map((agent) =>
      agent.id === source.id ? { ...agent, model: wideModel.id, reasoningEffort: "ultra" } : agent,
    );
  server = new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: {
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
      releaseUserControl: () => {},
      releaseUserControlHeldBy: () => {},
      releaseUserControlRefused: () => {},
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
    },
    sidebarLayout: sidebar,
    agentAccess: access,
    appVersion: HOST_VERSION,
  });
  const port = await Effect.runPromise(server.start());
  report.host.port = port;
  const apiUrl = `http://127.0.0.1:${port}`;

  await step("baseline: the registry makes the frozen protocol 9 list", async () => {
    const frozen = fixture("v10/baseline-capabilities.json");
    assert.deepEqual([...TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES], frozen);
    assert.deepEqual([...teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9)], frozen);
    assert.ok(!TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES.includes(TEAM_CAPABILITY_BASELINE_CAPABILITY));
    return { names: TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES.length };
  });

  const protocol9List = await step(
    "HTTP protocol 9: a protocol 9 client gets the protocol 9 list, with no `absent`",
    async () => {
      const response = await http(
        port,
        { protocol: TEAM_PROTOCOL_V9, path: "/v1/compatibility" },
        { [TEAM_CAPABILITIES_HEADER]: teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9).join(",") },
      );
      assert.equal(response.status, 200);
      assert.ok(!Object.hasOwn(record(response.body, "compatibility"), "absent"), "A protocol 9 answer has `absent`.");
      const support = decodeTeamProtocolSupportV9(response.body);
      assert.deepEqual(support.protocol, { minimum: TEAM_PROTOCOL_V1, maximum: TEAM_PROTOCOL_V10 });
      // In the baseline order, and with no name after protocol 9. Pokebots: the fork capabilities follow
      // the baseline, for an older Pokebots peer on protocol 9.
      const baseline = new Set<string>(TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES);
      assert.deepEqual(support.capabilities, [
        ...TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES.filter((capability) => support.capabilities.includes(capability)),
        ...TEAM_POKEBOTS_CAPABILITIES.filter((capability) => support.capabilities.includes(capability)),
      ]);
      assert.ok(support.capabilities.length <= TEAM_PROTOCOL_V9_CAPABILITY_LIMIT);
      assert.ok(
        support.capabilities.every(
          (capability) => baseline.has(capability) || TEAM_POKEBOTS_CAPABILITIES.some((fork) => fork === capability),
        ),
      );
      assert.ok(support.capabilities.includes(TEAM_LONG_CAPABILITY_LISTS_CAPABILITY));
      assert.equal(support.capabilities.includes(MAC_APPS_LIMIT), process.platform !== "darwin");
      return support.capabilities;
    },
    (capabilities) => ({ names: capabilities.length }),
  );

  const protocol10Set = await step(
    "HTTP protocol 10: the two lists give the full set; `absent` has the baseline names that the host does not serve",
    async () => {
      const response = await http(
        port,
        { protocol: TEAM_PROTOCOL_V10, path: "/v1/compatibility" },
        teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
      );
      assert.equal(response.status, 200);
      const support = decodeTeamProtocolSupportV10(response.body);
      assert.ok(support.capabilities.includes(TEAM_CAPABILITY_BASELINE_CAPABILITY));
      assert.ok(support.capabilities.includes(TEAM_LONG_CAPABILITY_LISTS_CAPABILITY));
      assert.ok(
        support.capabilities.length < protocol9List.length,
        "The protocol 10 `capabilities` list repeats the baseline.",
      );
      const baseline = new Set<string>(TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES);
      assert.ok(support.absent.every((capability) => baseline.has(capability)));
      // `absent` is the baseline less the protocol 9 list of this host.
      assert.deepEqual(
        sorted(support.absent),
        sorted(TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES.filter((capability) => !protocol9List.includes(capability))),
      );
      assert.equal(support.absent.includes(MAC_APPS_LIMIT), process.platform === "darwin");
      const expanded = expandTeamCapabilitiesV10(support);
      assert.equal(expanded.includes(MAC_APPS_LIMIT), process.platform !== "darwin");
      // The same set as protocol 9, and the names after protocol 9. Pokebots: the protocol 9 list also has
      // the fork capabilities, so each name counts once.
      const after9 = support.capabilities.filter((capability) => !baseline.has(capability));
      assert.deepEqual(sorted(expanded), sorted([...new Set([...protocol9List, ...after9])]));
      return { expanded, absent: support.absent, capabilities: support.capabilities };
    },
    ({ absent, capabilities, expanded }) => ({ capabilities, absent, expanded: expanded.length }),
  );

  const desktop = new RemoteServerClient({
    appVersion: CLIENT_VERSION,
    servers: {
      require: () => {
        throw new Error("No stored server is used by this check.");
      },
      token: () => "",
    },
    connections: {
      compatibilityFor: () => null,
      issueFor: () => null,
      setCompatibility: () => {},
      clearStaleIssue: () => {},
      reportError: () => {},
    },
    transport: null,
  });

  await step("HTTP desktop client: negotiates protocol 10 with this host and reads the full set", async () => {
    const compatibility = await Effect.runPromise(desktop.negotiateCompatibility(apiUrl));
    assert.equal(compatibility.negotiatedProtocol, TEAM_PROTOCOL_V10);
    assert.deepEqual(sorted(compatibility.capabilities), sorted(protocol10Set.expanded));
    return { negotiatedProtocol: compatibility.negotiatedProtocol, names: compatibility.capabilities.length };
  });

  const v9Host = await startProtocol9Host();
  protocol9Host = v9Host.server;
  await step("HTTP desktop client: a host of protocols 1-9 gets protocol 9 and no protocol 10 request", async () => {
    const compatibility = await Effect.runPromise(
      desktop.negotiateCompatibility(`http://127.0.0.1:${String(v9Host.port)}`),
    );
    assert.equal(compatibility.negotiatedProtocol, TEAM_PROTOCOL_V9);
    const released = decodeTeamProtocolSupportV9(fixture("v9/host-compatibility.json"));
    assert.deepEqual(compatibility.capabilities, released.capabilities);
    assert.ok(!v9Host.protocols.includes(String(TEAM_PROTOCOL_V10)), `Protocols sent: ${v9Host.protocols.join()}.`);
    assert.deepEqual(v9Host.absent, []);
    return { negotiatedProtocol: compatibility.negotiatedProtocol, protocolsSent: v9Host.protocols };
  });

  // A member that the WebRTC session belongs to, and an HTTP session token.
  const invite = await runCauseEffect(team.createInvite("member"));
  const v1Headers = { [TEAM_CAPABILITIES_HEADER]: TEAM_PROTOCOL_V1_CAPABILITIES.join(",") };
  const joined = await http(
    port,
    { protocol: TEAM_PROTOCOL_V1, method: "POST", path: "/v1/join", body: { inviteToken: invite.token, ...MEMBER } },
    v1Headers,
  );
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const memberId = text(record(record(joined.body, "join").member, "member").id, "member id");
  const login = await http(
    port,
    { protocol: TEAM_PROTOCOL_V1, method: "POST", path: "/v1/auth/login", body: MEMBER },
    v1Headers,
  );
  assert.equal(login.status, 200);
  const token = text(record(login.body, "login").sessionToken, "session token");

  /** The reasoning levels that a request with these capability headers gets. */
  async function effortsOverHttp(headers: Record<string, string>) {
    const models = await http(port, { protocol: TEAM_PROTOCOL_V10, path: "/v1/agents/models", token }, headers);
    assert.equal(models.status, 200, JSON.stringify(models.body));
    assert.ok(Array.isArray(models.body));
    return record(
      models.body.find((entry) => isRecord(entry) && entry.id === wideModel.id),
      "wide model",
    );
  }

  const withoutEfforts = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10).filter(
    (capability) => capability !== TEAM_REASONING_EFFORTS_CAPABILITY,
  );
  await step("HTTP protocol 10: a baseline capability in `absent` is not served to the client", async () => {
    const full = await effortsOverHttp(
      teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
    );
    assert.equal(full.defaultReasoningEffort, "none");
    assert.deepEqual(full.supportedReasoningEfforts, [...TEAM_REASONING_EFFORTS]);
    const headers = teamCapabilityHeaders(TEAM_PROTOCOL_V10, withoutEfforts);
    assert.equal(headers[TEAM_ABSENT_CAPABILITIES_HEADER], TEAM_REASONING_EFFORTS_CAPABILITY);
    const left = await effortsOverHttp(headers);
    assert.equal(left.defaultReasoningEffort, "low");
    assert.deepEqual(left.supportedReasoningEfforts, [...LEGACY_AGENT_REASONING_EFFORTS]);
    return { full: full.defaultReasoningEffort, absent: left.defaultReasoningEffort };
  });

  await step(
    "HTTP protocol 10: a malformed list fails closed with protocol_error on a route behind the protocol gate",
    async () => {
      const invalidName = await http(
        port,
        { protocol: TEAM_PROTOCOL_V10, path: "/v1/agents/models", token },
        {
          ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
          [TEAM_ABSENT_CAPABILITIES_HEADER]: "Not A Name",
        },
      );
      const tooLong = await http(
        port,
        { protocol: TEAM_PROTOCOL_V10, path: "/v1/agents/models", token },
        {
          ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
          [TEAM_ABSENT_CAPABILITIES_HEADER]: Array.from({ length: 300 }, (_, index) => `name-${index}`).join(","),
        },
      );
      for (const response of [invalidName, tooLong]) {
        assert.equal(response.status, 400, JSON.stringify(response.body));
        assert.equal(record(response.body, "400 body").code, "protocol_error");
      }
      // An unknown name in `absent` is ignored: a later baseline can not contain it.
      const unknown = await http(
        port,
        { protocol: TEAM_PROTOCOL_V10, path: "/v1/agents/models", token },
        {
          ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
          [TEAM_ABSENT_CAPABILITIES_HEADER]: "a-name-from-later",
        },
      );
      assert.equal(unknown.status, 200);
      return { invalidName: invalidName.status, tooLong: tooLong.status, unknownName: unknown.status };
    },
  );

  // --- WebRTC ---

  const clientKeys = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const fingerprints = { localFingerprint: "host-fingerprint", remoteFingerprint: "client-fingerprint" };

  async function prepareWebRtc(peerId: string, leases?: DirectLeaseTable) {
    const bridge = new LoopbackBridge();
    const ticket = `ticket-${randomUUID()}`;
    const sessionId = randomUUID();
    const sessionExpiresAt = Math.floor(Date.now() / 1_000) + 3_600;
    const claims = {
      sessionId,
      hostId: identity.serverId,
      userId: `account-${memberId}`,
      membershipId: memberId,
      authEpoch: 1,
      sessionExpiresAt,
      role: "member" as const,
      clientPublicKey: clientKeys.publicKey,
    };
    const peer = new TeamWebRtcHostPeer(
      {
        bridge,
        store: team,
        ...(leases ? { directLeases: leases, allowDirect: () => true } : {}),
        appVersion: HOST_VERSION,
        transferDirectory: join(root, "transfers"),
        pathChanged: () => {},
        verifyClientTicket: (presented) =>
          presented === ticket
            ? Effect.succeed(claims)
            : Effect.fail(new RemoteWorkflowError({ cause: new Error("Unknown ticket.") })),
      },
      { peerId, hostId: identity.serverId, localApiPort: port },
    );
    peers.push(peer);
    const connectionId = randomUUID();
    await Effect.runPromise(
      peer.incoming({
        hostId: identity.serverId,
        connectionId,
        sessionId,
        userId: claims.userId,
        membershipId: memberId,
        role: "member",
        sessionExpiresAt,
      }),
    );
    const clientNonce = randomBytes(32).toString("base64url");
    const transcript = teamProtocolV2AuthenticationTranscript({
      hostId: identity.serverId,
      sessionId,
      ticket,
      clientPublicKey: clientKeys.publicKey,
      clientNonce,
      clientFingerprint: fingerprints.remoteFingerprint,
      hostFingerprint: fingerprints.localFingerprint,
    });
    const init = {
      version: 2 as const,
      type: "auth-init" as const,
      ticket,
      clientPublicKey: clientKeys.publicKey,
      clientNonce,
      signature: sign(null, Buffer.from(transcript), clientKeys.privateKey).toString("base64url"),
    };
    assert.equal(leases?.getBySession(sessionId) ?? null, null);
    return { bridge, init, claims, sessionId, connectionId, peer };
  }

  await step("WebRTC logs the failed handshake check without the client credentials", async () => {
    const failures = ["missing-binding", "verify-ticket", "verify-proof", "check-completion"] as const;
    for (const failure of failures) {
      const peerId = randomUUID();
      const { bridge, init, connectionId } = await prepareWebRtc(peerId);
      if (failure !== "missing-binding") bridge.emit("connected", peerId, fingerprints);
      if (failure === "verify-ticket") init.ticket = randomUUID();
      if (failure === "verify-proof") init.signature = randomBytes(64).toString("base64url");
      const lines: string[] = [];
      const stop = teeLogLines(["device-peer"], (line) => lines.push(line));
      try {
        const closed = once(bridge, "disconnected", { signal: AbortSignal.timeout(5_000) });
        bridge.emit("data", peerId, "rpc", encodeTeamProtocolV2Frame(init));
        if (failure === "check-completion") {
          await bridge.rpcFrom(0, (data) => (authFrame(data)?.type === "auth-ready" ? true : null));
          bridge.emit(
            "data",
            peerId,
            "rpc",
            encodeTeamProtocolV2Frame({
              version: 2,
              type: "auth-complete",
              clientNonce: init.clientNonce,
              hostNonce: randomBytes(32).toString("base64url"),
            }),
          );
        }
        await closed;
        applyDevicePeerNotice({ peerId, deviceEvent: "closed", stage: "channels", connectionState: "connected" });
      } finally {
        stop();
      }
      const log = lines.join("\n");
      assert.ok(log.includes(`"peer":"${shortConnectionId(connectionId)}"`));
      for (const secret of [
        connectionId,
        peerId,
        init.ticket,
        init.signature,
        init.clientNonce,
        init.clientPublicKey,
        "Unknown ticket.",
      ])
        assert.ok(!log.includes(secret), "A private value reached the peer log.");
      assert.ok(log.includes('"stage":"auth"'));
      assert.ok(log.includes(`"authStep":"${failure}"`), `Missing handshake detail: ${failure}`);
    }
    return { failures };
  });

  /** A WebRTC client that Signal connected, after the signed handshake. */
  async function connectWebRtc(peerId: string, leases?: DirectLeaseTable) {
    const { bridge, init, peer, sessionId } = await prepareWebRtc(peerId, leases);
    const { clientNonce } = init;
    bridge.emit("connected", peerId, fingerprints);
    bridge.emit("data", peerId, "rpc", encodeTeamProtocolV2Frame(init));
    const ready = await bridge.rpcFrom(0, (data) => {
      const frame = authFrame(data);
      return frame?.type === "auth-ready" ? frame : null;
    });
    bridge.emit(
      "data",
      peerId,
      "rpc",
      encodeTeamProtocolV2Frame({ version: 2, type: "auth-complete", clientNonce, hostNonce: ready.hostNonce }),
    );
    await bridge.rpcFrom(0, (data) => {
      const frame = authFrame(data);
      return frame?.type === "auth-confirmed" ? frame : null;
    });

    /** One `http.request` with these capability keys. */
    async function call(
      path: string,
      keys: { capabilities: string[]; absent?: string[] },
      page: { pageTag?: string; pageDelta?: boolean } = {},
    ) {
      const requestId = randomUUID();
      const from = bridge.sent.length;
      bridge.emit(
        "data",
        peerId,
        "rpc",
        encodeTeamProtocolV2Frame(
          createTeamProtocolV2Request(requestId, "http.request", { method: "GET", path, body: null, ...keys, ...page }),
        ),
      );
      return bridge.rpcFrom(from, rpcResponse(requestId));
    }
    return { call, peer, sessionId };
  }

  await step("A direct phone read uses the signed-in host peer until its session is revoked", async () => {
    const leases = new DirectLeaseTable();
    const { peer, sessionId } = await connectWebRtc("peer-direct", leases);
    const lease = leases.getBySession(sessionId);
    assert.ok(lease);
    assert.equal(lease.membershipId, memberId);
    const id = randomUUID();
    const request = encodeTeamProtocolV2Frame(
      createTeamProtocolV2Request(id, "http.request", {
        method: "GET",
        path: "/v1/agents",
        body: null,
        ...teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
      }),
    );
    const response = await new Promise<string | null>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Direct read timed out.")), 5000);
      lease.deliver(request, (frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
    });
    assert.ok(response);
    const frame = rpcResponse(id)(response);
    assert.ok(frame && "result" in frame);
    const result = record(frame.result, "direct result");
    assert.equal(result.status, 200);
    assert.ok(Array.isArray(result.body));
    await Effect.runPromise(peer.revokeSession(sessionId));
    assert.equal(leases.getBySession(sessionId), null);
    return { status: result.status, revoked: true };
  });

  const web = await connectWebRtc("peer-web");
  await step("WebRTC web client: protocol 10 with this host, and the full set after a second read", async () => {
    // As `createRemoteTeamPeer` does: the first compatibility read of a connection sends the bootstrap
    // list, and a later one sends the protocol 10 lists of the protocol that it read.
    let known: number | undefined;
    const sent: { capabilities: number; absent: boolean }[] = [];
    const { support, negotiated } = await readWebHostCompatibility(async () => {
      const keys = known !== undefined && known >= TEAM_PROTOCOL_V10 ? known : undefined;
      const lists = teamCapabilityLists(keys, teamCapabilitiesForProtocol(keys));
      sent.push({ capabilities: lists.capabilities.length, absent: lists.absent !== undefined });
      const frame = await web.call("/v1/compatibility", lists);
      assert.ok("result" in frame, JSON.stringify(frame));
      const result = record(frame.result, "result");
      const body = decodeTeamProtocolV10WebRtcHttpResponse("GET", "/v1/compatibility", 200, result.body);
      known =
        teamWebRtcClientProtocol(decodeTeamProtocolSupportV9(body).protocol, TEAM_WEB_CLIENT_PROTOCOL).protocol ??
        undefined;
      return body;
    });
    assert.equal(negotiated.protocol, TEAM_PROTOCOL_V10);
    assert.equal(sent.length, 2, "The web client did not read the protocol 10 lists.");
    assert.deepEqual(sorted(support.capabilities), sorted(protocol10Set.expanded));
    return { protocol: negotiated.protocol, reads: sent, names: support.capabilities.length };
  });

  await step("WebRTC web client: a host of protocols 1-9 stays on protocol 9 with one read", async () => {
    let reads = 0;
    const { support, negotiated } = await readWebHostCompatibility(async () => {
      reads += 1;
      return fixture("v9/host-compatibility.json");
    });
    assert.equal(negotiated.protocol, TEAM_PROTOCOL_V9);
    assert.equal(negotiated.update, null);
    assert.equal(reads, 1);
    return { protocol: negotiated.protocol, reads, names: support.capabilities.length };
  });

  const mobile = await connectWebRtc("peer-mobile");
  await step("WebRTC protocol 9 peer (mobile): gets the protocol 9 list, with no `absent`", async () => {
    const frame = await mobile.call("/v1/compatibility", {
      capabilities: [...teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9)],
    });
    assert.ok("result" in frame, JSON.stringify(frame));
    const body = record(record(frame.result, "result").body, "body");
    assert.ok(!Object.hasOwn(body, "absent"));
    const support = decodeTeamProtocolSupportV9(body);
    assert.deepEqual(support.capabilities, protocol9List);
    assert.deepEqual(teamWebRtcClientProtocol(support.protocol), { protocol: TEAM_PROTOCOL_V9, update: null });
    return { names: support.capabilities.length };
  });

  await step("WebRTC protocol 10: a baseline capability in `absent` is not served to the client", async () => {
    const efforts = async (keys: { capabilities: string[]; absent?: string[] }) => {
      const frame = await web.call("/v1/agents/models", keys);
      assert.ok("result" in frame, JSON.stringify(frame));
      const models = record(frame.result, "result").body;
      assert.ok(Array.isArray(models));
      return record(
        models.find((entry) => isRecord(entry) && entry.id === wideModel.id),
        "wide model",
      );
    };
    const full = await efforts(teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)));
    assert.equal(full.defaultReasoningEffort, "none");
    const lists = teamCapabilityLists(TEAM_PROTOCOL_V10, withoutEfforts);
    assert.deepEqual(lists.absent, [TEAM_REASONING_EFFORTS_CAPABILITY]);
    const left = await efforts(lists);
    assert.equal(left.defaultReasoningEffort, "low");
    assert.deepEqual(left.supportedReasoningEfforts, [...LEGACY_AGENT_REASONING_EFFORTS]);
    return { full: full.defaultReasoningEffort, absent: left.defaultReasoningEffort };
  });

  await step("WebRTC protocol 10: a malformed list fails closed with protocol_error", async () => {
    const frame = await web.call("/v1/compatibility", {
      capabilities: [TEAM_LONG_CAPABILITY_LISTS_CAPABILITY, TEAM_CAPABILITY_BASELINE_CAPABILITY],
      absent: ["Not A Name"],
    });
    assert.ok("error" in frame, `A malformed list got a result: ${JSON.stringify(frame)}.`);
    assert.equal(frame.error.code, "protocol_error");
    return { status: frame.error.status, code: frame.error.code };
  });

  /**
   * The desktop client connected to the host peer over a simulated link. The account service answers a new
   * session with its first ticket, or without one as an older service does.
   */
  async function openLimitedClient(ticketWithSession: boolean) {
    const hostId = identity.serverId;
    const { bridge, claims, sessionId, init } = await prepareWebRtc(hostId);
    // Simulate a full-duplex link at the frame boundary. Only the --slow-link run adds real wait time.
    const limited = process.argv.includes("--slow-link");
    const roundTripMs = limited ? 280 : 0;
    const kbps = limited ? 256 : 0;
    const direction = () => {
      let freeAt = 0;
      return (data: string, deliver: () => void) => {
        if (!limited) return queueMicrotask(deliver);
        const now = performance.now();
        freeAt = Math.max(now, freeAt) + (Buffer.byteLength(data) * 8) / kbps;
        setTimeout(deliver, freeAt - now + roundTripMs / 2);
      };
    };
    const up = direction();
    const down = direction();
    const sent: string[] = [];
    class ClientBridge extends TeamWebRtcBridge {
      override readonly start = () => Effect.void;
      override readonly prepareSignal = () => Effect.void;
      override readonly disconnect = () => Effect.void;
      override readonly connect = () =>
        Effect.sync(() => {
          queueMicrotask(() => {
            bridge.emit("connected", hostId, fingerprints);
            this.emit("signalOpen", hostId);
            this.emit("signalReady", hostId);
            this.emit("connected", hostId, {
              localFingerprint: fingerprints.remoteFingerprint,
              remoteFingerprint: fingerprints.localFingerprint,
            });
          });
        });
      override readonly send = (_id: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer) =>
        Effect.sync(() => {
          if (typeof data !== "string" || (channel !== "rpc" && channel !== "rpc-bulk")) return;
          sent.push(data);
          up(data, () => bridge.emit("data", hostId, channel, data));
        });
    }
    const link = new ClientBridge();
    const accountCalls: string[] = [];
    const ticketFor = (publicKey: string) => {
      claims.clientPublicKey = publicKey;
      return {
        ticket: init.ticket,
        signalUrl: "wss://signal.invalid",
        expiresAt: Date.now() + 60000,
        hostId,
        sessionId,
      };
    };
    bridge.deliver = (channel, data) => {
      if (channel === "rpc" || channel === "rpc-bulk") down(data, () => link.emit("data", hostId, channel, data));
    };
    const client = new TeamWebRtcClientTransport({
      bridge: link,
      listHosts: unused,
      startSession: (_, publicKey) => {
        accountCalls.push("session");
        const session = { sessionId, hostId, expiresAt: Date.now() + 3600000 };
        return Effect.succeed(ticketWithSession ? { ...session, ticket: ticketFor(publicKey) } : session);
      },
      issueTicket: (_, publicKey) => {
        accountCalls.push("ticket");
        return Effect.succeed(ticketFor(publicKey));
      },
      endSession: () => Effect.void,
      createInvite: unused,
      listInvites: unused,
      previewInvite: unused,
      acceptInvite: unused,
      revokeInvite: unused,
      listMembers: unused,
      updateMember: unused,
      removeMember: unused,
      removeOwnedHost: unused,
      getPrincipalId: () => memberId,
      controlPlaneUrl: "https://control.invalid",
      downloadHostLogo: unused,
      transferDirectory: root,
    });
    client.pinHostKey(hostId, identity.publicKey);
    return { hostId, bridge, client, link, sent, accountCalls, limited, roundTripMs, kbps, init, sessionId };
  }

  await step("WebRTC: open a large chat and update its read cursor over a limited link", async () => {
    const { hostId, bridge, client, link, sent, limited, roundTripMs, kbps, init, sessionId } =
      await openLimitedClient(false);
    const lines: string[] = [];
    const stopLog = teeLogLines(["slow-call"], (line) => lines.push(line));
    // A stable mix of words, with different text in each message.
    let seed = 17;
    const words = Array.from({ length: 2048 }, (_, i) => `item-${i}`);
    const messages = Array.from({ length: 50 }, (_, i) => ({
      id: randomUUID(),
      source: "user" as const,
      author: "user" as const,
      createdAt: new Date(1700000000000 + i).toISOString(),
      status: "completed" as const,
      text: Array.from({ length: 460 }, () => {
        seed = Math.imul(seed, 16807) >>> 0;
        return words[seed >>> 21];
      }).join(" "),
    }));
    let unreadCount = 1;
    let activeTurnId: string | null = null;
    const references: Record<string, (typeof messages)[number]> = {};
    // A second chat, so each chat keeps its own page.
    const second = await runCauseEffect(
      hostAgents.createAgentProfile({ name: "Second", description: "Another chat.", avatarSeed: "s", avatarHue: null }),
    );
    const otherMessages = structuredClone(messages.slice(0, 40)).map((message) => ({ ...message, id: randomUUID() }));
    const original = hostAgents.readConversationPageFor;
    hostAgents.readConversationPageFor = (agentId: string) =>
      Effect.succeed({
        agentId,
        threadId: source.threadId,
        activeTurnId,
        revision: 1,
        messages: agentId === source.id ? messages : otherMessages,
        references: agentId === source.id ? references : {},
        pageInfo: { hasOlder: false, olderCursor: null },
        readState: {
          unreadCount,
          firstUnreadMessageId: unreadCount ? (messages.at(-1)?.id ?? null) : null,
          throughMessageId: unreadCount ? null : (messages.at(-1)?.id ?? null),
        },
      });
    const get = (path: string) => Effect.runPromise(client.request(hostId, path));
    const measure = async (operation: () => Promise<void>) => {
      sent.length = 0;
      bridge.sent.length = 0;
      const start = performance.now();
      await operation();
      return {
        ms: Math.round(performance.now() - start),
        requestBytes: sent.reduce((n, d) => n + Buffer.byteLength(d), 0),
        lists: sent.filter((d) => d.includes('"capabilities":')).length,
        responseBytes: bridge.sent.reduce((n, d) => n + Buffer.byteLength(d.data), 0),
      };
    };
    try {
      await get("/v1/compatibility");
      await get("/v1/compatibility");
      link.emit("rpcBulkOpen", hostId);
      const burst = await measure(async () => {
        await Promise.all(Array.from({ length: 12 }, () => get("/v1/agents/models")));
      });
      assert.equal(burst.lists, 1);
      const read = () =>
        measure(async () => {
          const page = record(await get(`/v1/agents/${source.id}/conversation-page?limit=50`), "page");
          assert.equal(record(page.readState, "cursor").unreadCount, unreadCount);
          assert.ok(Array.isArray(page.messages));
          assert.equal(page.messages.length, messages.length);
          for (const [index, message] of messages.entries()) {
            const shown = record(page.messages[index], "message");
            assert.ok(shown.id === message.id && shown.text === message.text);
          }
          assert.equal(page.activeTurnId, activeTurnId);
          const shownReferences = record(page.references, "references");
          assert.deepEqual(sorted(Object.keys(shownReferences)), sorted(Object.keys(references)));
          for (const [id, message] of Object.entries(references))
            assert.ok(record(shownReferences[id], "reference").text === message.text);
          assert.equal(page.keptReferences, undefined);
        });
      const first = await read();
      unreadCount = 0;
      const cursor = await read();
      const repeat = await read();
      messages.pop();
      const changed = await read();
      assert.ok(cursor.responseBytes * 100 < first.responseBytes);
      assert.ok(repeat.responseBytes * 100 < first.responseBytes);
      // A deletion, an edit, a new message and a new quoted original send only themselves.
      const small = (cost: { responseBytes: number }) => cost.responseBytes * 20 < first.responseBytes;
      assert.ok(small(changed), `A deletion sent ${changed.responseBytes} bytes.`);
      const edited = messages[20];
      assert.ok(edited);
      messages[20] = { ...edited, text: "An edited text." };
      const edit = await read();
      assert.ok(small(edit), `An edit sent ${edit.responseBytes} bytes.`);
      messages.shift();
      messages.push({ ...edited, id: randomUUID(), text: "A new message." });
      references[edited.id] = edited;
      const added = await read();
      assert.ok(small(added), `A new message sent ${added.responseBytes} bytes.`);
      activeTurnId = randomUUID();
      const turn = await read();
      assert.ok(small(turn), `A new turn sent ${turn.responseBytes} bytes.`);
      delete references[edited.id];
      const unquoted = await read();
      assert.ok(small(unquoted));
      // Another chat does not replace the page of this one.
      const other = `/v1/agents/${second.id}/conversation-page?limit=50`;
      const otherFirst = await measure(async () => void (await get(other)));
      messages.push({ ...edited, id: randomUUID(), text: "A message after a switch." });
      const back = await read();
      assert.ok(small(back), `The way back sent ${back.responseBytes} bytes.`);
      const otherText = `${otherMessages[0]?.text}`;
      otherMessages.reverse();
      const reversed = record(await get(other), "reversed page").messages;
      assert.ok(Array.isArray(reversed) && record(reversed.at(-1), "last message").text === otherText);
      unreadCount = 1;
      const unread = await read();
      assert.ok(unread.responseBytes * 100 < first.responseBytes);
      await read();
      // Even a current host must return the complete page to a client that did not opt in.
      const legacy = await web.call(
        `/v1/agents/${source.id}/conversation-page?limit=50`,
        teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
      );
      assert.ok("result" in legacy);
      const full = record(legacy.result, "legacy result");
      assert.equal(full.pageTag, undefined);
      assert.equal(full.samePage, undefined);
      assert.ok(Array.isArray(record(full.body, "legacy page").messages));
      // A client of `conversation-page-reuse-v1` alone gets the full changed page. A new connection has
      // no earlier page, so its first answer is full too, also with a tag that another connection got.
      const path = `/v1/agents/${source.id}/conversation-page?limit=50`;
      const keys = teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));
      const answer = async (page: { pageTag: string; pageDelta?: boolean }, peer = web) => {
        const frame = await peer.call(path, keys, page);
        assert.ok("result" in frame);
        return record(frame.result, "page answer");
      };
      const tagged = await answer({ pageTag: "" });
      assert.ok(typeof tagged.pageTag === "string");
      messages.push({ ...edited, id: randomUUID(), text: "One more message." });
      const reuseOnly = await answer({ pageTag: tagged.pageTag });
      assert.equal(reuseOnly.basePage, undefined);
      assert.equal(record(reuseOnly.body, "full page").keptReferences, undefined);
      const stranger = await answer({ pageTag: tagged.pageTag, pageDelta: true }, await connectWebRtc("peer-stranger"));
      assert.equal(stranger.basePage, undefined);
      const delta = await answer({ pageTag: tagged.pageTag, pageDelta: true });
      assert.equal(delta.basePage, tagged.pageTag);
      assert.equal(delta.pageTag, reuseOnly.pageTag);
      const log = lines.join("\n");
      assert.ok(log.includes("WebRTC request sample"));
      assert.ok(log.includes('"reusedPages":'));
      if (limited) {
        assert.ok(log.includes("/v1/agents/:id/conversation-page"));
        for (const field of ["prepareMs", "exchangeMs", "finishMs", "inFlight", "serverMs", "wireMs"])
          assert.ok(log.includes(field));
      }
      for (const secret of [hostId, source.id, init.ticket, sessionId, "item-", messages[0]?.id ?? "missing"])
        assert.ok(!log.includes(secret));
      return { roundTripMs, kbps, burst, first, cursor, repeat, changed, edit, added, turn, back, otherFirst, unread };
    } finally {
      stopLog();
      hostAgents.readConversationPageFor = original;
      await Effect.runPromise(client.stop());
    }
  });

  await step("WebRTC: a new session and its first ticket are one account request", async () => {
    const calls: Record<string, string[]> = {};
    for (const ticketWithSession of [true, false]) {
      const { client, hostId, accountCalls } = await openLimitedClient(ticketWithSession);
      try {
        await Effect.runPromise(client.request(hostId, "/v1/compatibility"));
        calls[ticketWithSession ? "current service" : "older service"] = accountCalls;
      } finally {
        await Effect.runPromise(client.stop());
      }
    }
    assert.deepEqual(calls, { "current service": ["session"], "older service": ["session", "ticket"] });
    return calls;
  });

  /** Seeds a chat of a new agent in the real database. */
  async function seedChat(name: string, messages: (Partial<ConversationMessage> & { id: string; text: string })[]) {
    const agent = await runCauseEffect(
      hostAgents.createAgentProfile({ name, description: name, avatarSeed: "p", avatarHue: null }),
    );
    const seeded = messages.map(
      (message, index): ConversationMessage => ({
        turnId: "one-turn",
        author: "assistant",
        source: "assistant",
        createdAt: new Date(1_700_000_000_000 + index * 1_000).toISOString(),
        status: "completed",
        ...message,
      }),
    );
    database.persistConversation(
      {
        agentId: agent.id,
        threadId: agentStore.ensureThreadIdNow(agent.id),
        activeTurnId: null,
        revision: 0,
        messages: seeded,
      },
      "e2e.seeded",
    );
    return { agentId: agent.id, messages: seeded };
  }
  let wordSeed = 23;
  const vocabulary = Array.from({ length: 2048 }, (_, index) => `item-${index}`);
  const prose = (characters: number) => {
    let body = "";
    while (body.length < characters) {
      wordSeed = Math.imul(wordSeed, 16807) >>> 0;
      body += `${vocabulary[wordSeed >>> 21]} `;
    }
    return body.trim();
  };

  await step("WebRTC: a chat preview fits its bytes, comes first and continues as the exact chat", async () => {
    const opened = await openLimitedClient(true);
    const { client, hostId, link, bridge } = opened;
    const get = (path: string) => Effect.runPromise(client.request(hostId, path));
    /** A preview over the desktop client, which gets a compressed answer, with the bytes of its frame. */
    const preview = async (agentId: string, bytes: number) => {
      const from = bridge.sent.length;
      const startedAt = performance.now();
      const page = decodeConversationPageFromHost(await get(conversationPreviewPath(agentId, bytes)));
      const frames = bridge.sent.slice(from).filter((frame) => frame.data.includes('"response"'));
      assert.equal(frames.length, 1);
      const [frame] = frames;
      assert.ok(frame && Buffer.byteLength(frame.data) <= bytes, `The preview took ${frame?.data.length} bytes.`);
      assert.equal(frame.channel, "rpc");
      assert.ok(page.preview, "The page has no preview details.");
      return { page, preview: page.preview, bytes: Buffer.byteLength(frame.data), ms: performance.now() - startedAt };
    };
    /** Reads the older pages from the preview on, over the ordinary route, and joins them by id. */
    const complete = async (agentId: string, start: ConversationPage) => {
      const messages = [...start.messages];
      let { pageInfo } = start;
      let reads = 0;
      while (pageInfo.hasOlder) {
        reads += 1;
        assert.ok(reads < 20 && pageInfo.olderCursor, "The older pages do not end.");
        const older = decodeConversationPageFromHost(
          await get(
            `/v1/agents/${agentId}/conversation-page?limit=50&before=${encodeURIComponent(pageInfo.olderCursor)}`,
          ),
        );
        const held = new Set(messages.map((message) => message.id));
        messages.unshift(...older.messages.filter((message) => !held.has(message.id)));
        pageInfo = older.pageInfo;
      }
      return messages;
    };
    const same = (got: readonly ConversationMessage[], wanted: readonly ConversationMessage[]) => {
      assert.deepEqual(
        got.map((message) => message.id),
        wanted.map((message) => message.id),
      );
      for (const [index, message] of got.entries()) assert.ok(message.text === wanted[index]?.text, message.id);
    };
    const detail: Record<string, number | Record<string, number>> = {
      roundTripMs: opened.roundTripMs,
      kbps: opened.kbps,
    };
    try {
      await get("/v1/compatibility");
      await get("/v1/compatibility");
      link.emit("rpcBulkOpen", hostId);

      // 50 messages and 210 KB in one turn. The ordinary page keeps a turn whole.
      const seedTurn = (name: string) =>
        seedChat(
          name,
          Array.from({ length: 50 }, (_, index) => ({ id: `turn-${index}`, text: prose(4_200) })),
        );
      const turn = await seedTurn("One turn");
      for (const bytes of [4096, 8192]) {
        const small = await preview(turn.agentId, bytes);
        const { page } = small;
        assert.equal(small.preview.partial, null);
        assert.ok(page.messages.length > 0 && page.messages.length < 50);
        same(page.messages, turn.messages.slice(-page.messages.length));
        assert.ok(page.readState && page.threadId && page.pageInfo.hasOlder);
        same(await complete(turn.agentId, page), turn.messages);
        detail[`one turn, ${bytes}`] = { messages: page.messages.length, bytes: small.bytes, ms: Math.round(small.ms) };
      }
      // The benchmark of the visible time counts on this order, so it is checked more than once.
      // Each time in a chat that the client did not read: the host sends a known page as a short reply.
      const beside: Record<string, number> = {};
      for (let run = 0; run < (opened.limited ? 4 : 1); run += 1) {
        const { agentId } = await seedTurn(`Cold ${run}`);
        const order: string[] = [];
        const startedAt = performance.now();
        const ended = (name: string) => () => {
          order.push(name);
          beside[name] = Math.max(beside[name] ?? 0, Math.round(performance.now() - startedAt));
        };
        await Promise.all([
          get(conversationPreviewPath(agentId, 4096)).then(ended("preview")),
          get(`/v1/agents/${agentId}/conversation-page?limit=50`).then(ended("page")),
        ]);
        if (opened.limited) assert.deepEqual(order, ["preview", "page"]);
      }
      detail["preview beside the full page, slowest"] = beside;

      // The end of one large message, in text where a cut can break a character.
      const marks = "e\u0301\u0323a\u0308";
      const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u{1F44D}\u{1F3FD}\u{1F1E8}\u{1F1F4}";
      const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
      for (const [name, text] of Object.entries({
        "300 KB": prose(300_000),
        emoji: family.repeat(3_000),
        combining: marks.repeat(12_000),
        "right to left": "\u0645\u0631\u062D\u0628\u064B\u0627 \u05E9\u05C1\u05DC\u05D5\u05DD ".repeat(6_000),
      })) {
        const chat = await seedChat(name, [
          { id: "question", text: "Short question" },
          { id: "answer", text },
        ]);
        const small = await preview(chat.agentId, 4096);
        assert.deepEqual(small.preview.partial, { messageId: "answer", textLength: text.length });
        const shown = small.page.messages[0]?.text ?? "";
        assert.equal(small.page.messages.length, 1);
        assert.ok(shown.length > 256 && shown.length < text.length && text.endsWith(shown), name);
        const cut = text.length - shown.length;
        // Not `containing(64)`: at the start of a character, Bun 1.4.2 gives the one before it.
        const starts = [...graphemes.segment(text.slice(cut - 64, cut + 64))].map(({ index }) => index);
        assert.ok(starts.includes(64), `${name}: cut character`);
        same(await complete(chat.agentId, small.page).then((all) => all.slice(0, 1)), chat.messages.slice(0, 1));
        // The full page has the whole text. The preview was never its baseline.
        const full = decodeConversationPageFromHost(await get(`/v1/agents/${chat.agentId}/conversation-page?limit=50`));
        assert.equal(full.preview, undefined);
        same(full.messages, chat.messages);
        detail[name] = { bytes: small.bytes, shown: shown.length, of: text.length };
      }
      const code = await seedChat("Code", [
        { id: "code", text: `Look:\n\`\`\`ts\n${`${prose(80)}\n`.repeat(900)}\`\`\`\nDone.` },
      ]);
      const codeText = (await preview(code.agentId, 4096)).page.messages[0]?.text ?? "";
      assert.ok(codeText.startsWith("```ts\n") && codeText.endsWith("```\nDone."), "The cut code block is not open.");

      // A reply to a deleted message and a reply to a long one. Only the first original is missing.
      const replies = await seedChat("Replies", [
        { id: "long", text: prose(20_000) },
        { id: "reply-long", text: "About the long one", replyToMessageId: "long" },
        { id: "reply-deleted", text: "About the deleted one", replyToMessageId: "deleted" },
      ]);
      const quoted = await preview(replies.agentId, 4096);
      same(quoted.page.messages, replies.messages.slice(1));
      assert.ok((quoted.page.references.long?.text.length ?? 0) <= 280 && quoted.page.references.long?.text);
      assert.deepEqual(quoted.preview.trimmed, ["long"]);
      assert.deepEqual(missingReplyOriginals(quoted.page), { deleted: true });
      const replyToTrimmed = await seedChat("Long reply", [
        { id: "first", text: prose(9_000) },
        { id: "second", text: prose(90_000), replyToMessageId: "first" },
      ]);
      assert.deepEqual(missingReplyOriginals((await preview(replyToTrimmed.agentId, 4096)).page), {});

      // A phone does not inflate: the same limit counts the plain answer.
      const current = teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));
      const plain = await web.call(conversationPreviewPath(turn.agentId, 8192), current);
      assert.ok("result" in plain && Buffer.byteLength(encodeTeamProtocolV2Frame(plain)) <= 8192);
      const refused = await web.call(conversationPreviewPath(turn.agentId, 100), current);
      assert.ok("error" in refused && refused.error.status === 400);

      // Older peers: a client without the capability gets the ordinary page, and a host without it no request.
      const olderClients = [
        await web.call(
          conversationPreviewPath(turn.agentId, 4096),
          teamCapabilityLists(
            TEAM_PROTOCOL_V10,
            teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10).filter((name) => name !== CONVERSATION_PREVIEW_CAPABILITY),
          ),
        ),
        await mobile.call(conversationPreviewPath(turn.agentId, 4096), {
          capabilities: [...teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9)],
        }),
      ];
      for (const frame of olderClients) {
        assert.ok("result" in frame, JSON.stringify(frame).slice(0, 300));
        const page = record(record(frame.result, "result").body, "page");
        assert.ok(!Object.hasOwn(page, "preview"));
        assert.ok(Array.isArray(page.messages) && page.messages.length === 50);
      }
      assert.ok(hostGivesPreviews(protocol10Set.expanded));
      assert.ok(!hostGivesPreviews(protocol9List));
      assert.ok(!hostGivesPreviews(decodeTeamProtocolSupportV9(fixture("v9/host-compatibility.json")).capabilities));
      // The desktop keeps no copy of a preview.
      assert.equal(savedConversationRoute(conversationPreviewPath(turn.agentId, 4096), {}), null);
      return detail;
    } finally {
      await Effect.runPromise(client.stop());
    }
  });

  report.passed = report.steps.every((entry) => entry.passed);
} finally {
  for (const peer of peers) await Effect.runPromise(peer.dispose()).catch(() => undefined);
  if (server) await Effect.runPromise(server.stop()).catch(() => undefined);
  protocol9Host?.close();
  if (agents) await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}

process.stdout.write(`Team API protocol 10 passed. Report: ${join(OUT, "report.json")}\n`);
