import { generateKeyPairSync, sign } from "node:crypto";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  encodeTeamCapabilitiesV10,
  TEAM_CURRENT_CAPABILITIES,
  teamCapabilitiesForProtocol,
} from "@pokebots/contracts/team-protocol/current";
import { RPC_BULK_CAPABILITY, RPC_BULK_CHANNEL } from "@pokebots/contracts/team-protocol/rpc-bulk-v1";
import {
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  TEAM_PROTOCOL_V2_CHANNELS,
  teamProtocolV2AuthenticationTranscript,
} from "@pokebots/contracts/team-protocol/v2";
import type { TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/webrtc-framing";
import { createRemoteTeamPeer, type RemoteTeamConnectionUpdate } from "@pokebots/team-client/remote-peer";
import { isBulkRpcPath, selectRpcChannel } from "@pokebots/team-client/rpc-lanes";
import { afterEach, describe, expect, it, vi } from "vitest";

type ClientSignalFrame =
  | { type: "hello" }
  | { type: "offer"; sdp: string }
  | { type: "ice-candidate"; candidate: string }
  | { type: "other" };

function parseClientSignalFrame(payload: string): ClientSignalFrame {
  return readClientSignalFrame(JSON.parse(payload));
}

function readClientSignalFrame(value: unknown): ClientSignalFrame {
  if (!isDynamicRecord(value) || !isString(value.type)) return { type: "other" };
  if (value.type === "hello") return { type: "hello" };
  if (value.type === "offer" && isString(value.sdp)) return { type: "offer", sdp: value.sdp };
  if (value.type === "ice-candidate" && isString(value.candidate)) {
    return { type: "ice-candidate", candidate: value.candidate };
  }
  return { type: "other" };
}

function readHttpRequest(payload: TeamProtocolV2Json): { method: string; path: string } | null {
  if (!isDynamicRecord(payload) || !isString(payload.method) || !isString(payload.path)) return null;
  return { method: payload.method, path: payload.path };
}

function requiredItem<T>(items: readonly T[], label: string): T {
  const item = items[0];
  if (item === undefined) throw new Error(label);
  return item;
}

class FakeDataChannel {
  binaryType: BinaryType = "arraybuffer";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  readyState: RTCDataChannelState = "connecting";
  onopen: ((this: FakeDataChannel, ev: Event) => unknown) | null = null;
  onmessage: ((this: FakeDataChannel, ev: MessageEvent) => unknown) | null = null;
  onerror: ((this: FakeDataChannel, ev: Event) => unknown) | null = null;
  onclose: ((this: FakeDataChannel, ev: Event) => unknown) | null = null;
  readonly sent: (string | ArrayBuffer)[] = [];
  readonly listeners = new Map<string, Set<() => void>>();

  constructor(readonly label: string) {}

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string | ArrayBuffer): void {
    if (this.readyState !== "open") throw new Error("Channel is not open.");
    this.sent.push(data);
    this.onClientSend?.(data);
  }

  onClientSend?: (data: string | ArrayBuffer) => void;

  open(): void {
    this.readyState = "open";
    this.onopen?.call(this, new Event("open"));
  }

  receive(data: string | ArrayBuffer): void {
    queueMicrotask(() => {
      this.onmessage?.call(this, new MessageEvent("message", { data }));
    });
  }

  close(): void {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.onclose?.call(this, new Event("close"));
  }
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  iceGatheringState: RTCIceGatheringState = "new";
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescription | null = null;
  remoteDescription: RTCSessionDescription | null = null;
  readonly channels = new Map<string, FakeDataChannel>();
  readonly addedIceCandidates: RTCIceCandidateInit[] = [];
  readonly setRemoteDescriptions: RTCSessionDescriptionInit[] = [];
  onicecandidate:
    | ((ev: { candidate: { candidate: string; sdpMid: string; sdpMLineIndex: number } | null }) => void)
    | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null;
  onicegatheringstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  sctp = { maxMessageSize: 262_144 };

  constructor(readonly config: RTCConfiguration) {
    FakePeerConnection.instances.push(this);
  }

  createDataChannel(label: string): FakeDataChannel {
    const channel = new FakeDataChannel(label);
    this.channels.set(label, channel);
    return channel;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return {
      type: "offer",
      sdp: [
        "v=0",
        "o=- 1 1 IN IP4 127.0.0.1",
        "a=fingerprint:sha-256 AA:AA:AA:AA",
        "a=candidate:1 1 udp 2122260223 192.168.0.168 50000 typ host",
        "a=candidate:2 1 udp 1686052607 198.51.100.9 50001 typ srflx",
        "a=candidate:3 1 udp 41885439 203.0.113.5 50002 typ relay",
      ].join("\r\n"),
    };
  }

  async setLocalDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = {
      type: description.type ?? "offer",
      sdp: description.sdp ?? "",
      toJSON: () => description,
    };
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.setRemoteDescriptions.push(description);
    this.remoteDescription = {
      type: description.type ?? "answer",
      sdp: description.sdp ?? "",
      toJSON: () => description,
    };
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.addedIceCandidates.push(candidate);
  }

  setConfiguration(): void {}
  restartIce(): void {}
  async getStats(): Promise<Map<string, never>> {
    return new Map<string, never>();
  }
  close(): void {
    this.connectionState = "closed";
  }

  emitCandidate(candidate: string): void {
    this.onicecandidate?.({ candidate: { candidate, sdpMid: "0", sdpMLineIndex: 0 } });
  }

  markConnected(): void {
    this.connectionState = "connected";
    this.iceConnectionState = "connected";
    this.onconnectionstatechange?.();
  }
}

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  static onInstanceSend: ((ws: FakeWebSocket, message: ClientSignalFrame) => void) | null = null;
  readyState = FakeWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  readonly sent: ClientSignalFrame[] = [];

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = FakeWebSocket.OPEN;
      this.onopen?.();
    });
  }

  send(payload: string): void {
    const parsed = parseClientSignalFrame(payload);
    this.sent.push(parsed);
    FakeWebSocket.onInstanceSend?.(this, parsed);
  }

  deliver(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  close(code = 1000): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code });
  }
}

describe("RPC lane routing and remote-peer rpc-bulk lifecycle", () => {
  afterEach(() => {
    FakePeerConnection.instances = [];
    FakeWebSocket.instances = [];
    FakeWebSocket.onInstanceSend = null;
    vi.unstubAllGlobals();
  });

  it("assigns bulk history/models/search/storage/analytics routes to rpc-bulk while keeping interactive calls on rpc", () => {
    const bulkRoutes: Array<[string, string]> = [
      ["GET", "/v1/agents/bot-1/conversation?limit=50"],
      ["GET", "/v1/agents/bot-1/conversation-page?before=m1"],
      ["GET", "/v1/direct/conversations/member-1"],
      ["GET", "/v1/direct/conversations/member-1/page?before=m1"],
      ["GET", "/v1/agents/models"],
      ["GET", "/v1/messages/search?q=hello"],
      ["GET", "/v1/analytics?range=7d"],
      ["GET", "/v1/agents/bot-1/analytics"],
      ["GET", "/v1/agents/usage"],
      ["GET", "/v1/agents/bot-1/usage"],
      ["GET", "/v1/attachments/att-1"],
      ["GET", "/v1/attachments/att-1/preview"],
      ["GET", "/v1/shared-files"],
      ["GET", "/v1/workspace-files"],
      ["GET", "/v1/agents/bot-1/avatar"],
      ["GET", "/v1/agents/bot-1/memories"],
      ["GET", "/v1/agents/bot-1/routines"],
      ["GET", "/v1/agents/bot-1/routines/r1/runs"],
      ["POST", "/v1/agent-threads/read-older"],
      ["POST", "/v1/agent-threads/branches"],
      ["POST", "/v1/agent-tasks/read"],
      ["POST", "/v1/agent-tasks/list"],
      ["POST", "/v1/channels/read"],
      ["POST", "/v1/message-pins/read-thread"],
      ["POST", "/v1/providers/model-sources"],
      ["POST", "/v1/agent-fast-mode/models"],
      ["POST", "/v1/agent-speed/models"],
      ["POST", "/v1/model-visibility/listing"],
      ["POST", "/v1/messages/search-threads"],
      ["POST", "/v1/conversation-files/search"],
      ["POST", "/v1/storage/usage"],
      ["POST", "/v1/storage/channel-files"],
      ["POST", "/v1/storage/disk"],
      ["POST", "/v1/storage/user-files"],
      ["POST", "/v1/admin/host/audit"],
      ["POST", "/v1/admin/host/machine/metrics"],
      ["POST", "/v1/instance-transfer/export"],
      ["POST", "/v1/instance-transfer-chunks/export/begin"],
      ["POST", "/v1/workspace-directory"],
      ["POST", "/v1/admin/browser-profiles"],
      ["POST", "/v1/admin/agents/browser-profile"],
      ["POST", "/v1/browser/tab-profiles"],
      ["POST", "/v1/admin/browser-proxies"],
    ];
    for (const [method, path] of bulkRoutes) {
      expect(isBulkRpcPath(path, method), `${method} ${path}`).toBe(true);
      expect(
        selectRpcChannel({
          path,
          method,
          hostCapabilities: TEAM_CURRENT_CAPABILITIES,
          rpcBulkOpen: true,
        }),
        `${method} ${path}`,
      ).toBe("rpc-bulk");
      expect(
        selectRpcChannel({
          path,
          method,
          hostCapabilities: TEAM_CURRENT_CAPABILITIES.filter((cap) => cap !== RPC_BULK_CAPABILITY),
          rpcBulkOpen: true,
        }),
      ).toBe("rpc");
      expect(
        selectRpcChannel({
          path,
          method,
          hostCapabilities: TEAM_CURRENT_CAPABILITIES,
          rpcBulkOpen: false,
        }),
      ).toBe("rpc");
    }

    const interactiveRoutes: Array<[string, string]> = [
      ["GET", "/v1/compatibility"],
      ["GET", "/v1/me"],
      ["GET", "/v1/agents"],
      ["GET", "/v1/agents/status"],
      ["GET", "/v1/agents/conversation-reads"],
      ["GET", "/v1/agents/bot-1"],
      ["POST", "/v1/agents/bot-1/messages"],
      ["POST", "/v1/agents/bot-1/interrupt"],
      ["POST", "/v1/agents/bot-1/conversation/read"],
      ["POST", "/v1/agents/bot-1/conversation/unread"],
      ["POST", "/v1/agents/bot-1/queue"],
      ["POST", "/v1/direct/messages"],
      ["POST", "/v1/direct/conversations/member-1/read"],
      ["POST", "/v1/agent-threads/read"],
      ["POST", "/v1/agent-threads/rename"],
      ["POST", "/v1/agent-tasks/start"],
      ["POST", "/v1/agent-tasks/stop"],
      ["POST", "/v1/prompts/respond"],
      ["POST", "/v1/approvals/respond"],
      ["POST", "/v1/attachments"],
      ["DELETE", "/v1/attachments/att-1"],
      ["POST", "/v1/sidebar-layout/actions"],
      ["POST", "/v1/browser/open"],
      ["POST", "/v1/browser/preview"],
      ["GET", "/v1/browser/display"],
      ["GET", "/v1/browser/tabs"],
      ["GET", "/v1/browser/control"],
      ["POST", "/v1/browser/activate"],
      ["POST", "/v1/browser/navigate"],
      ["POST", "/v1/browser/load"],
      ["POST", "/v1/browser/reload"],
      ["POST", "/v1/browser/close"],
      ["POST", "/v1/browser/view/sessions"],
    ];
    for (const [method, path] of interactiveRoutes) {
      expect(isBulkRpcPath(path, method), `${method} ${path}`).toBe(false);
      expect(
        selectRpcChannel({
          path,
          method,
          hostCapabilities: TEAM_CURRENT_CAPABILITIES,
          rpcBulkOpen: true,
        }),
        `${method} ${path}`,
      ).toBe("rpc");
    }
  });

  async function connectMockPeer(options: {
    hostCapabilities: readonly string[];
    iceTransportPolicy?: RTCIceTransportPolicy;
    autoRespond?: (
      channelName: "rpc" | "rpc-bulk",
      requestId: string,
      method: string,
      path: string,
      send: (responseText: string) => void,
    ) => void;
  }) {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal("RTCPeerConnection", FakePeerConnection);

    const hostKeys = generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const hostId = "host-1";
    const sessionId = "session-1";
    const ticket = "ticket-1";
    const hostFingerprint = "BB:BB:BB:BB";
    const updates: RemoteTeamConnectionUpdate[] = [];
    const rpcFrames: Array<{ channel: "rpc" | "rpc-bulk"; method: string; path: string; requestId: string }> = [];

    const peer = createRemoteTeamPeer(
      {
        current: {
          getBootstrap: async () => ({
            sessionId,
            signalUrl: "wss://signal.example.invalid",
            ticket,
          }),
          endSession: async () => undefined,
          onConnectionUpdate: async (update) => {
            updates.push(update);
          },
          onTeamEvent: async () => undefined,
        },
      },
      { iceTransportPolicy: options.iceTransportPolicy ?? "all" },
    );

    let nextCmd = 1;
    const request = (method: string, path: string, body: TeamProtocolV2Json = null) =>
      peer.execute({ id: `cmd-${nextCmd++}`, type: "request", method, path, body });

    let clientFingerprint = "";
    FakeWebSocket.onInstanceSend = (socket, msg) => {
      if (msg.type === "hello") {
        socket.deliver({
          type: "ready",
          version: 1,
          connectionId: "conn-1",
          resumeToken: "resume-1",
          iceServers: [{ urls: "turns:turn.example.invalid:5349" }],
        });
      } else if (msg.type === "offer") {
        const sdpText = msg.sdp;
        const match = /^a=fingerprint:sha-256\s+([^\r\n]+)$/imu.exec(sdpText);
        clientFingerprint = (match?.[1] ?? "").trim().toUpperCase();
        socket.deliver({
          type: "answer",
          version: 1,
          connectionId: "conn-1",
          channel: "team",
          sdp: [
            "v=0",
            `a=fingerprint:sha-256 ${hostFingerprint}`,
            "a=candidate:1 1 udp 2122260223 192.168.0.168 50000 typ host",
            "a=candidate:2 1 udp 41885439 203.0.113.5 50001 typ relay",
          ].join("\r\n"),
        });
      }
    };

    const connectPromise = peer.execute({
      id: `cmd-${nextCmd++}`,
      type: "connect",
      hostId,
      hostPublicKey: hostKeys.publicKey,
    });

    const waitUntil = async (predicate: () => boolean) => {
      const deadline = Date.now() + 2_000;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error("Timed out waiting for peer condition.");
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
    };

    await waitUntil(
      () =>
        FakeWebSocket.instances.length > 0 &&
        FakePeerConnection.instances.length > 0 &&
        Boolean(FakePeerConnection.instances[0]?.localDescription) &&
        Boolean(FakePeerConnection.instances[0]?.remoteDescription),
    );
    const ws = requiredItem(FakeWebSocket.instances, "Missing signal socket.");
    const pc = requiredItem(FakePeerConnection.instances, "Missing peer connection.");
    const rpcChannel = pc.channels.get(TEAM_PROTOCOL_V2_CHANNELS.rpc);
    const bulkChannel = pc.channels.get(RPC_BULK_CHANNEL);
    if (!rpcChannel || !bulkChannel) throw new Error("RPC channels were not opened.");

    const handleClientRpc = (channelName: "rpc" | "rpc-bulk", raw: string | ArrayBuffer) => {
      if (typeof raw !== "string") return;
      const targetChannel = channelName === "rpc" ? rpcChannel : bulkChannel;
      let auth: ReturnType<typeof decodeTeamProtocolV2AuthFrame> | null = null;
      try {
        auth = decodeTeamProtocolV2AuthFrame(raw);
      } catch {
        auth = null;
      }
      if (auth) {
        if (auth.type === "auth-init") {
          const hostNonce = "host-nonce-0123456789abcdef";
          const transcript = teamProtocolV2AuthenticationTranscript({
            hostId,
            sessionId,
            ticket,
            clientPublicKey: auth.clientPublicKey,
            clientNonce: auth.clientNonce,
            hostNonce,
            clientFingerprint,
            hostFingerprint,
          });
          const signature = sign(null, Buffer.from(transcript), hostKeys.privateKey).toString("base64url");
          rpcChannel.receive(
            encodeTeamProtocolV2Frame({
              version: 2,
              type: "auth-ready",
              clientNonce: auth.clientNonce,
              hostNonce,
              signature,
            }),
          );
          return;
        }
        if (auth.type === "auth-complete") {
          rpcChannel.receive(
            encodeTeamProtocolV2Frame({
              version: 2,
              type: "auth-confirmed",
              clientNonce: auth.clientNonce,
              hostNonce: auth.hostNonce,
            }),
          );
          return;
        }
      }
      const rpc = decodeTeamProtocolV2RpcFrame(raw);
      if (rpc.type !== "request" || rpc.operation !== "http.request") return;
      const payload = readHttpRequest(rpc.payload);
      if (!payload) return;
      rpcFrames.push({ channel: channelName, method: payload.method, path: payload.path, requestId: rpc.requestId });

      if (payload.path === "/v1/compatibility") {
        const supportsV10 = options.hostCapabilities.includes("capability-baseline-v1");
        const body = supportsV10
          ? {
              appVersion: "1.0.0",
              protocol: { minimum: 1, maximum: 10 },
              ...encodeTeamCapabilitiesV10([...options.hostCapabilities]),
            }
          : {
              appVersion: "1.0.0",
              protocol: { minimum: 1, maximum: 9 },
              capabilities: [...options.hostCapabilities],
            };
        targetChannel.receive(
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "response",
            requestId: rpc.requestId,
            result: { status: 200, body },
          }),
        );
        return;
      }
      if (options.autoRespond) {
        options.autoRespond(channelName, rpc.requestId, payload.method, payload.path, (responseText) => {
          targetChannel.receive(responseText);
        });
        return;
      }
      targetChannel.receive(
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "response",
          requestId: rpc.requestId,
          result: {
            status: 200,
            body: [],
          },
        }),
      );
    };

    rpcChannel.onClientSend = (data) => handleClientRpc("rpc", data);
    bulkChannel.onClientSend = (data) => handleClientRpc("rpc-bulk", data);

    pc.markConnected();
    for (const label of [
      TEAM_PROTOCOL_V2_CHANNELS.rpc,
      TEAM_PROTOCOL_V2_CHANNELS.events,
      TEAM_PROTOCOL_V2_CHANNELS.files,
      "openbot.remote-desktop.signal.v1",
      RPC_BULK_CHANNEL,
    ]) {
      pc.channels.get(label)?.open();
    }

    const connectResult = await connectPromise;
    expect(connectResult).toEqual(expect.objectContaining({ ok: true }));
    // Read compatibility first to populate hostCapabilities (same flow as runtime).
    const compatResult = await request("GET", "/v1/compatibility");
    expect(compatResult).toEqual(expect.objectContaining({ ok: true }));

    return { peer, request, pc, ws, rpcChannel, bulkChannel, updates, rpcFrames };
  }

  it("splits bulk RPCs onto rpc-bulk when negotiated, keeps old hosts on rpc, and survives rpc-bulk close", async () => {
    let closeBulkInFlight = false;
    let bulkChannelRef: FakeDataChannel | null = null;
    let rpcChannelRef: FakeDataChannel | null = null;

    const ctx = await connectMockPeer({
      hostCapabilities: TEAM_CURRENT_CAPABILITIES,
      autoRespond: (channelName, requestId, _method, _path, _send) => {
        if (closeBulkInFlight && channelName === "rpc-bulk") {
          closeBulkInFlight = false;
          // Simulate rpc-bulk dropping before answering; client should keep the peer online and retry on rpc.
          queueMicrotask(() => bulkChannelRef?.close());
          return;
        }
        const target = channelName === "rpc" ? rpcChannelRef : bulkChannelRef;
        target?.receive(
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "response",
            requestId,
            result: { status: 200, body: [] },
          }),
        );
      },
    });
    bulkChannelRef = ctx.bulkChannel;
    rpcChannelRef = ctx.rpcChannel;

    await ctx.request("GET", "/v1/agents/models");
    await ctx.request("GET", "/v1/agents");
    expect(ctx.rpcFrames.slice(1)).toEqual([
      expect.objectContaining({ channel: "rpc-bulk", path: "/v1/agents/models" }),
      expect.objectContaining({ channel: "rpc", path: "/v1/agents" }),
    ]);

    // Trigger in-flight rpc-bulk drop -> fallback retries transparently on rpc and keeps peer online.
    closeBulkInFlight = true;
    await expect(ctx.request("GET", "/v1/agents/models")).resolves.toEqual(
      expect.objectContaining({ ok: true, status: 200, body: [] }),
    );
    expect(ctx.rpcFrames.slice(-2)).toEqual([
      expect.objectContaining({ channel: "rpc-bulk", path: "/v1/agents/models" }),
      expect.objectContaining({ channel: "rpc", path: "/v1/agents/models" }),
    ]);
    expect(ctx.updates.some((u) => u.state === "offline")).toBe(false);

    // Subsequent bulk requests continue smoothly over `rpc` while `rpc-bulk` stays closed.
    await ctx.request("GET", "/v1/agents/models");
    expect(ctx.rpcFrames.at(-1)).toEqual(expect.objectContaining({ channel: "rpc", path: "/v1/agents/models" }));
    await ctx.peer.dispose();
  });

  it("never sends rpc-bulk traffic to an older host lacking rpc-bulk-v1 and filters relay ICE candidates", async () => {
    const legacyCapabilities = teamCapabilitiesForProtocol(9).filter((cap) => cap !== RPC_BULK_CAPABILITY);
    const ctx = await connectMockPeer({
      hostCapabilities: legacyCapabilities,
      iceTransportPolicy: "relay",
      autoRespond: (_channelName, requestId, _method, _path, send) => {
        send(
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "response",
            requestId,
            result: { status: 200, body: [] },
          }),
        );
      },
    });

    // Legacy host without rpc-bulk-v1 receives everything on `rpc` even when rpc-bulk DC is open locally.
    await ctx.request("GET", "/v1/agents/models");
    await ctx.request("GET", "/v1/agents");
    expect(ctx.rpcFrames.every((entry) => entry.channel === "rpc")).toBe(true);

    // Offer SDP sent over Signal in relay mode stripped host & srflx lines.
    const sentOffer = ctx.ws.sent.find((msg) => msg.type === "offer");
    const offerSdp = sentOffer?.type === "offer" ? sentOffer.sdp : "";
    expect(offerSdp).not.toContain("192.168.0.168");
    expect(offerSdp).not.toContain("198.51.100.9");
    expect(offerSdp).toContain("203.0.113.5");

    // Incoming answer SDP in relay mode stripped private LAN host candidate.
    expect(String(ctx.pc.setRemoteDescriptions[0]?.sdp)).not.toContain("192.168.0.168");
    expect(String(ctx.pc.setRemoteDescriptions[0]?.sdp)).toContain("203.0.113.5");

    // Outgoing onicecandidate filters local host/srflx candidates before Signal.
    ctx.ws.sent.length = 0;
    ctx.pc.emitCandidate("candidate:1 1 udp 2122260223 192.168.0.168 50000 typ host");
    ctx.pc.emitCandidate("candidate:2 1 udp 2122260223 100.106.73.86 50001 typ host");
    ctx.pc.emitCandidate("candidate:3 1 udp 41885439 203.0.113.5 50002 typ relay");
    const sentCandidates = ctx.ws.sent.filter((frame) => frame.type === "ice-candidate");
    expect(sentCandidates).toHaveLength(1);
    const sentCandidate = sentCandidates[0]?.type === "ice-candidate" ? sentCandidates[0].candidate : "";
    expect(sentCandidate).toContain("203.0.113.5");

    // Incoming coturn-denied candidates never reach addIceCandidate.
    const addedBefore = ctx.pc.addedIceCandidates.length;
    ctx.ws.deliver({
      type: "ice-candidate",
      version: 1,
      connectionId: "conn-1",
      channel: "team",
      candidate: "candidate:4 1 udp 2122260223 172.20.0.2 50003 typ host",
      sdpMid: "0",
      sdpMLineIndex: 0,
    });
    ctx.ws.deliver({
      type: "ice-candidate",
      version: 1,
      connectionId: "conn-1",
      channel: "team",
      candidate: "candidate:5 1 udp 2122260223 169.254.102.248 50004 typ host",
      sdpMid: "0",
      sdpMLineIndex: 0,
    });
    ctx.ws.deliver({
      type: "ice-candidate",
      version: 1,
      connectionId: "conn-1",
      channel: "team",
      candidate: "candidate:6 1 udp 41885439 198.51.100.9 50005 typ relay",
      sdpMid: "0",
      sdpMLineIndex: 0,
    });
    expect(ctx.pc.addedIceCandidates.length).toBe(addedBefore + 1);
    expect(ctx.pc.addedIceCandidates.at(-1)?.candidate).toContain("198.51.100.9");

    await ctx.peer.dispose();
  });
});
