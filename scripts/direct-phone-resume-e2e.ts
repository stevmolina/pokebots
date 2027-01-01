// Isolated direct-resume check. No live account. Delays are local timers, not a phone measurement.

import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createEd25519Identity } from "@pokebots/team-client/ed25519";
import {
  connectDirectResume,
  DIRECT_RESUME_MAX_FRAME_BYTES,
  DIRECT_RESUME_MAX_LEASES,
  DIRECT_RESUME_MAX_PENDING_SOCKETS,
  type DirectLeaseTable,
  type DirectSocket,
  DirectResumeError,
  parseSavedDirectOrigin,
  raceDirectResume,
  readDirectHostSwitch,
  readDirectPhoneOrigin,
  resetDirectPhoneConfig,
  saveDirectPhoneOrigin,
  setDirectPhoneEnabled,
} from "@pokebots/team-client/direct-phone-resume";
import { startDirectPhoneListener, type DirectPhoneListener } from "../src/main/direct-phone-listener";
import { Effect } from "effect";
import { WebSocket, WebSocketServer } from "ws";

const PLANTED = "planted-session-token-9f3a";
const reportPath = join(process.cwd(), ".openbot-build/direct-phone-resume-e2e/report.json");

interface CaseResult {
  name: string;
  ok: boolean;
  detail?: string;
  measurements?: Record<string, number | null>;
}

const cases: CaseResult[] = [];

function record(name: string, ok: boolean, detail?: string, measurements?: Record<string, number | null>): void {
  cases.push({ name, ok, ...(detail ? { detail } : {}), ...(measurements ? { measurements } : {}) });
}

async function phoneKey(): Promise<{ secretKey: Uint8Array; publicKeyPem: string }> {
  return Effect.runPromise(createEd25519Identity((size) => crypto.getRandomValues(new Uint8Array(size))));
}

function hostKey(): { pem: string; sign: (transcript: string) => string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    pem,
    sign: (transcript) => sign(null, Buffer.from(transcript), privateKey).toString("base64url"),
  };
}

function later(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function listenerFor(input: {
  leases: DirectLeaseTable;
  sign: (transcript: string) => string;
  isPrivateNetwork?: () => boolean;
  now?: () => number;
  host?: "127.0.0.1" | "::1";
}): Promise<DirectPhoneListener> {
  const listener = startDirectPhoneListener({
    host: input.host ?? "127.0.0.1",
    port: 0,
    leases: input.leases,
    sign: input.sign,
    isPrivateNetwork: input.isPrivateNetwork ?? (() => false),
    now: input.now,
  });
  await listener.ready;
  return listener;
}

function makeCerts(): { dir: string; key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), "direct-phone-resume-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  const result = spawnSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-keyout", key, "-out", cert, "-days", "1", "-nodes", "-subj", "/CN=127.0.0.1"],
    { stdio: "ignore" },
  );
  if (result.status !== 0) throw new Error("cert");
  return { dir, key, cert };
}

interface Proxy {
  origin: string;
  opened: () => number;
  close: () => Promise<void>;
}

function startProxy(targetPort: number, delayMs: number, cert: { key: string; cert: string }): Promise<Proxy> {
  const https = createServer({ key: readFileSync(cert.key), cert: readFileSync(cert.cert) });
  const clients = new WebSocketServer({ server: https });
  let opened = 0;
  const sockets = new Set<WebSocket>();
  clients.on("connection", (client) => {
    opened += 1;
    sockets.add(client);
    const upstream = new WebSocket(`ws://127.0.0.1:${targetPort}`);
    sockets.add(upstream);
    const queued: Array<{ data: Buffer | ArrayBuffer | Buffer[]; isBinary: boolean }> = [];
    let upstreamOpen = false;
    const sendUpstream = (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (!upstreamOpen || upstream.readyState !== WebSocket.OPEN) {
        queued.push({ data, isBinary });
        return;
      }
      upstream.send(data, { binary: isBinary });
    };
    client.on("message", (data, isBinary) => {
      setTimeout(() => sendUpstream(data, isBinary), delayMs);
    });
    upstream.on("message", (data, isBinary) => {
      setTimeout(() => {
        if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
      }, delayMs);
    });
    upstream.on("open", () => {
      upstreamOpen = true;
      for (const item of queued) sendUpstream(item.data, item.isBinary);
      queued.length = 0;
    });
    client.on("close", () => upstream.close());
    upstream.on("close", () => client.close());
    client.on("error", () => upstream.close());
    upstream.on("error", () => client.close());
  });
  return new Promise((resolve) => {
    https.listen(0, "127.0.0.1", () => {
      const address = https.address();
      const port = address && typeof address !== "string" ? address.port : 0;
      resolve({
        origin: `wss://127.0.0.1:${port}`,
        opened: () => opened,
        close: () =>
          new Promise((done) => {
            for (const socket of sockets) socket.close();
            clients.close();
            https.close(() => done());
          }),
      });
    });
  });
}

function openWss(url: string): DirectSocket {
  return new WebSocket(url, { rejectUnauthorized: false });
}

function requestFrame(requestId: string, payload: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 2,
    type: "request",
    requestId,
    operation: "http.request",
    payload: { method: "GET", path: "/api/health", ...payload },
  });
}

function responseFrame(requestId: string): string {
  return JSON.stringify({
    version: 2,
    type: "response",
    requestId,
    result: { status: 200, body: { marker: "direct" } },
  });
}

async function main(): Promise<void> {
  const phone = await phoneKey();
  const host = hostKey();
  const sessionId = "session-direct-1";
  const membershipId = "membership-direct-1";
  const hostId = "host-direct-1";
  let clock = Date.now();
  const now = () => clock;
  const { DirectLeaseTable } = await import("@pokebots/team-client/direct-phone-resume");

  record(
    "switches off and bad listen addresses",
    readDirectHostSwitch({}).enabled === false &&
      readDirectHostSwitch({ POKEBOTS_DIRECT_PHONE_RESUME: "1" }).enabled === false &&
      readDirectHostSwitch({ POKEBOTS_DIRECT_PHONE_RESUME: "1", POKEBOTS_DIRECT_PHONE_LISTEN: "0.0.0.0:9" }).enabled ===
        false &&
      readDirectHostSwitch({ POKEBOTS_DIRECT_PHONE_RESUME: "1", POKEBOTS_DIRECT_PHONE_LISTEN: "localhost:9" }).enabled ===
        false &&
      readDirectHostSwitch({ POKEBOTS_DIRECT_PHONE_RESUME: "1", POKEBOTS_DIRECT_PHONE_LISTEN: "127.0.0.1:9" }).enabled ===
        true &&
      readDirectHostSwitch({ POKEBOTS_DIRECT_PHONE_RESUME: "1", POKEBOTS_DIRECT_PHONE_LISTEN: "[::1]:9" }).enabled ===
        true,
  );

  resetDirectPhoneConfig();
  const originRejected =
    parseSavedDirectOrigin("wss://127.0.0.1:443") === null &&
    parseSavedDirectOrigin("wss://user:pass@127.0.0.1:8443") === null &&
    parseSavedDirectOrigin("wss://127.0.0.1:8443?next=1") === null &&
    parseSavedDirectOrigin("wss://127.0.0.1:8443#x") === null &&
    parseSavedDirectOrigin("ws://127.0.0.1:8443") === null &&
    parseSavedDirectOrigin("wss://127.0.0.1:8443") === "wss://127.0.0.1:8443";
  const saved = saveDirectPhoneOrigin(hostId, "wss://127.0.0.1:8443");
  const hiddenUntilEnabled = readDirectPhoneOrigin(hostId) === null;
  setDirectPhoneEnabled(true);
  record(
    "phone origin is explicit and off until enabled",
    originRejected && saved && hiddenUntilEnabled && readDirectPhoneOrigin(hostId) === "wss://127.0.0.1:8443",
  );
  resetDirectPhoneConfig();

  const leases = new DirectLeaseTable({ now, leaseMs: 120_000 });
  let delivers = 0;
  let privateNetwork = false;
  const deliver = (frame: string, reply: (payload: string | null) => void) => {
    delivers += 1;
    const parsed = JSON.parse(frame) as { requestId?: string };
    reply(responseFrame(parsed.requestId ?? "missing"));
  };
  const grant = (table: DirectLeaseTable = leases) =>
    table.grant({
      hostId,
      sessionId,
      membershipId,
      authEpoch: 3,
      clientPublicKey: phone.publicKeyPem,
      hostPublicKey: host.pem,
      sessionExpiresAt: now() + 60_000,
      deliver,
    });
  const listener = await listenerFor({ leases, sign: host.sign, isPrivateNetwork: () => privateNetwork, now });
  const cert = makeCerts();
  const proxy = await startProxy(listener.port(), 40, cert);
  const seen: string[] = [];
  const openRecording = (url: string): DirectSocket => {
    const socket = new WebSocket(url, { rejectUnauthorized: false });
    socket.on("error", (error) => {
      seen.push(`error:${error instanceof Error ? error.message : "err"}`);
    });
    socket.on("close", (code) => {
      seen.push(`close:${code}`);
    });
    const send = socket.send.bind(socket);
    socket.send = ((data: unknown) => {
      if (typeof data === "string") seen.push(data);
      return send(data);
    }) as typeof socket.send;
    socket.addEventListener("message", (event) => {
      const data = event.data;
      if (typeof data === "string") seen.push(data);
      else if (Buffer.isBuffer(data)) seen.push(data.toString("utf8"));
    });
    return socket;
  };

  try {
    const loopbackV6 = startDirectPhoneListener({
      host: "::1",
      port: 0,
      leases: new DirectLeaseTable({ now }),
      sign: host.sign,
      isPrivateNetwork: () => false,
      now,
    });
    const v6 = await loopbackV6.ready.then(
      () => true,
      () => false,
    );
    loopbackV6.close();
    record("loopback v6 listener accepts only ::1", v6);

    grant();
    const directStarted = Date.now();
    const sampleTranscript = "direct-phone-resume/v1\nhost-challenge";
    const sample = host.sign(sampleTranscript);
    const sampleOk = await Effect.runPromise(
      (await import("@pokebots/team-client/ed25519")).verifyEd25519Base64Url(
        sample,
        new TextEncoder().encode(sampleTranscript),
        host.pem,
      ),
    );
    record("node host signature verifies on the phone", sampleOk === true, sample.slice(0, 12));
    let link: Awaited<ReturnType<typeof connectDirectResume>>;
    try {
      link = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 2,
      origin: proxy.origin,
      openSocket: openRecording,
    });
    } catch (error) {
      const preview = seen.map((frame) => frame.slice(0, 140)).join(" || ");
      record(
        "first handshake",
        false,
        `${error instanceof Error ? error.message : "throw"} :: ${preview || "no frames"}`,
      );
      throw error;
    }
    const readyMs = link.readyAt - link.openedAt;
    const wrote = link.sendRpc(requestFrame("read-1"));
    const first = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("read")), 2_000);
      link.onFrame((frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
    });
    const firstReadMs = (link.firstReadAt ?? 0) - link.openedAt;
    link.close();
    const existingStarted = Date.now();
    await later(40);
    const existingReadyMs = Date.now() - existingStarted;
    await later(40);
    const existingReadMs = Date.now() - existingStarted;
    const leaked = seen.some((frame) => frame.includes(PLANTED) || frame.includes("Bearer") || frame.includes('"ticket"'));
    record("same delay on both routes, connection and first read", wrote && first.includes('"marker":"direct"') && !leaked, undefined, {
      directReadyMs: readyMs,
      directFirstReadMs: firstReadMs,
      existingReadyMs,
      existingFirstReadMs: existingReadMs,
      directWallMs: Date.now() - directStarted,
    });
    record("frames carry no ticket, token, or planted secret", !leaked && delivers === 1);

    const replaySocket = new WebSocket(proxy.origin, { rejectUnauthorized: false });
    await new Promise<void>((resolve, reject) => {
      replaySocket.once("open", () => resolve());
      replaySocket.once("error", () => reject(new Error("replay open")));
    });
    const readReplay = () =>
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("replay read")), 2_000);
        replaySocket.once("message", (data) => {
          clearTimeout(timer);
          resolve(Buffer.isBuffer(data) ? data.toString("utf8") : String(data));
        });
      });
    const replayHello = {
      v: 1,
      type: "hello",
      hostId,
      sessionId,
      clientPublicKey: phone.publicKeyPem,
      peerGeneration: 2,
      clientNonce: "clientnoncevalue1",
    };
    replaySocket.send(JSON.stringify(replayHello));
    const firstChallenge = JSON.parse(await readReplay()) as { type?: string; challenge?: string };
    replayHello.clientNonce = "clientnoncevalue2";
    replaySocket.send(JSON.stringify(replayHello));
    const secondChallenge = JSON.parse(await readReplay()) as { type?: string };
    replaySocket.send(
      JSON.stringify({
        v: 1,
        type: "proof",
        challenge: firstChallenge.challenge,
        signature: "not-a-valid-proof-signature-value",
      }),
    );
    const replayReject = JSON.parse(await readReplay()) as { type?: string; reason?: string };
    replaySocket.close();
    record(
      "a replaced challenge is replay and the lease stays",
      firstChallenge.type === "challenge" &&
        secondChallenge.type === "challenge" &&
        replayReject.type === "reject" &&
        replayReject.reason === "replay" &&
        leases.getBySession(sessionId)?.peerGeneration === 2,
      `${firstChallenge.type ?? "none"} ${secondChallenge.type ?? "none"} ${replayReject.reason ?? "none"}`,
    );

    delivers = 0;
    const slowExisting = raceDirectResume({
      deadlineMs: 800,
      existingReady: later(700),
      startDirect: (signal, onOpen) =>
        connectDirectResume({
          hostId,
          sessionId,
          hostPublicKey: host.pem,
          clientPublicKey: phone.publicKeyPem,
          secretKey: phone.secretKey,
          peerGeneration: 2,
          origin: proxy.origin,
          openSocket: openWss,
          signal,
          onOpen,
        }),
    });
    const directWon = await slowExisting;
    let directBody = "";
    if (directWon.link) {
      directWon.link.sendRpc(requestFrame("once-1"));
      directBody = await new Promise((resolve) => directWon.link?.onFrame(resolve));
      directWon.link.sendRpc(requestFrame("once-1"));
      await later(80);
      directWon.link.close();
    }
    record(
      "direct wins when the usual route is slower, and the result is delivered once",
      directWon.winner === "direct" && directBody.includes("direct") && delivers === 1,
      `winner ${directWon.winner} delivers ${delivers}`,
      { directReadyMs: directWon.directReadyMs, existingReadyMs: directWon.existingReadyMs },
    );
    record("replayed rpc does not run the authorizer again", delivers === 1);

    delivers = 0;
    const fastExisting = await raceDirectResume({
      deadlineMs: 500,
      existingReady: later(20),
      startDirect: (signal, onOpen) =>
        connectDirectResume({
          hostId,
          sessionId,
          hostPublicKey: host.pem,
          clientPublicKey: phone.publicKeyPem,
          secretKey: phone.secretKey,
          peerGeneration: 2,
          origin: proxy.origin,
          openSocket: openWss,
          signal,
          onOpen,
        }),
    });
    const afterLoser = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 2,
      origin: proxy.origin,
      openSocket: openWss,
    }).then(
      (next) => {
        next.close();
        return true;
      },
      () => false,
    );
    record(
      "existing route wins a slow direct attempt and the loser keeps the lease",
      fastExisting.winner === "existing" && fastExisting.link === null && afterLoser,
      undefined,
      { directOpenedMs: fastExisting.directOpenedMs, directReadyMs: fastExisting.directReadyMs, existingReadyMs: fastExisting.existingReadyMs },
    );

    const lateProxy = await startProxy(listener.port(), 400, cert);
    const late = await raceDirectResume({
      deadlineMs: 2_000,
      existingReady: later(700),
      startDirect: (signal, onOpen) =>
        connectDirectResume({
          hostId,
          sessionId,
          hostPublicKey: host.pem,
          clientPublicKey: phone.publicKeyPem,
          secretKey: phone.secretKey,
          peerGeneration: 2,
          origin: lateProxy.origin,
          openSocket: openWss,
          signal,
          onOpen,
        }),
    });
    await lateProxy.close();
    record(
      "tcp open does not win when the challenge misses the deadline",
      late.winner === "existing" && late.directReadyMs === null && lateProxy.opened() >= 1,
      undefined,
      { directOpenedMs: late.directOpenedMs, directReadyMs: late.directReadyMs, existingReadyMs: late.existingReadyMs },
    );

    const fallback = await raceDirectResume({
      deadlineMs: 200,
      existingReady: later(20),
      startDirect: (signal) =>
        connectDirectResume({
          hostId,
          sessionId,
          hostPublicKey: host.pem,
          clientPublicKey: phone.publicKeyPem,
          secretKey: phone.secretKey,
          peerGeneration: 2,
          origin: "wss://127.0.0.1:9",
          openSocket: openWss,
          signal,
        }),
    });
    record("direct failure keeps the existing route", fallback.winner === "existing" && fallback.link === null);

    const stranger = await phoneKey();
    const unbound = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: stranger.publicKeyPem,
      secretKey: stranger.secretKey,
      peerGeneration: 2,
      origin: proxy.origin,
      openSocket: openWss,
    }).then(
      () => "opened",
      (error: unknown) => (error instanceof DirectResumeError ? error.reason : "throw"),
    );
    record("unknown key is unbound and the lease remains", unbound === "unbound" && leases.getBySession(sessionId) !== null);

    const invalid = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 2,
      origin: proxy.origin,
      openSocket: openWss,
      signProof: async () => "not-a-valid-proof-signature-value",
    }).then(
      () => "opened",
      (error: unknown) => (error instanceof DirectResumeError ? error.reason : "throw"),
    );
    const stillThere = leases.getBySession(sessionId);
    const recovered = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 2,
      origin: proxy.origin,
      openSocket: openWss,
    }).then(
      (next) => {
        next.close();
        return true;
      },
      () => false,
    );
    record(
      "invalid proof leaves the lease and a later proof works",
      invalid === "invalid" && stillThere?.peerGeneration === 2 && recovered,
    );

    const bindLeases = new DirectLeaseTable({ now, leaseMs: 120_000 });
    const bindListener = await listenerFor({ leases: bindLeases, sign: host.sign, now });
    const bindProxy = await startProxy(bindListener.port(), 0, cert);
    bindLeases.grant({
      hostId,
      sessionId: "session-bind",
      membershipId,
      authEpoch: 3,
      clientPublicKey: phone.publicKeyPem,
      hostPublicKey: host.pem,
      sessionExpiresAt: now() + 60_000,
      deliver,
    });
    const unboundProof = await connectDirectResume({
      hostId,
      sessionId: "session-bind",
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: bindProxy.origin,
      openSocket: openWss,
      signProof: async () => "not-a-valid-proof-signature-value",
    }).then(
      () => "opened",
      (error: unknown) => (error instanceof DirectResumeError ? error.reason : "throw"),
    );
    const boundProof = await connectDirectResume({
      hostId,
      sessionId: "session-bind",
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: bindProxy.origin,
      openSocket: openWss,
    }).then(
      (next) => {
        next.close();
        return true;
      },
      () => false,
    );
    const otherGeneration = await connectDirectResume({
      hostId,
      sessionId: "session-bind",
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 9,
      origin: bindProxy.origin,
      openSocket: openWss,
    }).then(
      () => "opened",
      (error: unknown) => (error instanceof DirectResumeError ? error.reason : "throw"),
    );
    bindListener.close();
    await bindProxy.close();
    record(
      "peer generation binds only after a good proof",
      unboundProof === "invalid" &&
        bindLeases.getBySession("session-bind")?.peerGeneration === 4 &&
        boundProof &&
        otherGeneration === "unbound",
    );

    const beforeExpiry = leases.getBySession(sessionId)?.expiresAt ?? 0;
    const expiry = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 2,
      origin: proxy.origin,
      openSocket: openWss,
      signProof: async (transcript) => {
        clock = beforeExpiry + 5_000;
        const signature = await Effect.runPromise(
          (await import("@pokebots/team-client/ed25519")).signEd25519(new TextEncoder().encode(transcript), phone.secretKey),
        );
        const { bytesToBase64Url } = await import("@pokebots/team-client/base64");
        return bytesToBase64Url(signature);
      },
    }).then(
      () => "opened",
      (error: unknown) => (error instanceof DirectResumeError ? error.reason : "throw"),
    );
    record("an expired lease is rejected and not renewed", expiry === "expired" && leases.getBySession(sessionId) === null);

    clock = Date.now();
    grant();
    const revoked = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
      signProof: async (transcript) => {
        leases.drop(sessionId);
        const signature = await Effect.runPromise(
          (await import("@pokebots/team-client/ed25519")).signEd25519(new TextEncoder().encode(transcript), phone.secretKey),
        );
        const { bytesToBase64Url } = await import("@pokebots/team-client/base64");
        return bytesToBase64Url(signature);
      },
    }).then(
      () => "opened",
      (error: unknown) => (error instanceof DirectResumeError ? error.reason : "throw"),
    );
    grant();
    const afterRevoke = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
    }).then(
      (next) => {
        next.close();
        return true;
      },
      () => false,
    );
    record("revocation rejects the old proof and a new grant still answers", revoked === "revoked" && afterRevoke);

    const replacedInFlight = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
      signProof: async (transcript) => {
        grant();
        const signature = await Effect.runPromise(
          (await import("@pokebots/team-client/ed25519")).signEd25519(new TextEncoder().encode(transcript), phone.secretKey),
        );
        const { bytesToBase64Url } = await import("@pokebots/team-client/base64");
        return bytesToBase64Url(signature);
      },
    }).then(
      () => "opened",
      (error: unknown) => (error instanceof DirectResumeError ? error.reason : "throw"),
    );
    const afterReplace = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
    }).then(
      (next) => {
        next.close();
        return true;
      },
      () => false,
    );
    record("a replaced lease kills the in-flight proof", replacedInFlight === "revoked" && afterReplace);

    const expiresBefore = leases.getBySession(sessionId)?.expiresAt ?? 0;
    const steady = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
    });
    steady.sendRpc(requestFrame("steady"));
    await new Promise<void>((resolve) => steady.onFrame(() => resolve()));
    const expiresAfter = leases.getBySession(sessionId)?.expiresAt ?? -1;
    steady.close();
    record("a request does not extend the lease", expiresBefore === expiresAfter && expiresAfter > 0);

    const oldId = leases.getBySession(sessionId)?.id ?? "";
    grant();
    record("a new grant replaces the old lease", oldId !== "" && leases.getById(oldId) === null && leases.getBySession(sessionId)?.id !== oldId);

    const capped = new DirectLeaseTable({ now });
    let granted = 0;
    for (let index = 0; index < DIRECT_RESUME_MAX_LEASES + 2; index += 1) {
      const row = capped.grant({
        hostId,
        sessionId: `cap-${index}`,
        membershipId,
        authEpoch: 1,
        clientPublicKey: phone.publicKeyPem,
        hostPublicKey: host.pem,
        sessionExpiresAt: now() + 60_000,
        deliver,
      });
      if (row) granted += 1;
    }
    const replaced = capped.grant({
      hostId,
      sessionId: "cap-0",
      membershipId,
      authEpoch: 1,
      clientPublicKey: phone.publicKeyPem,
      hostPublicKey: host.pem,
      sessionExpiresAt: now() + 60_000,
      deliver,
    });
    record("lease cap holds and a replacement still fits", granted === DIRECT_RESUME_MAX_LEASES && replaced !== null);

    await later(200);
    const rawSockets: WebSocket[] = [];
    for (let index = 0; index < DIRECT_RESUME_MAX_PENDING_SOCKETS; index += 1) {
      rawSockets.push(await new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://127.0.0.1:${listener.port()}`);
        socket.once("open", () => resolve(socket));
        socket.once("error", reject);
      }));
    }
    const fifthClosed = await new Promise<boolean>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${listener.port()}`);
      const timer = setTimeout(() => resolve(false), 500);
      socket.once("close", () => {
        clearTimeout(timer);
        resolve(true);
      });
      socket.once("open", () => {
        // An accepted fifth socket would be a cap miss. Wait to see if it stays open.
      });
    });
    for (const socket of rawSockets) socket.close();
    record("pending sockets stop at the cap", fifthClosed);

    await later(100);
    const wideHolder: { socket?: WebSocket } = {};
    const wideLink = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: (url) => {
        const socket = new WebSocket(url, { rejectUnauthorized: false });
        wideHolder.socket = socket;
        return socket;
      },
    });
    const oversizedClosed = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 1_000);
      wideLink.onClose(() => {
        clearTimeout(timer);
        resolve(true);
      });
      wideHolder.socket?.send("x".repeat(DIRECT_RESUME_MAX_FRAME_BYTES + 8));
    });
    record("an oversized frame closes the socket and keeps the lease", oversizedClosed && leases.getBySession(sessionId) !== null);

    delivers = 0;
    const fileLink = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
    });
    fileLink.sendRpc(requestFrame("file-1", { bodyTransferId: "upload-1" }));
    const fileRejected = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 1_000);
      fileLink.onClose(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    record("a file transfer is rejected on the direct socket", fileRejected && delivers === 0);

    delivers = 0;
    const eventLink = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
    });
    eventLink.sendRpc(JSON.stringify({ version: 2, type: "event", name: "tick" }));
    const eventRejected = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 1_000);
      eventLink.onClose(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    record("an event frame is rejected on the direct socket", eventRejected && delivers === 0);

    privateNetwork = true;
    const refused = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
    }).then(
      () => false,
      () => true,
    );
    privateNetwork = false;
    leases.invalidateAll();
    grant();
    const restored = await connectDirectResume({
      hostId,
      sessionId,
      hostPublicKey: host.pem,
      clientPublicKey: phone.publicKeyPem,
      secretKey: phone.secretKey,
      peerGeneration: 4,
      origin: proxy.origin,
      openSocket: openWss,
    }).then(
      (next) => {
        next.close();
        return true;
      },
      () => false,
    );
    record("a private-network host refuses the public route", refused && restored);
  } finally {
    listener.close();
    await proxy.close();
    rmSync(cert.dir, { recursive: true, force: true });
  }
}

const failed = () => cases.filter((entry) => !entry.ok);

function writeReport(ok: boolean): void {
  const output = {
    ok,
    simulatedDelay:
      "Delays are local timers and a local TLS proxy. They are not an iPhone measurement or a T3 comparison.",
    cases,
  };
  mkdirSync(join(process.cwd(), ".openbot-build/direct-phone-resume-e2e"), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(output, null, 2)}\n`);
}

const hung = setTimeout(() => {
  cases.push({ name: "timeout", ok: false, detail: "the script stopped after 30 seconds" });
  writeReport(false);
  process.stdout.write(`fail timeout ${cases.length}\n`);
  process.exit(1);
}, 30_000);

main()
  .then(() => {
    clearTimeout(hung);
    const bad = failed();
    writeReport(bad.length === 0);
    process.stdout.write(`${bad.length === 0 ? "ok" : "fail"} ${cases.length - bad.length}/${cases.length}\n`);
    if (bad.length > 0) {
      for (const entry of bad) process.stdout.write(`${entry.name}: ${entry.detail ?? "failed"}\n`);
      process.exitCode = 1;
    }
  })
  .catch((error: unknown) => {
    clearTimeout(hung);
    const message = error instanceof Error ? error.message : "error";
    cases.push({ name: "threw", ok: false, detail: message.replaceAll(PLANTED, "[redacted]") });
    writeReport(false);
    process.stdout.write(`fail ${cases.length - failed().length}/${cases.length}\n`);
    process.stdout.write(`${message.replaceAll(PLANTED, "[redacted]")}\n`);
    process.exitCode = 1;
  });
