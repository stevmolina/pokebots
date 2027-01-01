// A warm resume for a phone that already signed in on the usual route.
// The socket is separate from Team protocol frames. It does not open an account session.

import { TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES } from "@pokebots/contracts/team-protocol/webrtc-framing";
import { Effect } from "effect";
import { bytesToBase64Url } from "./base64";
import { signEd25519, verifyEd25519Base64Url } from "./ed25519";

export const DIRECT_RESUME_ROUTE = "direct-phone-resume/v1";
export const DIRECT_RESUME_LEASE_MS = 120_000;
export const DIRECT_RESUME_RACE_MS = 2_500;
export const DIRECT_RESUME_MAX_LEASES = 32;
export const DIRECT_RESUME_MAX_PENDING_SOCKETS = 4;
export const DIRECT_RESUME_MAX_SOCKETS = 8;
export const DIRECT_RESUME_MAX_CONTROL_BYTES = 8_192;
export const DIRECT_RESUME_RPC_WRAPPER_BYTES = 512;
export const DIRECT_RESUME_MAX_FRAME_BYTES = TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES + DIRECT_RESUME_RPC_WRAPPER_BYTES;

const RPC_PREFIX = '{"v":1,"type":"rpc"';
const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/u;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/u;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const PEM_LIMIT = 4_096;

export const DIRECT_REJECT_REASONS = [
  "invalid",
  "expired",
  "revoked",
  "unbound",
  "bounds",
  "unsupported",
  "replay",
] as const;
export type DirectRejectReason = (typeof DIRECT_REJECT_REASONS)[number];

export class DirectResumeError extends Error {
  readonly reason: DirectRejectReason;

  constructor(reason: DirectRejectReason) {
    super(reason);
    this.name = "DirectResumeError";
    this.reason = reason;
  }
}

type DirectRole = "host-challenge" | "client-proof" | "host-ready";

interface TranscriptFields {
  hostId: string;
  sessionId: string;
  membershipId: string;
  generation: number;
  authEpoch: number;
  peerGeneration: number;
  clientPublicKey: string;
  hostPublicKey: string;
  clientNonce: string;
  hostNonce: string;
  challenge: string;
}

export type DirectResumeDeliver = (frame: string, reply: (payload: string | null) => void) => void;

export interface DirectLeaseGrant {
  hostId: string;
  sessionId: string;
  membershipId: string;
  authEpoch: number;
  clientPublicKey: string;
  hostPublicKey: string;
  /** Session end, in milliseconds. The lease ends sooner when the fixed window is shorter. */
  sessionExpiresAt: number;
  deliver: DirectResumeDeliver;
}

interface DirectLease {
  id: string;
  hostId: string;
  sessionId: string;
  membershipId: string;
  authEpoch: number;
  clientPublicKey: string;
  hostPublicKey: string;
  generation: number;
  peerGeneration: number | null;
  expiresAt: number;
  sessionExpiresAt: number;
  challengeId: string | null;
  deliver: DirectResumeDeliver;
}

export interface DirectSocket {
  readyState?: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void;
  removeEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void;
}

export interface DirectRpcLink {
  readonly generation: number;
  readonly openedAt: number;
  readonly readyAt: number;
  firstReadAt: number | null;
  sendRpc(frame: string): boolean;
  close(): void;
  onFrame(listener: (frame: string) => void): void;
  onClose(listener: () => void): void;
}

export interface DirectResumeRace {
  winner: "direct" | "existing";
  link: DirectRpcLink | null;
  directOpenedMs: number | null;
  directReadyMs: number | null;
  existingReadyMs: number | null;
}

function textBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function byteLength(value: string): number {
  return textBytes(value).byteLength;
}

function canonicalPem(pem: string): string {
  return pem.trim().replace(/\s+/gu, "");
}

function isReason(value: string): value is DirectRejectReason {
  return (DIRECT_REJECT_REASONS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readId(value: unknown): string | null {
  return typeof value === "string" && ID_PATTERN.test(value) ? value : null;
}

function readNonce(value: unknown): string | null {
  return typeof value === "string" && NONCE_PATTERN.test(value) ? value : null;
}

function readCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

function readPem(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > PEM_LIMIT) return null;
  const canonical = canonicalPem(value);
  if (!canonical.includes("BEGINPUBLICKEY") || canonical.length > PEM_LIMIT) return null;
  return value;
}

export function directResumeTranscript(role: DirectRole, fields: TranscriptFields): string {
  return [
    DIRECT_RESUME_ROUTE,
    role,
    fields.hostId,
    fields.sessionId,
    fields.membershipId,
    String(fields.generation),
    String(fields.authEpoch),
    String(fields.peerGeneration),
    canonicalPem(fields.clientPublicKey),
    canonicalPem(fields.hostPublicKey),
    fields.clientNonce,
    fields.hostNonce,
    fields.challenge,
  ].join("\n");
}

function defaultRandom(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return bytes;
}

function randomNonce(random: (size: number) => Uint8Array): string {
  const bytes = random(32);
  if (bytes.length !== 32) throw new DirectResumeError("bounds");
  return bytesToBase64Url(bytes);
}

export function encodeDirectRpcEnvelope(frame: string): string {
  return `${RPC_PREFIX},"frame":${JSON.stringify(frame)}}`;
}

/** The saved phone address. It must already be the canonical `wss` origin. */
export function parseSavedDirectOrigin(value: string): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "wss:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.search !== "" || url.hash !== "") return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.host === "") return null;
  // `new URL` hides an explicit :443, so the saved text would not match the origin.
  if (value !== url.origin) return null;
  return url.origin;
}

const phoneOrigins = new Map<string, string>();
let phoneEnabled = false;

export function resetDirectPhoneConfig(): void {
  phoneOrigins.clear();
  phoneEnabled = false;
}

export function saveDirectPhoneOrigin(hostId: string, origin: string): boolean {
  if (!ID_PATTERN.test(hostId)) return false;
  const saved = parseSavedDirectOrigin(origin);
  if (!saved) return false;
  phoneOrigins.set(hostId, saved);
  return true;
}

export function setDirectPhoneEnabled(enabled: boolean): void {
  phoneEnabled = enabled;
}

export function directPhoneEnabled(): boolean {
  return phoneEnabled;
}

/** Null when the switch is off or this host has no saved address. */
export function readDirectPhoneOrigin(hostId: string): string | null {
  if (!phoneEnabled) return null;
  return phoneOrigins.get(hostId) ?? null;
}

export function readDirectHostSwitch(env: Record<string, string | undefined>):
  | { enabled: false }
  | { enabled: true; host: "127.0.0.1" | "::1"; port: number } {
  if (env.POKEBOTS_DIRECT_PHONE_RESUME !== "1") return { enabled: false };
  const listen = env.POKEBOTS_DIRECT_PHONE_LISTEN ?? "";
  let host: "127.0.0.1" | "::1";
  let portText: string;
  if (listen.startsWith("[::1]:")) {
    host = "::1";
    portText = listen.slice("[::1]:".length);
  } else if (listen.startsWith("127.0.0.1:")) {
    host = "127.0.0.1";
    portText = listen.slice("127.0.0.1:".length);
  } else {
    return { enabled: false };
  }
  if (!/^[0-9]+$/u.test(portText)) return { enabled: false };
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return { enabled: false };
  return { enabled: true, host, port };
}

/**
 * In-memory leases for phones that already finished the WebRTC handshake.
 * A new grant replaces the old lease. Nothing here extends `expiresAt`.
 */
export class DirectLeaseTable {
  readonly #bySession = new Map<string, DirectLease>();
  readonly #byId = new Map<string, DirectLease>();
  readonly #now: () => number;
  readonly #leaseMs: number;
  readonly #random: (size: number) => Uint8Array;

  constructor(options?: { now?: () => number; leaseMs?: number; random?: (size: number) => Uint8Array }) {
    this.#now = options?.now ?? Date.now;
    this.#leaseMs = options?.leaseMs ?? DIRECT_RESUME_LEASE_MS;
    this.#random = options?.random ?? defaultRandom;
  }

  grant(input: DirectLeaseGrant): { id: string; generation: number; expiresAt: number } | null {
    this.#sweep();
    const now = this.#now();
    if (
      !readId(input.hostId) ||
      !readId(input.sessionId) ||
      !readId(input.membershipId) ||
      readCount(input.authEpoch) === null ||
      readPem(input.clientPublicKey) === null ||
      readPem(input.hostPublicKey) === null ||
      !Number.isSafeInteger(input.sessionExpiresAt)
    ) {
      return null;
    }
    if (input.sessionExpiresAt <= now) return null;
    const existing = this.#bySession.get(input.sessionId);
    if (!existing && this.#bySession.size >= DIRECT_RESUME_MAX_LEASES) return null;
    if (existing) {
      this.#bySession.delete(existing.sessionId);
      this.#byId.delete(existing.id);
    }
    let id: string;
    try {
      id = randomNonce(this.#random);
    } catch {
      return null;
    }
    const lease: DirectLease = {
      id,
      hostId: input.hostId,
      sessionId: input.sessionId,
      membershipId: input.membershipId,
      authEpoch: input.authEpoch,
      clientPublicKey: input.clientPublicKey,
      hostPublicKey: input.hostPublicKey,
      generation: (existing?.generation ?? 0) + 1,
      peerGeneration: null,
      expiresAt: Math.min(now + this.#leaseMs, input.sessionExpiresAt),
      sessionExpiresAt: input.sessionExpiresAt,
      challengeId: null,
      deliver: input.deliver,
    };
    this.#bySession.set(lease.sessionId, lease);
    this.#byId.set(lease.id, lease);
    return { id: lease.id, generation: lease.generation, expiresAt: lease.expiresAt };
  }

  getBySession(sessionId: string): DirectLease | null {
    return this.#bySession.get(sessionId) ?? null;
  }

  getById(id: string): DirectLease | null {
    return this.#byId.get(id) ?? null;
  }

  drop(sessionId: string): void {
    const lease = this.#bySession.get(sessionId);
    if (!lease) return;
    this.#bySession.delete(lease.sessionId);
    this.#byId.delete(lease.id);
  }

  invalidateAll(): void {
    this.#bySession.clear();
    this.#byId.clear();
  }

  #sweep(): void {
    const now = this.#now();
    for (const lease of [...this.#bySession.values()]) {
      if (lease.expiresAt <= now) this.drop(lease.sessionId);
    }
  }
}

function rejectFrame(reason: DirectRejectReason): string {
  return JSON.stringify({ v: 1, type: "reject", reason });
}

export function attachDirectHostSocket(input: {
  leases: DirectLeaseTable;
  sign: (transcript: string) => string;
  isPrivateNetwork: () => boolean;
  send: (text: string) => void;
  close: () => void;
  now?: () => number;
  random?: (size: number) => Uint8Array;
  onReject?: (reason: DirectRejectReason) => void;
  onReady?: () => void;
}): { push(text: string): void; finish(): void } {
  const now = input.now ?? Date.now;
  const random = input.random ?? defaultRandom;
  let stage: "open" | "challenge" | "ready" | "closed" = "open";
  let messagesBeforeReady = 0;
  let readyNotified = false;
  let proving = false;
  const seenRequests = new Set<string>();
  let issued: {
    leaseId: string;
    generation: number;
    challenge: string;
    clientNonce: string;
    hostNonce: string;
    peerGeneration: number;
  } | null = null;

  const finish = (): void => {
    stage = "closed";
  };

  const reject = (reason: DirectRejectReason): void => {
    if (stage === "closed") return;
    stage = "closed";
    try {
      input.send(rejectFrame(reason));
    } catch {
      // The socket is already gone.
    }
    input.onReject?.(reason);
    try {
      input.close();
    } catch {
      // Closing a closed socket is the end state.
    }
  };

  const signTranscript = (transcript: string): string | null => {
    try {
      const signature = input.sign(transcript);
      return SIGNATURE_PATTERN.test(signature) ? signature : null;
    } catch {
      return null;
    }
  };

  const liveLease = (): DirectLease | null => {
    if (!issued) return null;
    const lease = input.leases.getById(issued.leaseId);
    if (!lease || lease.generation !== issued.generation) return null;
    if (lease.expiresAt <= now()) {
      input.leases.drop(lease.sessionId);
      return null;
    }
    return lease;
  };

  const push = (text: string): void => {
    if (stage === "closed") return;
    if (input.isPrivateNetwork()) {
      reject("revoked");
      return;
    }
    if (typeof text !== "string") {
      reject("invalid");
      return;
    }
    const size = byteLength(text);
    if (size > DIRECT_RESUME_MAX_FRAME_BYTES || text.length > DIRECT_RESUME_MAX_FRAME_BYTES) {
      stage = "closed";
      try {
        input.close();
      } catch {
        // Oversized input is dropped with the socket.
      }
      return;
    }
    if (stage !== "ready") {
      messagesBeforeReady += 1;
      if (messagesBeforeReady > 8) {
        reject("bounds");
        return;
      }
    }
    if (size > DIRECT_RESUME_MAX_CONTROL_BYTES && !text.startsWith(RPC_PREFIX)) {
      reject("bounds");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      reject("invalid");
      return;
    }
    if (!isRecord(parsed) || parsed.v !== 1 || typeof parsed.type !== "string") {
      reject("invalid");
      return;
    }
    if (parsed.type === "reject") {
      reject("invalid");
      return;
    }
    if (stage === "open" || (stage === "challenge" && parsed.type === "hello")) {
      acceptHello(parsed);
      return;
    }
    if (stage === "challenge" && parsed.type === "proof") {
      void acceptProof(parsed);
      return;
    }
    if (stage === "ready" && parsed.type === "rpc") {
      acceptRpc(parsed);
      return;
    }
    reject(stage === "ready" ? "unsupported" : "invalid");
  };

  const acceptHello = (parsed: Record<string, unknown>): void => {
    const hostId = readId(parsed.hostId);
    const sessionId = readId(parsed.sessionId);
    const clientPublicKey = readPem(parsed.clientPublicKey);
    const peerGeneration = readCount(parsed.peerGeneration);
    const clientNonce = readNonce(parsed.clientNonce);
    if (!hostId || !sessionId || !clientPublicKey || !peerGeneration || !clientNonce) {
      reject("invalid");
      return;
    }
    const lease = input.leases.getBySession(sessionId);
    if (!lease || lease.hostId !== hostId || canonicalPem(lease.clientPublicKey) !== canonicalPem(clientPublicKey)) {
      reject("unbound");
      return;
    }
    if (lease.expiresAt <= now()) {
      input.leases.drop(sessionId);
      reject("expired");
      return;
    }
    if (lease.peerGeneration !== null && lease.peerGeneration !== peerGeneration) {
      reject("unbound");
      return;
    }
    let challenge: string;
    let hostNonce: string;
    try {
      challenge = randomNonce(random);
      hostNonce = randomNonce(random);
    } catch {
      reject("bounds");
      return;
    }
    const signature = signTranscript(
      directResumeTranscript("host-challenge", {
        hostId: lease.hostId,
        sessionId: lease.sessionId,
        membershipId: lease.membershipId,
        generation: lease.generation,
        authEpoch: lease.authEpoch,
        peerGeneration,
        clientPublicKey: lease.clientPublicKey,
        hostPublicKey: lease.hostPublicKey,
        clientNonce,
        hostNonce,
        challenge,
      }),
    );
    if (!signature) {
      reject("invalid");
      return;
    }
    lease.challengeId = challenge;
    issued = {
      leaseId: lease.id,
      generation: lease.generation,
      challenge,
      clientNonce,
      hostNonce,
      peerGeneration,
    };
    stage = "challenge";
    try {
      input.send(
        JSON.stringify({
          v: 1,
          type: "challenge",
          challenge,
          membershipId: lease.membershipId,
          authEpoch: lease.authEpoch,
          generation: lease.generation,
          hostNonce,
          signature,
        }),
      );
    } catch {
      reject("invalid");
    }
  };

  const acceptProof = async (parsed: Record<string, unknown>): Promise<void> => {
    if (proving || !issued || parsed.challenge !== issued.challenge) {
      reject("replay");
      return;
    }
    proving = true;
    const signature = typeof parsed.signature === "string" ? parsed.signature : "";
    const lease = input.leases.getById(issued.leaseId);
    if (!lease || lease.generation !== issued.generation) {
      reject("revoked");
      return;
    }
    if (lease.expiresAt <= now()) {
      input.leases.drop(lease.sessionId);
      reject("expired");
      return;
    }
    if (lease.challengeId !== issued.challenge) {
      reject("replay");
      return;
    }
    const transcript = directResumeTranscript("client-proof", {
      hostId: lease.hostId,
      sessionId: lease.sessionId,
      membershipId: lease.membershipId,
      generation: lease.generation,
      authEpoch: lease.authEpoch,
      peerGeneration: issued.peerGeneration,
      clientPublicKey: lease.clientPublicKey,
      hostPublicKey: lease.hostPublicKey,
      clientNonce: issued.clientNonce,
      hostNonce: issued.hostNonce,
      challenge: issued.challenge,
    });
    const verified = await Effect.runPromise(
      verifyEd25519Base64Url(signature, textBytes(transcript), lease.clientPublicKey),
    ).catch(() => false);
    if (stage !== "challenge" || !issued) return;
    if (input.isPrivateNetwork()) {
      reject("revoked");
      return;
    }
    const current = liveLease();
    if (!current || current.challengeId !== issued.challenge) {
      reject(current ? "replay" : "revoked");
      return;
    }
    if (!verified) {
      reject("invalid");
      return;
    }
    if (current.peerGeneration === null) current.peerGeneration = issued.peerGeneration;
    if (current.peerGeneration !== issued.peerGeneration) {
      reject("unbound");
      return;
    }
    current.challengeId = null;
    const readySignature = signTranscript(
      directResumeTranscript("host-ready", {
        hostId: current.hostId,
        sessionId: current.sessionId,
        membershipId: current.membershipId,
        generation: current.generation,
        authEpoch: current.authEpoch,
        peerGeneration: issued.peerGeneration,
        clientPublicKey: current.clientPublicKey,
        hostPublicKey: current.hostPublicKey,
        clientNonce: issued.clientNonce,
        hostNonce: issued.hostNonce,
        challenge: issued.challenge,
      }),
    );
    if (!readySignature) {
      reject("invalid");
      return;
    }
    stage = "ready";
    try {
      input.send(JSON.stringify({ v: 1, type: "ready", challenge: issued.challenge, signature: readySignature }));
    } catch {
      reject("invalid");
      return;
    }
    if (!readyNotified) {
      readyNotified = true;
      input.onReady?.();
    }
  };

  const acceptRpc = (parsed: Record<string, unknown>): void => {
    const lease = liveLease();
    if (!lease) {
      reject("revoked");
      return;
    }
    if (typeof parsed.frame !== "string") {
      reject("invalid");
      return;
    }
    let inner: unknown;
    try {
      inner = JSON.parse(parsed.frame);
    } catch {
      reject("invalid");
      return;
    }
    if (!isRecord(inner) || inner.type !== "request" || typeof inner.requestId !== "string") {
      reject("unsupported");
      return;
    }
    if (isRecord(inner.payload) && inner.payload.bodyTransferId !== undefined) {
      reject("unsupported");
      return;
    }
    if (inner.requestId.length === 0 || inner.requestId.length > 128) {
      reject("bounds");
      return;
    }
    if (seenRequests.has(inner.requestId)) {
      reject("replay");
      return;
    }
    if (seenRequests.size >= 1_024) {
      reject("bounds");
      return;
    }
    seenRequests.add(inner.requestId);
    let answered = false;
    const reply = (payload: string | null): void => {
      if (answered || stage !== "ready") return;
      answered = true;
      if (payload === null || liveLease() === null) {
        reject("revoked");
        return;
      }
      const envelope = encodeDirectRpcEnvelope(payload);
      if (byteLength(envelope) > DIRECT_RESUME_MAX_FRAME_BYTES) {
        reject("bounds");
        return;
      }
      try {
        input.send(envelope);
      } catch {
        reject("invalid");
      }
    };
    try {
      lease.deliver(parsed.frame, reply);
    } catch {
      reply(null);
    }
  };

  return { push, finish };
}

async function signTranscript(secretKey: Uint8Array, transcript: string): Promise<string> {
  const signature = await Effect.runPromise(signEd25519(textBytes(transcript), secretKey));
  return bytesToBase64Url(signature);
}

function socketText(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return null;
}

function defaultOpenSocket(url: string): DirectSocket {
  const Socket = globalThis.WebSocket;
  if (typeof Socket !== "function") throw new DirectResumeError("unsupported");
  return new Socket(url);
}

export async function connectDirectResume(input: {
  hostId: string;
  sessionId: string;
  hostPublicKey: string;
  clientPublicKey: string;
  secretKey: Uint8Array;
  peerGeneration: number;
  origin: string;
  openSocket?: (url: string) => DirectSocket;
  signProof?: (transcript: string) => Promise<string>;
  signal?: AbortSignal;
  onOpen?: () => void;
}): Promise<DirectRpcLink> {
  const origin = parseSavedDirectOrigin(input.origin);
  if (!origin || readPem(input.hostPublicKey) === null || readPem(input.clientPublicKey) === null) {
    throw new DirectResumeError("invalid");
  }
  if (readCount(input.peerGeneration) === null || !readId(input.hostId) || !readId(input.sessionId)) {
    throw new DirectResumeError("invalid");
  }
  const socket = (input.openSocket ?? defaultOpenSocket)(origin);
  const abort = input.signal;
  let openedAt = 0;
  let clientNonce = "";
  let hostNonce = "";
  let challenge = "";
  let membershipId = "";
  let authEpoch = 0;
  let generation = 0;

  const opened = await new Promise<void>((resolve, reject) => {
    const fail = (reason: DirectRejectReason) => {
      try {
        socket.close();
      } catch {
        // The socket never opened.
      }
      reject(new DirectResumeError(reason));
    };
    if (abort?.aborted) {
      fail("expired");
      return;
    }
    const onAbort = () => fail("expired");
    const onError = () => {
      abort?.removeEventListener("abort", onAbort);
      socket.removeEventListener("error", onError);
      fail("invalid");
    };
    abort?.addEventListener("abort", onAbort, { once: true });
    socket.addEventListener("error", onError);
    socket.addEventListener("open", () => {
      abort?.removeEventListener("abort", onAbort);
      socket.removeEventListener("error", onError);
      openedAt = Date.now();
      input.onOpen?.();
      resolve();
    });
  });

  const inbox: Array<Record<string, unknown>> = [];
  let inboxWait: ((message: Record<string, unknown>) => void) | null = null;
  let inboxError: ((reason: DirectRejectReason) => void) | null = null;
  let inboxFailed: DirectRejectReason | null = null;
  const takeMessage = (message: Record<string, unknown>) => {
    if (inboxWait) {
      const wait = inboxWait;
      inboxWait = null;
      inboxError = null;
      wait(message);
      return;
    }
    inbox.push(message);
  };
  const failInbox = (reason: DirectRejectReason) => {
    if (inboxFailed) return;
    inboxFailed = reason;
    const fail = inboxError;
    inboxWait = null;
    inboxError = null;
    fail?.(reason);
  };
  const onInboxMessage = (event: { data?: unknown }) => {
    const text = socketText(event.data);
    if (text === null || byteLength(text) > DIRECT_RESUME_MAX_FRAME_BYTES) {
      failInbox("bounds");
      return;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (!isRecord(parsed)) {
        failInbox("invalid");
        return;
      }
      takeMessage(parsed);
    } catch {
      failInbox("invalid");
    }
  };
  const onInboxClose = () => failInbox("invalid");
  socket.addEventListener("message", onInboxMessage);
  socket.addEventListener("close", onInboxClose);
  const nextMessage = (): Promise<Record<string, unknown>> => {
    if (inboxFailed) return Promise.reject(new DirectResumeError(inboxFailed));
    const queued = inbox.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      if (abort?.aborted) {
        reject(new DirectResumeError("expired"));
        return;
      }
      const onAbort = () => {
        inboxWait = null;
        inboxError = null;
        reject(new DirectResumeError("expired"));
      };
      abort?.addEventListener("abort", onAbort, { once: true });
      inboxWait = (message) => {
        abort?.removeEventListener("abort", onAbort);
        resolve(message);
      };
      inboxError = (reason) => {
        abort?.removeEventListener("abort", onAbort);
        reject(new DirectResumeError(reason));
      };
    });
  };
  const readReject = (message: Record<string, unknown>): DirectRejectReason =>
    isReason(String(message.reason)) ? (message.reason as DirectRejectReason) : "invalid";

  try {
    clientNonce = randomNonce(defaultRandom);
    socket.send(
      JSON.stringify({
        v: 1,
        type: "hello",
        hostId: input.hostId,
        sessionId: input.sessionId,
        clientPublicKey: input.clientPublicKey,
        peerGeneration: input.peerGeneration,
        clientNonce,
      }),
    );
    const challengeMessage = await nextMessage();
    if (challengeMessage.type === "reject") throw new DirectResumeError(readReject(challengeMessage));
    if (challengeMessage.type !== "challenge") throw new DirectResumeError("invalid");
    const challengeId = readNonce(challengeMessage.challenge);
    const membership = readId(challengeMessage.membershipId);
    const epoch = readCount(challengeMessage.authEpoch);
    const leaseGeneration = readCount(challengeMessage.generation);
    const nonce = readNonce(challengeMessage.hostNonce);
    const challengeSignature = typeof challengeMessage.signature === "string" ? challengeMessage.signature : "";
    if (!challengeId || !membership || !epoch || !leaseGeneration || !nonce) throw new DirectResumeError("invalid");
    challenge = challengeId;
    membershipId = membership;
    authEpoch = epoch;
    generation = leaseGeneration;
    hostNonce = nonce;
    const challengeTranscript = directResumeTranscript("host-challenge", {
      hostId: input.hostId,
      sessionId: input.sessionId,
      membershipId,
      generation,
      authEpoch,
      peerGeneration: input.peerGeneration,
      clientPublicKey: input.clientPublicKey,
      hostPublicKey: input.hostPublicKey,
      clientNonce,
      hostNonce,
      challenge,
    });
    const hostOk = await Effect.runPromise(
      verifyEd25519Base64Url(challengeSignature, textBytes(challengeTranscript), input.hostPublicKey),
    );
    if (!hostOk) throw new DirectResumeError("invalid");
    const proofTranscript = directResumeTranscript("client-proof", {
      hostId: input.hostId,
      sessionId: input.sessionId,
      membershipId,
      generation,
      authEpoch,
      peerGeneration: input.peerGeneration,
      clientPublicKey: input.clientPublicKey,
      hostPublicKey: input.hostPublicKey,
      clientNonce,
      hostNonce,
      challenge,
    });
    const proofSignature = input.signProof
      ? await input.signProof(proofTranscript)
      : await signTranscript(input.secretKey, proofTranscript);
    socket.send(JSON.stringify({ v: 1, type: "proof", challenge, signature: proofSignature }));
    const readyMessage = await nextMessage();
    if (readyMessage.type === "reject") throw new DirectResumeError(readReject(readyMessage));
    if (readyMessage.type !== "ready" || readyMessage.challenge !== challenge) throw new DirectResumeError("invalid");
    const readySignature = typeof readyMessage.signature === "string" ? readyMessage.signature : "";
    const readyTranscript = directResumeTranscript("host-ready", {
      hostId: input.hostId,
      sessionId: input.sessionId,
      membershipId,
      generation,
      authEpoch,
      peerGeneration: input.peerGeneration,
      clientPublicKey: input.clientPublicKey,
      hostPublicKey: input.hostPublicKey,
      clientNonce,
      hostNonce,
      challenge,
    });
    const readyOk = await Effect.runPromise(
      verifyEd25519Base64Url(readySignature, textBytes(readyTranscript), input.hostPublicKey),
    );
    if (!readyOk) throw new DirectResumeError("invalid");
  } catch (error) {
    try {
      socket.close();
    } catch {
      // The failed attempt does not keep a socket.
    }
    socket.removeEventListener("message", onInboxMessage);
    socket.removeEventListener("close", onInboxClose);
    throw error instanceof DirectResumeError ? error : new DirectResumeError("invalid");
  }
  socket.removeEventListener("message", onInboxMessage);
  socket.removeEventListener("close", onInboxClose);

  const readyAt = Date.now();
  let closed = false;
  let firstReadAt: number | null = null;
  const frames: Array<(frame: string) => void> = [];
  const closes: Array<() => void> = [];
  const markClosed = () => {
    if (closed) return;
    closed = true;
    for (const listener of closes) listener();
  };
  socket.addEventListener("close", markClosed);
  socket.addEventListener("message", (event) => {
    const text = socketText(event.data);
    if (text === null) {
      markClosed();
      try {
        socket.close();
      } catch {
        // Already closing.
      }
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      markClosed();
      return;
    }
    if (!isRecord(parsed)) return;
    if (parsed.type === "reject") {
      markClosed();
      try {
        socket.close();
      } catch {
        // The host already ended the socket.
      }
      return;
    }
    if (parsed.type !== "rpc" || typeof parsed.frame !== "string") return;
    if (firstReadAt === null) firstReadAt = Date.now();
    for (const listener of frames) listener(parsed.frame);
  });
  const link: DirectRpcLink = {
    generation: input.peerGeneration,
    openedAt,
    readyAt,
    get firstReadAt() {
      return firstReadAt;
    },
    sendRpc(frame: string): boolean {
      if (closed || socket.readyState === 3 || socket.readyState === 2) return false;
      const envelope = encodeDirectRpcEnvelope(frame);
      if (byteLength(envelope) > DIRECT_RESUME_MAX_FRAME_BYTES) return false;
      try {
        socket.send(envelope);
        return true;
      } catch {
        return false;
      }
    },
    close() {
      markClosed();
      try {
        socket.close();
      } catch {
        // Close is idempotent.
      }
    },
    onFrame(listener) {
      frames.push(listener);
    },
    onClose(listener) {
      closes.push(listener);
    },
  };
  return link;
}

/** The direct attempt has the deadline. The existing attempt decides the race when it is ready first. */
export function raceDirectResume(input: {
  startDirect: (signal: AbortSignal, onOpen: () => void) => Promise<DirectRpcLink>;
  existingReady: Promise<void>;
  deadlineMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<DirectResumeRace> {
  const now = input.now ?? Date.now;
  const started = now();
  const deadlineMs = input.deadlineMs ?? DIRECT_RESUME_RACE_MS;
  const abort = new AbortController();
  let settled = false;
  let link: DirectRpcLink | null = null;
  let directOpenedMs: number | null = null;
  let directReadyMs: number | null = null;
  let existingReadyMs: number | null = null;

  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (winner: "direct" | "existing") => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener("abort", onParentAbort);
      if (winner !== "direct") {
        abort.abort();
        link?.close();
        link = null;
      }
      resolve({
        winner,
        link: winner === "direct" ? link : null,
        directOpenedMs,
        directReadyMs,
        existingReadyMs,
      });
    };
    const onParentAbort = () => finish("existing");
    if (input.signal?.aborted) {
      finish("existing");
      return;
    }
    input.signal?.addEventListener("abort", onParentAbort, { once: true });
    timer = setTimeout(() => finish("existing"), deadlineMs);
    input.existingReady.then(
      () => {
        existingReadyMs = now() - started;
        finish("existing");
      },
      () => undefined,
    );
    input
      .startDirect(abort.signal, () => {
        if (directOpenedMs === null) directOpenedMs = now() - started;
      })
      .then(
        (ready) => {
          if (settled || abort.signal.aborted) {
            ready.close();
            return;
          }
          link = ready;
          directReadyMs = now() - started;
          finish("direct");
        },
        () => undefined,
      );
  });
}
