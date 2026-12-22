// @vitest-environment node

import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  encodeTeamCapabilitiesV10,
  TEAM_CURRENT_CAPABILITIES,
  teamCapabilitiesForProtocol,
  teamCapabilityLists,
} from "@pokebots/contracts/team-protocol/current";
import { RPC_BULK_CAPABILITY } from "@pokebots/contracts/team-protocol/rpc-bulk-v1";
import {
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  teamProtocolV2AuthenticationTranscript,
} from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => {
  class Inert {}
  return {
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
  };
});

import { RemoteWorkflowError } from "./remote-service-effects";
import { TeamStore } from "./team-store";
import { parseBridgeMessage, TeamWebRtcBridge, type TeamWebRtcChannel } from "./team-webrtc-bridge";
import { TeamWebRtcClientTransport } from "./team-webrtc-client-transport";
import { TeamWebRtcHostPeer } from "./team-webrtc-host-peer";

interface SentFrame {
  peerId: string;
  channel: TeamWebRtcChannel;
  data: string | ArrayBuffer;
}

class FakeBridge extends TeamWebRtcBridge {
  readonly sent: SentFrame[] = [];
  readonly disconnected: string[] = [];
  readonly disconnectedPeers: string[] = [];
  failBulkSend = false;
  failNextBulkSend = false;
  onSend?: (frame: SentFrame) => void;

  override readonly start = Effect.fn("FakeBridge.start")(() => Effect.void);

  override readonly prepareSignal = Effect.fn("FakeBridge.prepareSignal")(() => Effect.void);

  override readonly connect = Effect.fn("FakeBridge.connect")(function* (this: FakeBridge, input: { peerId: string }) {
    yield* Effect.sync(() => {
      queueMicrotask(() => {
        this.emit("signalOpen", input.peerId);
        this.emit("signalReady", input.peerId);
        this.emit("connected", input.peerId, { localFingerprint: "LOCAL-FP", remoteFingerprint: "REMOTE-FP" });
      });
    });
  }).bind(this);

  override readonly disconnect = Effect.fn("FakeBridge.disconnect")((peerId: string) =>
    Effect.sync(() => {
      this.disconnected.push(peerId);
    }),
  );

  override readonly disconnectPeer = Effect.fn("FakeBridge.disconnectPeer")((peerId: string) =>
    Effect.sync(() => {
      this.disconnectedPeers.push(peerId);
      queueMicrotask(() => this.emit("disconnected", peerId));
    }),
  );

  override readonly send = Effect.fn("FakeBridge.send")(function* (
    this: FakeBridge,
    peerId: string,
    channel: TeamWebRtcChannel,
    data: string | ArrayBuffer,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    if (channel === "rpc-bulk" && (this.failBulkSend || this.failNextBulkSend)) {
      this.failNextBulkSend = false;
      this.emit("rpcBulkClosed", peerId);
      return yield* Effect.fail(new RemoteWorkflowError({ cause: new Error("The WebRTC channel is not open.") }));
    }
    const frame: SentFrame = { peerId, channel, data };
    this.sent.push(frame);
    this.onSend?.(frame);
  }).bind(this);
}

async function waitFor<T>(fn: () => T | null | undefined): Promise<T> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    const result = fn();
    if (result !== null && result !== undefined) return result;
    if (Date.now() > deadline) throw new Error("Timed out waiting for async event.");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

describe("Main-process WebRTC rpc / rpc-bulk host & client transport", () => {
  const servers: Server[] = [];
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  async function startHostFixture() {
    const root = await mkdtemp(join(tmpdir(), "pokebots-webrtc-lanes-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const store = new TeamStore(join(root, "team.json"));
    const identity = await Effect.runPromise(store.configure("Test Host", "owner", "password-123"));
    const owner = store.listMembers()[0];
    if (!owner) throw new Error("Missing owner member.");

    const server = createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/v1/agents" || req.url === "/v1/agents/models") {
        res.writeHead(200).end(JSON.stringify([]));
        return;
      }
      res.writeHead(404).end(JSON.stringify({ error: "Not found.", code: "not_found" }));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Invalid HTTP test server address.");

    const bridge = new FakeBridge();
    const clientKeys = generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const peerId = "peer-1";
    const sessionId = randomUUID();
    const ticket = `ticket-${randomUUID()}`;
    const expiresAt = Math.floor(Date.now() / 1_000) + 3_600;
    const claims = {
      sessionId,
      hostId: identity.serverId,
      userId: "user-1",
      membershipId: owner.id,
      authEpoch: 1,
      sessionExpiresAt: expiresAt,
      role: "owner" as const,
      clientPublicKey: clientKeys.publicKey,
    };
    const hostPeer = new TeamWebRtcHostPeer(
      {
        bridge,
        store,
        appVersion: "1.0.0",
        transferDirectory: join(root, "transfers"),
        verifyClientTicket: (presented) =>
          presented === ticket
            ? Effect.succeed(claims)
            : Effect.fail(new RemoteWorkflowError({ cause: new Error("Unknown ticket.") })),
      },
      { peerId, hostId: identity.serverId, localApiPort: address.port },
    );
    cleanups.push(() => Effect.runPromise(hostPeer.dispose()));

    await Effect.runPromise(
      hostPeer.incoming({
        hostId: identity.serverId,
        connectionId: randomUUID(),
        sessionId,
        userId: claims.userId,
        membershipId: owner.id,
        role: "owner",
        sessionExpiresAt: expiresAt,
      }),
    );

    const clientNonce = randomBytes(32).toString("base64url");
    const localFingerprint = "HOST-FP";
    const remoteFingerprint = "CLIENT-FP";
    const signature = sign(
      null,
      Buffer.from(
        teamProtocolV2AuthenticationTranscript({
          hostId: identity.serverId,
          sessionId,
          ticket,
          clientPublicKey: clientKeys.publicKey,
          clientNonce,
          clientFingerprint: remoteFingerprint,
          hostFingerprint: localFingerprint,
        }),
      ),
      clientKeys.privateKey,
    ).toString("base64url");

    const authenticate = async () => {
      bridge.emit("connected", peerId, { localFingerprint, remoteFingerprint });
      bridge.emit(
        "data",
        peerId,
        "rpc",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "auth-init",
          ticket,
          clientPublicKey: clientKeys.publicKey,
          clientNonce,
          signature,
        }),
      );
      const authReady = await waitFor(() => {
        for (const frame of bridge.sent) {
          if (frame.channel !== "rpc" || typeof frame.data !== "string") continue;
          try {
            const decoded = decodeTeamProtocolV2AuthFrame(frame.data);
            if (decoded.type === "auth-ready") return decoded;
          } catch {
            // ignore non-auth frames
          }
        }
        return null;
      });
      bridge.emit(
        "data",
        peerId,
        "rpc",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "auth-complete",
          clientNonce,
          hostNonce: authReady.hostNonce,
        }),
      );
      await waitFor(() =>
        bridge.sent.find((frame) => {
          if (frame.channel !== "rpc" || typeof frame.data !== "string") return false;
          try {
            return decodeTeamProtocolV2AuthFrame(frame.data).type === "auth-confirmed";
          } catch {
            return false;
          }
        }),
      );
    };

    return {
      bridge,
      peerId,
      identity,
      sessionId,
      ticket,
      clientKeys,
      clientNonce,
      remoteFingerprint,
      localFingerprint,
      signature,
      authenticate,
    };
  }

  it("TeamWebRtcHostPeer replies on rpc-bulk when request arrives on rpc-bulk and falls back safely if rpc-bulk fails", async () => {
    const fixture = await startHostFixture();
    await fixture.authenticate();

    const lists = teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));
    const modelsReqId = randomUUID();
    const agentsReqId = randomUUID();
    const fromIndex = fixture.bridge.sent.length;

    fixture.bridge.emit(
      "data",
      fixture.peerId,
      "rpc-bulk",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "request",
        requestId: modelsReqId,
        operation: "http.request",
        payload: {
          method: "GET",
          path: "/v1/agents/models",
          body: null,
          ...lists,
        },
      }),
    );
    fixture.bridge.emit(
      "data",
      fixture.peerId,
      "rpc",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "request",
        requestId: agentsReqId,
        operation: "http.request",
        payload: {
          method: "GET",
          path: "/v1/agents",
          body: null,
          ...lists,
        },
      }),
    );

    const modelsReply = await waitFor(() =>
      fixture.bridge.sent.slice(fromIndex).find((frame) => {
        if (typeof frame.data !== "string") return false;
        try {
          const decoded = decodeTeamProtocolV2RpcFrame(frame.data);
          return decoded.type === "response" && decoded.requestId === modelsReqId;
        } catch {
          return false;
        }
      }),
    );
    const agentsReply = await waitFor(() =>
      fixture.bridge.sent.slice(fromIndex).find((frame) => {
        if (typeof frame.data !== "string") return false;
        try {
          const decoded = decodeTeamProtocolV2RpcFrame(frame.data);
          return decoded.type === "response" && decoded.requestId === agentsReqId;
        } catch {
          return false;
        }
      }),
    );

    expect(modelsReply.channel).toBe("rpc-bulk");
    expect(agentsReply.channel).toBe("rpc");

    fixture.bridge.failNextBulkSend = true;
    const retryReqId = randomUUID();
    const afterIndex = fixture.bridge.sent.length;
    fixture.bridge.emit(
      "data",
      fixture.peerId,
      "rpc-bulk",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "request",
        requestId: retryReqId,
        operation: "http.request",
        payload: {
          method: "GET",
          path: "/v1/agents/models",
          body: null,
          ...lists,
        },
      }),
    );
    const fallbackReply = await waitFor(() =>
      fixture.bridge.sent.slice(afterIndex).find((frame) => {
        if (typeof frame.data !== "string") return false;
        try {
          const decoded = decodeTeamProtocolV2RpcFrame(frame.data);
          return decoded.type === "response" && decoded.requestId === retryReqId;
        } catch {
          return false;
        }
      }),
    );
    expect(fallbackReply.channel).toBe("rpc");
    expect(fixture.bridge.disconnectedPeers).toEqual([]);
  });

  it("TeamWebRtcHostPeer rejects auth frames sent on rpc-bulk without authenticating", async () => {
    const fixture = await startHostFixture();
    fixture.bridge.emit("connected", fixture.peerId, {
      localFingerprint: fixture.localFingerprint,
      remoteFingerprint: fixture.remoteFingerprint,
    });
    fixture.bridge.emit(
      "data",
      fixture.peerId,
      "rpc-bulk",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "auth-init",
        ticket: fixture.ticket,
        clientPublicKey: fixture.clientKeys.publicKey,
        clientNonce: fixture.clientNonce,
        signature: fixture.signature,
      }),
    );

    await waitFor(() => (fixture.bridge.disconnectedPeers.includes(fixture.peerId) ? true : null));
    expect(fixture.bridge.sent).toEqual([]);
  });

  it("TeamWebRtcClientTransport routes bulk requests to rpc-bulk, falls back seamlessly, and rejects auth on rpc-bulk", async () => {
    const root = await mkdtemp(join(tmpdir(), "pokebots-webrtc-client-transport-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));

    const bridge = new FakeBridge();
    const hostKeys = generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const hostId = "host-remote";
    const sessionId = "sess-1";
    const ticket = "ticket-1";
    let dropNextBulkResponse = false;
    let clientPublicKey = "";
    const hostCapabilities: readonly string[] = TEAM_CURRENT_CAPABILITIES;
    expect(hostCapabilities).toContain(RPC_BULK_CAPABILITY);

    const transport = new TeamWebRtcClientTransport({
      bridge,
      listHosts: () => Effect.succeed([]),
      startSession: () => Effect.succeed({ sessionId, hostId, expiresAt: Date.now() + 3_600_000 }),
      issueTicket: (_sid, pubKey) => {
        clientPublicKey = pubKey;
        return Effect.succeed({
          ticket,
          signalUrl: "wss://signal.invalid",
          expiresAt: Date.now() + 60_000,
          hostId,
          sessionId,
        });
      },
      endSession: () => Effect.void,
      createInvite: () => Effect.die(new Error("unused")),
      listInvites: () => Effect.die(new Error("unused")),
      previewInvite: () => Effect.die(new Error("unused")),
      acceptInvite: () => Effect.die(new Error("unused")),
      revokeInvite: () => Effect.die(new Error("unused")),
      listMembers: () => Effect.die(new Error("unused")),
      updateMember: () => Effect.die(new Error("unused")),
      removeMember: () => Effect.die(new Error("unused")),
      removeOwnedHost: () => Effect.die(new Error("unused")),
      getPrincipalId: () => "principal-1",
      controlPlaneUrl: "https://control.invalid",
      downloadHostLogo: () => Effect.die(new Error("unused")),
      transferDirectory: root,
    });
    cleanups.push(() => Effect.runPromise(transport.stop()));
    transport.pinHostKey(hostId, hostKeys.publicKey);

    const disconnected: string[] = [];
    const errors: Array<{ hostId: string; code: string }> = [];
    transport.on("disconnected", (id) => disconnected.push(id));
    transport.on("error", (id, code) => errors.push({ hostId: id, code }));

    const replyAsync = (channel: TeamWebRtcChannel, payload: string) => {
      queueMicrotask(() => bridge.emit("data", hostId, channel, payload));
    };

    bridge.onSend = (frame) => {
      if (typeof frame.data !== "string" || (frame.channel !== "rpc" && frame.channel !== "rpc-bulk")) return;
      let auth: ReturnType<typeof decodeTeamProtocolV2AuthFrame> | null = null;
      try {
        auth = decodeTeamProtocolV2AuthFrame(frame.data);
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
            clientPublicKey,
            clientNonce: auth.clientNonce,
            hostNonce,
            clientFingerprint: "LOCAL-FP",
            hostFingerprint: "REMOTE-FP",
          });
          replyAsync(
            "rpc",
            encodeTeamProtocolV2Frame({
              version: 2,
              type: "auth-ready",
              clientNonce: auth.clientNonce,
              hostNonce,
              signature: sign(null, Buffer.from(transcript), hostKeys.privateKey).toString("base64url"),
            }),
          );
          return;
        }
        if (auth.type === "auth-complete") {
          replyAsync(
            "rpc",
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
      const rpc = decodeTeamProtocolV2RpcFrame(frame.data);
      if (rpc.type !== "request" || rpc.operation !== "http.request") return;
      const payload = rpc.payload;
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return;
      const path = "path" in payload && typeof payload.path === "string" ? payload.path : "";
      if (path === "/v1/compatibility") {
        replyAsync(
          frame.channel,
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "response",
            requestId: rpc.requestId,
            result: {
              status: 200,
              body: {
                appVersion: "1.0.0",
                protocol: { minimum: 1, maximum: 10 },
                ...encodeTeamCapabilitiesV10(TEAM_CURRENT_CAPABILITIES),
              },
            },
          }),
        );
        return;
      }
      if (dropNextBulkResponse && frame.channel === "rpc-bulk") {
        dropNextBulkResponse = false;
        queueMicrotask(() => bridge.emit("rpcBulkClosed", hostId));
        return;
      }
      replyAsync(
        frame.channel,
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "response",
          requestId: rpc.requestId,
          result: { status: 200, body: [] },
        }),
      );
    };

    await Effect.runPromise(transport.connect(hostId));

    // First bulk call while rpcBulk is NOT yet open falls back to rpc cleanly.
    await Effect.runPromise(transport.request(hostId, "/v1/agents/models"));
    expect(bridge.sent.at(-1)?.channel).toBe("rpc");

    // Once rpcBulk opens and host advertised rpc-bulk-v1, bulk requests travel on rpc-bulk while
    // interactive requests stay on rpc.
    bridge.emit("rpcBulkOpen", hostId);
    const beforeLaneSplit = bridge.sent.length;
    await Effect.runPromise(transport.request(hostId, "/v1/agents/models"));
    await Effect.runPromise(transport.request(hostId, "/v1/agents"));
    const splitChannels = bridge.sent.slice(beforeLaneSplit).map((entry) => entry.channel);
    expect(splitChannels).toEqual(["rpc-bulk", "rpc"]);

    // Closing rpc-bulk while a bulk request is in flight transparently retries on rpc without
    // disconnecting the peer.
    dropNextBulkResponse = true;
    const beforeFallback = bridge.sent.length;
    await Effect.runPromise(transport.request(hostId, "/v1/agents/models"));
    expect(bridge.sent.slice(beforeFallback).map((entry) => entry.channel)).toEqual(["rpc-bulk", "rpc"]);
    expect(disconnected).toEqual([]);

    // A lost event ends the connection as a network drop does, so the app connects again by itself. As a
    // protocol error it stopped the server for good, with "The host returned unsafe data".
    const event = (sequence: number) =>
      encodeTeamProtocolV2Frame({ version: 2, type: "event", sequence, payload: { type: "unknown-to-this-build" } });
    bridge.emit("data", hostId, "events", event(1));
    bridge.emit("data", hostId, "events", event(3));
    bridge.emit("data", hostId, "events", event(4));
    await waitFor(() => (disconnected.length > 0 ? true : null));
    expect(disconnected).toEqual([hostId]);
    expect(bridge.disconnected).toEqual([hostId]);
    expect(errors).toEqual([]);
    await Effect.runPromise(transport.connect(hostId));
    await Effect.runPromise(transport.request(hostId, "/v1/agents"));
    bridge.disconnected.length = 0;

    bridge.emit("rpcBulkOpen", hostId);
    bridge.emit(
      "data",
      hostId,
      "rpc-bulk",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "auth-confirmed",
        clientNonce: "bad-client-nonce-0123456",
        hostNonce: "bad-host-nonce-012345678",
      }),
    );
    await waitFor(() => (bridge.disconnected.includes(hostId) ? true : null));
    expect(errors).toContainEqual({ hostId, code: "protocol_error" });
  });

  it("TeamWebRtcHostPeer uses dispatchLocalApi in-process without opening loopback HTTP", async () => {
    const root = await mkdtemp(join(tmpdir(), "pokebots-webrtc-inproc-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const store = new TeamStore(join(root, "team.json"));
    const identity = await Effect.runPromise(store.configure("InProc Host", "owner", "password-123"));
    const owner = store.listMembers()[0];
    if (!owner) throw new Error("Missing owner member.");

    const bridge = new FakeBridge();
    const clientKeys = generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const peerId = "peer-inproc";
    const sessionId = randomUUID();
    const ticket = `ticket-${randomUUID()}`;
    const expiresAt = Math.floor(Date.now() / 1_000) + 3_600;
    const claims = {
      sessionId,
      hostId: identity.serverId,
      userId: "user-1",
      membershipId: owner.id,
      authEpoch: 1,
      sessionExpiresAt: expiresAt,
      role: "owner" as const,
      clientPublicKey: clientKeys.publicKey,
    };
    const dispatched: Array<{ method: string; path: string; hasParsedBody: boolean }> = [];
    const hostPeer = new TeamWebRtcHostPeer(
      {
        bridge,
        store,
        appVersion: "1.0.0",
        transferDirectory: join(root, "transfers"),
        dispatchLocalApi: async (req) => {
          dispatched.push({ method: req.method, path: req.path, hasParsedBody: req.parsedJsonBody !== undefined });
          return {
            status: 200,
            ok: true,
            headers: new Map([["content-type", "application/json; charset=utf-8"]]),
            jsonText: JSON.stringify([]),
            body: null,
            cancel: () => undefined,
          };
        },
        verifyClientTicket: (presented) =>
          presented === ticket
            ? Effect.succeed(claims)
            : Effect.fail(new RemoteWorkflowError({ cause: new Error("Unknown ticket.") })),
      },
      // Deliberately unreachable port: any fallback to fetch("http://127.0.0.1:1") would fail.
      { peerId, hostId: identity.serverId, localApiPort: 1 },
    );
    cleanups.push(() => Effect.runPromise(hostPeer.dispose()));

    await Effect.runPromise(
      hostPeer.incoming({
        hostId: identity.serverId,
        connectionId: randomUUID(),
        sessionId,
        userId: claims.userId,
        membershipId: owner.id,
        role: "owner",
        sessionExpiresAt: expiresAt,
      }),
    );

    const clientNonce = randomBytes(32).toString("base64url");
    const localFingerprint = "HOST-FP";
    const remoteFingerprint = "CLIENT-FP";
    const signature = sign(
      null,
      Buffer.from(
        teamProtocolV2AuthenticationTranscript({
          hostId: identity.serverId,
          sessionId,
          ticket,
          clientPublicKey: clientKeys.publicKey,
          clientNonce,
          clientFingerprint: remoteFingerprint,
          hostFingerprint: localFingerprint,
        }),
      ),
      clientKeys.privateKey,
    ).toString("base64url");

    bridge.emit("connected", peerId, { localFingerprint, remoteFingerprint });
    bridge.emit(
      "data",
      peerId,
      "rpc",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "auth-init",
        ticket,
        clientPublicKey: clientKeys.publicKey,
        clientNonce,
        signature,
      }),
    );
    const authReady = await waitFor(() => {
      for (const frame of bridge.sent) {
        if (frame.channel !== "rpc" || typeof frame.data !== "string") continue;
        try {
          const decoded = decodeTeamProtocolV2AuthFrame(frame.data);
          if (decoded.type === "auth-ready") return decoded;
        } catch {
          // ignore
        }
      }
      return null;
    });
    bridge.emit(
      "data",
      peerId,
      "rpc",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "auth-complete",
        clientNonce,
        hostNonce: authReady.hostNonce,
      }),
    );
    await waitFor(() =>
      bridge.sent.find((frame) => {
        if (frame.channel !== "rpc" || typeof frame.data !== "string") return false;
        try {
          return decodeTeamProtocolV2AuthFrame(frame.data).type === "auth-confirmed";
        } catch {
          return false;
        }
      }),
    );

    const lists = teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));
    const reqId = randomUUID();
    const fromIndex = bridge.sent.length;
    bridge.emit(
      "data",
      peerId,
      "rpc",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "request",
        requestId: reqId,
        operation: "http.request",
        payload: { method: "GET", path: "/v1/agents", body: null, ...lists },
      }),
    );
    const reply = await waitFor(() =>
      bridge.sent.slice(fromIndex).find((frame) => {
        if (typeof frame.data !== "string") return false;
        try {
          const decoded = decodeTeamProtocolV2RpcFrame(frame.data);
          return decoded.type === "response" && decoded.requestId === reqId;
        } catch {
          return false;
        }
      }),
    );
    expect(reply.channel).toBe("rpc");
    expect(dispatched).toEqual([{ method: "GET", path: "/v1/agents", hasParsedBody: false }]);
  });

  it("parseBridgeMessage enforces strict trust-boundary validation on hot and cold bridge messages", () => {
    expect(parseBridgeMessage({ type: "data", peerId: "p1", channel: "rpc", data: "hi" })).toEqual({
      type: "data",
      peerId: "p1",
      channel: "rpc",
      data: "hi",
    });
    const binary = new ArrayBuffer(4);
    expect(parseBridgeMessage({ type: "egress-data", peerId: "p1", data: binary })).toEqual({
      type: "egress-data",
      peerId: "p1",
      data: binary,
    });
    expect(parseBridgeMessage({ type: "command-complete", commandId: "42" })).toEqual({
      type: "command-complete",
      commandId: "42",
    });
    expect(parseBridgeMessage({ type: "ice-path", peerId: "p1", path: "p2p", iceCandidate: "srflx" })).toEqual({
      type: "ice-path",
      peerId: "p1",
      path: "p2p",
      iceCandidate: "srflx",
    });
    for (const invalid of [
      null,
      "raw",
      [],
      { type: 123 },
      { type: "data", peerId: 123, channel: "rpc", data: "hi" },
      { type: "data", peerId: "p1", channel: "evil", data: "hi" },
      { type: "data", peerId: "p1", channel: "rpc", data: { nested: true } },
      { type: "egress-data", peerId: "p1", data: 42 },
      { type: "command-complete", commandId: 99 },
      { type: "command-error", commandId: "1", message: 5 },
      { type: "ice-path", peerId: "p1", path: "direct" },
      { type: "ice-path", peerId: "p1", path: "p2p", iceCandidate: "p2p" },
      { type: "incoming-peer", peerId: "p1", role: "superuser" },
    ]) {
      expect(() => parseBridgeMessage(invalid)).toThrow();
    }
  });
});
