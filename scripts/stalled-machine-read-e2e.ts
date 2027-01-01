// Checks the time limit on the machine reads of a joined server: disk, user files, and memory and CPU.
//
// The real `RemoteServerClient` and `TeamWebRtcClientTransport` talk to hosts in this process, over a
// link that takes 200 ms each way. The hosts sign in the client as a real host does.
//   1. A host loses the answers to its first machine reads, and stays connected. The app shows the
//      values again: identical disk reads share one request, so a lost one holds back each later read.
//   2. A slow host answers after 20 seconds, later than a real host does. That read succeeds.
//   3. A write to the first host has no short limit, and no connection closes.
//
// Run: bun scripts/stalled-machine-read-e2e.ts [--wait-seconds=45]
// `--wait-seconds` is how long the app may take to show the lost values again.
// Writes .openbot-build/stalled-machine-read-e2e/report.json.

import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { teamCapabilitiesForProtocol } from "@pokebots/contracts/team-protocol/current";
import { MACHINE_RESOURCES_ROUTES } from "@pokebots/contracts/team-protocol/machine-resources-v1";
import { STORAGE_DISK_ROUTES } from "@pokebots/contracts/team-protocol/storage-disk-v1";
import { STORAGE_USER_FILES_ROUTES } from "@pokebots/contracts/team-protocol/storage-user-files-v1";
import { STORAGE_ROUTES } from "@pokebots/contracts/team-protocol/storage-v1";
import {
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  type TeamProtocolV2Json,
  teamProtocolV2AuthenticationTranscript,
} from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V9 } from "@pokebots/contracts/team-protocol/v9";
import { createPokebotsLogger } from "@pokebots/logging";
import { errorReference } from "@pokebots/user-errors/reference";
import { plugin } from "bun";
import { Effect } from "effect";
import { argument } from "./channel-e2e-support";

const NAME = "stalled-machine-read-e2e";
const OUT = resolve(import.meta.dirname, "..", ".openbot-build", NAME);
const logger = createPokebotsLogger(NAME);
const waitMs = Number(argument("wait-seconds") ?? "45") * 1000;
assert.ok(Number.isFinite(waitMs) && waitMs > 0, "--wait-seconds takes a number.");

const STALLED = "host-stalled";
const SLOW = "host-slow";
const LINK_ONE_WAY_MS = 200;
const SLOW_ANSWER_MS = 20_000;
/** The Usage panel asks for the machine use this often, and not while it waits for an answer. */
const POLL_MS = 5_000;

plugin({
  name: `${NAME}-electron-boundary`,
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => "1.0.0", isPackaged: false, on: () => undefined },
        BrowserWindow: Inert,
        MessageChannelMain: Inert,
        Notification: Inert,
        clipboard: {},
        desktopCapturer: {},
        dialog: {},
        ipcMain: {},
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: {},
        screen: {},
        session: {},
        shell: {},
        systemPreferences: {},
        webContents: {},
      },
    }));
  },
});
const { RemoteServerClient } = await import("../src/main/remote-server-client");
const { TeamWebRtcBridge } = await import("../src/main/team-webrtc-bridge");
const { TeamWebRtcClientTransport } = await import("../src/main/team-webrtc-client-transport");

type Bridge = InstanceType<typeof TeamWebRtcBridge>;
const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const unused = () => Effect.die(new Error("Not used by this check."));
const hostKeys = generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const clientKeys = new Map<string, string>();
const DISK = { freeBytes: 40, totalBytes: 100 };
const ANSWERS = new Map<string, () => TeamProtocolV2Json>([
  [STORAGE_DISK_ROUTES.disk, () => DISK],
  [STORAGE_USER_FILES_ROUTES.disk, () => ({ ...DISK, userBytes: 10 })],
  [
    MACHINE_RESOURCES_ROUTES.metrics,
    () => ({
      diskUsedBytes: 60,
      diskFreeBytes: 40,
      diskTotalBytes: 100,
      memoryAvailableBytes: 50,
      memoryTotalBytes: 100,
      cpuPercent: 10,
      cpuMillicores: 1000,
      checkedAt: new Date().toISOString(),
    }),
  ],
]);

/** The link, with the hosts at its other end. */
class LinkBridge extends TeamWebRtcBridge {
  /** How often each machine read arrived at the host that loses the first answers. */
  readonly arrived = new Map<string, number>();
  readonly #signedIn = new Set<string>();

  override readonly start = () => Effect.void;
  override readonly prepareSignal = () => Effect.void;
  override readonly disconnect = () => Effect.void;
  override readonly connect: Bridge["connect"] = ({ peerId }) =>
    Effect.sync(() => {
      setTimeout(() => {
        this.emit("signalOpen", peerId);
        this.emit("signalReady", peerId);
        this.emit("connected", peerId, { localFingerprint: "LOCAL-FP", remoteFingerprint: "REMOTE-FP" });
      }, LINK_ONE_WAY_MS);
    });
  override readonly send: Bridge["send"] = (hostId, channel, data) =>
    Effect.sync(() => {
      if (typeof data !== "string" || (channel !== "rpc" && channel !== "rpc-bulk")) return;
      setTimeout(() => this.#receive(hostId, channel, data), LINK_ONE_WAY_MS);
    });

  #answer(hostId: string, channel: "rpc" | "rpc-bulk", frame: Parameters<typeof encodeTeamProtocolV2Frame>[0], ms = 0) {
    setTimeout(() => this.emit("data", hostId, channel, encodeTeamProtocolV2Frame(frame)), LINK_ONE_WAY_MS + ms);
  }

  #receive(hostId: string, channel: "rpc" | "rpc-bulk", data: string): void {
    if (channel === "rpc" && !this.#signedIn.has(hostId)) {
      const auth = decodeTeamProtocolV2AuthFrame(data);
      if (auth.type === "auth-init") {
        const hostNonce = "host-nonce-0123456789abcdef";
        const transcript = teamProtocolV2AuthenticationTranscript({
          hostId,
          sessionId: `session-${hostId}`,
          ticket: auth.ticket,
          clientPublicKey: clientKeys.get(hostId) ?? "",
          clientNonce: auth.clientNonce,
          hostNonce,
          clientFingerprint: "LOCAL-FP",
          hostFingerprint: "REMOTE-FP",
        });
        this.#answer(hostId, channel, {
          version: 2,
          type: "auth-ready",
          clientNonce: auth.clientNonce,
          hostNonce,
          signature: sign(null, Buffer.from(transcript), hostKeys.privateKey).toString("base64url"),
        });
      } else if (auth.type === "auth-complete") {
        this.#signedIn.add(hostId);
        this.#answer(hostId, channel, {
          version: 2,
          type: "auth-confirmed",
          clientNonce: auth.clientNonce,
          hostNonce: auth.hostNonce,
        });
      }
      return;
    }
    const request = decodeTeamProtocolV2RpcFrame(data);
    if (request.type !== "request" || !isDynamicRecord(request.payload)) return;
    const path = String(request.payload.path);
    const reply = (status: number, body: TeamProtocolV2Json, ms = 0) =>
      this.#answer(
        hostId,
        channel,
        {
          version: 2,
          type: "response",
          requestId: request.requestId,
          result: { status, body },
        },
        ms,
      );
    if (path === "/v1/compatibility") {
      reply(200, {
        appVersion: "1.0.0",
        protocol: { minimum: 1, maximum: TEAM_PROTOCOL_V9 },
        capabilities: [...teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9)],
      });
      return;
    }
    const answer = ANSWERS.get(path);
    if (answer) {
      const count = (this.arrived.get(`${hostId} ${path}`) ?? 0) + 1;
      this.arrived.set(`${hostId} ${path}`, count);
      if (hostId === SLOW) reply(200, answer(), SLOW_ANSWER_MS);
      else if (count > 1) reply(200, answer());
      return;
    }
    // The host never ends a write.
  }
}

const root = mkdtempSync(join(tmpdir(), `${NAME}-`));
const bridge = new LinkBridge();
const transport = new TeamWebRtcClientTransport({
  bridge,
  listHosts: () => Effect.never,
  startSession: (hostId) =>
    Effect.succeed({ sessionId: `session-${hostId}`, hostId, expiresAt: Date.now() + 3_600_000 }),
  issueTicket: (sessionId, publicKey) => {
    const hostId = sessionId.slice("session-".length);
    clientKeys.set(hostId, publicKey);
    return Effect.succeed({
      ticket: `ticket-${hostId}`,
      signalUrl: "wss://signal.invalid",
      expiresAt: Date.now() + 60_000,
      hostId,
      sessionId,
    });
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
  getPrincipalId: () => "owner",
  controlPlaneUrl: "https://control.invalid",
  downloadHostLogo: unused,
  transferDirectory: root,
});
for (const hostId of [STALLED, SLOW]) transport.pinHostKey(hostId, hostKeys.publicKey);
let disconnects = 0;
transport.on("disconnected", () => {
  disconnects += 1;
});
const client = new RemoteServerClient({
  // Null: the client then assumes the protocol. The transport still reads the one of the host.
  appVersion: null,
  servers: {
    require: (id) => ({
      id,
      name: id,
      role: "owner",
      transport: "webrtc-v2",
      apiUrl: `webrtc://${id}`,
      fingerprint: "",
      username: "owner",
      encryptedToken: "",
      remoteDesktopAvailable: false,
    }),
    token: () => "",
  },
  connections: {
    compatibilityFor: () => null,
    issueFor: () => null,
    setCompatibility: () => undefined,
    clearStaleIssue: () => undefined,
    reportError: () => undefined,
  },
  transport,
});
const post = (serverId: string, path: string, body: Readonly<Record<string, string>> = {}) =>
  Effect.runPromise(client.request(serverId, path, (value) => value, { method: "POST", body }));

interface PolledRead {
  /** The time until the app has a value, or null when it had none within the wait. */
  valueAfterMs: number | null;
  firstReadEndedAfterMs: number | null;
  firstError: string | null;
  requests: number;
}

/** Reads as the Usage panel does: again after each failure, and never while a read is on its way. */
async function poll(path: string): Promise<PolledRead> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const result: PolledRead = { valueAfterMs: null, firstReadEndedAfterMs: null, firstError: null, requests: 0 };
  const run = async () => {
    while (elapsed() < waitMs) {
      try {
        await post(STALLED, path);
        result.valueAfterMs = elapsed();
        return;
      } catch (error) {
        result.firstReadEndedAfterMs ??= elapsed();
        result.firstError ??= errorReference(error) ?? String(error);
      }
      await delay(POLL_MS);
    }
  };
  await Promise.race([run(), delay(waitMs)]);
  result.requests = bridge.arrived.get(`${STALLED} ${path}`) ?? 0;
  return result;
}

interface Report {
  passed: boolean;
  waitMs: number;
  linkRoundTripMs: number;
  reads?: (PolledRead & { path: string })[];
  slow?: { ok: boolean; ms: number; error?: string };
  writeEnded?: boolean;
  disconnects?: number;
  error?: string;
}
const report: Report = { passed: false, waitMs, linkRoundTripMs: 2 * LINK_ONE_WAY_MS };
try {
  await Effect.runPromise(Effect.all([transport.connect(STALLED), transport.connect(SLOW)]));
  let writeEnded = false;
  void post(STALLED, STORAGE_ROUTES.clear, { category: "logs" })
    .catch(() => undefined)
    .finally(() => {
      writeEnded = true;
    });
  const slowStartedAt = performance.now();
  const [slow, ...reads] = await Promise.all([
    Promise.all([...ANSWERS.keys()].map((path) => post(SLOW, path))).then(
      () => ({ ok: true, ms: Math.round(performance.now() - slowStartedAt) }),
      (error: unknown) => ({ ok: false, ms: Math.round(performance.now() - slowStartedAt), error: String(error) }),
    ),
    ...[...ANSWERS.keys()].map(async (path) => ({ path, ...(await poll(path)) })),
  ]);
  Object.assign(report, { reads, slow, writeEnded, disconnects });
  for (const read of reads) {
    assert.ok(read.valueAfterMs !== null, `${read.path} had no value ${waitMs / 1000} s after one lost answer.`);
    assert.equal(read.firstError, "http/504/remote_timeout");
    assert.equal(read.requests, 2, `${read.path} must reach the host again once.`);
  }
  assert.ok(slow.ok, "A host that answers after 20 seconds must not fail.");
  assert.equal(writeEnded, false, "A write must not get the limit of a read.");
  assert.equal(disconnects, 0, "A lost answer must not close the connection.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await Effect.runPromise(transport.stop()).catch(() => undefined);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
logger.info(JSON.stringify(report));
process.exit();
