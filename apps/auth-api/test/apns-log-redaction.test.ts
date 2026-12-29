import { generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
import { type ClientHttp2Session, connect, createServer, type ServerHttp2Session } from "node:http2";
import type { LiveActivityRelayPush } from "@pokebots/contracts/live-activity-relay";
import type { NotificationRelayPush } from "@pokebots/contracts/notification-relay";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApnsFetch } from "../src/self-hosted/apns-fetch";
import { type ApnsConfig, ApnsRelaySender } from "../src/server/live-activity-relay";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const TEST_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const TEST_KEY_ID = "KEYIDSECRET";
const TEST_TEAM_ID = "TEAMIDSECR";
const TEST_TOPIC = "com.example.private.topic";
const DEVICE_TOKEN = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
const SESSION_ID = "session-secret-identifier-42";
const SEALED_BYTES = "U2VhbGVkUGF5bG9hZEJ5dGVzU2VjcmV0";
const RAW_SECRET = "super-secret-value-never-log";
const APNS_TEST_URL = `https://api.push.apple.com/3/device/${DEVICE_TOKEN}`;

const BASE_CONFIG: ApnsConfig = {
  privateKey: TEST_PRIVATE_KEY,
  keyId: TEST_KEY_ID,
  teamId: TEST_TEAM_ID,
  topic: TEST_TOPIC,
};

class FakeHttp2Stream extends EventEmitter {
  destroyed = false;
  destroyCalls = 0;
  endCalls = 0;
  readonly endImpl: ((chunk?: string) => void) | null;
  readonly destroyImpl: (() => void) | null;

  constructor(endImpl: ((chunk?: string) => void) | null = null, destroyImpl: (() => void) | null = null) {
    super();
    this.endImpl = endImpl;
    this.destroyImpl = destroyImpl;
  }

  end(chunk?: string): this {
    this.endCalls += 1;
    this.endImpl?.(chunk);
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    this.destroyCalls += 1;
    this.destroyImpl?.();
    return this;
  }
}

class FakeHttp2Session extends EventEmitter {
  destroyed = false;
  destroyCalls = 0;
  readonly stream: FakeHttp2Stream;
  readonly requestThrows: Error | null;
  readonly requestImpl: ((session: FakeHttp2Session, stream: FakeHttp2Stream) => void) | null;
  readonly destroyImpl: (() => void) | null;

  constructor(
    stream: FakeHttp2Stream,
    requestThrows: Error | null = null,
    requestImpl: ((session: FakeHttp2Session, stream: FakeHttp2Stream) => void) | null = null,
    destroyImpl: (() => void) | null = null,
  ) {
    super();
    this.stream = stream;
    this.requestThrows = requestThrows;
    this.requestImpl = requestImpl;
    this.destroyImpl = destroyImpl;
  }

  request(_headers: Record<string, string>): FakeHttp2Stream {
    this.requestImpl?.(this, this.stream);
    if (this.requestThrows) throw this.requestThrows;
    return this.stream;
  }

  destroy(): this {
    this.destroyed = true;
    this.destroyCalls += 1;
    this.destroyImpl?.();
    return this;
  }
}

function assertInertErrorListenerOnly(emitter: EventEmitter): void {
  expect(emitter.eventNames()).toEqual(["error"]);
  const listeners = emitter.listeners("error");
  expect(listeners).toHaveLength(1);
  const [handler] = listeners;
  expect(typeof handler).toBe("function");
  expect(() => {
    emitter.emit("error", new Error("late ECONNRESET 1"));
    emitter.emit("error", new Error("late ECONNRESET 2"));
  }).not.toThrow();
  expect(emitter.listeners("error")).toEqual([handler]);
}

function assertSharedInertErrorHandler(first: EventEmitter, second: EventEmitter): void {
  assertInertErrorListenerOnly(first);
  assertInertErrorListenerOnly(second);
  expect(first.listeners("error")[0]).toBe(second.listeners("error")[0]);
}

function trackSessionClose(session: ClientHttp2Session): Promise<void> {
  if (session.closed) return Promise.resolve();
  return new Promise((resolve) => {
    session.once("close", () => resolve());
  });
}

function makeNotification(environment: "production" | "development"): NotificationRelayPush {
  return {
    token: DEVICE_TOKEN,
    environment,
    sessionId: SESSION_ID,
    sealed: SEALED_BYTES,
    sound: "default",
    timestamp: 1_767_045_297,
  };
}

function makeLiveActivity(environment: "production" | "development"): LiveActivityRelayPush {
  return {
    token: DEVICE_TOKEN,
    environment,
    event: "update",
    sealed: SEALED_BYTES,
    timestamp: 1_767_045_297,
    staleAt: 1_767_048_897,
    priority: 10,
    alert: null,
  };
}

function loggedText(calls: unknown[][]): string {
  return calls.map((call) => call.map(String).join(" ")).join("\n");
}

function assertNoSensitiveData(text: string, authHeaders: readonly string[]): void {
  for (const forbidden of [
    DEVICE_TOKEN,
    SESSION_ID,
    SEALED_BYTES,
    RAW_SECRET,
    TEST_KEY_ID,
    TEST_TEAM_ID,
    TEST_TOPIC,
    "api.push.apple.com",
    "api.sandbox.push.apple.com",
    "PRIVATE KEY",
    "bearer ",
    ...authHeaders,
  ]) {
    expect(text).not.toContain(forbidden);
  }
}

describe("APNs alert status log redaction", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs only environment, bounded HTTP status, and allowlisted Apple reason for real alert responses", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const authHeaders: string[] = [];
    const responses: Array<() => Promise<Response>> = [
      async () => new Response(null, { status: 200 }),
      async () => new Response(JSON.stringify({ reason: "TopicDisallowed" }), { status: 400 }),
      async () => new Response(JSON.stringify({ reason: "BadDeviceToken" }), { status: 400 }),
      async () => new Response(JSON.stringify({ reason: "BadEnvironmentKeyInToken" }), { status: 403 }),
      async () => new Response(JSON.stringify({ reason: "Unregistered", timestamp: 1_767_045_297 }), { status: 410 }),
      async () => new Response(JSON.stringify({ reason: "TooManyRequests" }), { status: 429 }),
      async () => new Response(JSON.stringify({ reason: "Shutdown" }), { status: 503 }),
    ];
    let index = 0;
    const sender = new ApnsRelaySender(BASE_CONFIG, async (_input, init) => {
      const auth = new Headers(init.headers).get("authorization");
      if (auth) authHeaders.push(auth);
      const next = responses[index];
      index += 1;
      if (!next) throw new Error("Unexpected fetch call");
      return next();
    });

    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("sent");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("rejected");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("development")))).toBe("gone");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("rejected");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("development")))).toBe("gone");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("unavailable");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("development")))).toBe("unavailable");

    expect(infoSpy.mock.calls).toEqual([["APNs alert response:", "production", "status=200", "reason=none"]]);
    expect(warnSpy.mock.calls).toEqual([
      ["APNs alert response:", "production", "status=400", "reason=TopicDisallowed"],
      ["APNs alert response:", "development", "status=400", "reason=BadDeviceToken"],
      ["APNs alert response:", "production", "status=403", "reason=BadEnvironmentKeyInToken"],
      ["APNs alert response:", "development", "status=410", "reason=Unregistered"],
      ["APNs alert response:", "production", "status=429", "reason=TooManyRequests"],
      ["APNs alert response:", "development", "status=503", "reason=Shutdown"],
    ]);
    assertNoSensitiveData(loggedText([...infoSpy.mock.calls, ...warnSpy.mock.calls]), authHeaders);
  });

  it("maps unknown, prototype, malformed, and transport failures to fixed categories without leaking raw text", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const authHeaders: string[] = [];
    const responses: Array<() => Promise<Response>> = [
      async () =>
        new Response(JSON.stringify({ reason: `ArbitraryReason ${RAW_SECRET} ${DEVICE_TOKEN}` }), { status: 400 }),
      async () => new Response(JSON.stringify({ reason: "__proto__" }), { status: 400 }),
      async () => new Response(JSON.stringify({ reason: "constructor" }), { status: 400 }),
      async () => new Response(`<html>${RAW_SECRET} ${DEVICE_TOKEN}</html>`, { status: 400 }),
      async () =>
        Promise.reject(new Error(`connect failed https://api.push.apple.com/3/device/${DEVICE_TOKEN} ${RAW_SECRET}`)),
    ];
    let index = 0;
    const sender = new ApnsRelaySender(BASE_CONFIG, async (_input, init) => {
      const auth = new Headers(init.headers).get("authorization");
      if (auth) authHeaders.push(auth);
      const next = responses[index];
      index += 1;
      if (!next) throw new Error("Unexpected fetch call");
      return next();
    });

    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("rejected");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("rejected");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("development")))).toBe("rejected");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("development")))).toBe("rejected");
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("unavailable");

    expect(infoSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([
      ["APNs alert response:", "production", "status=400", "reason=unknown"],
      ["APNs alert response:", "production", "status=400", "reason=unknown"],
      ["APNs alert response:", "development", "status=400", "reason=unknown"],
      ["APNs alert response:", "development", "status=400", "reason=none"],
      ["APNs alert response:", "production", "status=unavailable", "reason=transport_error"],
    ]);
    assertNoSensitiveData(loggedText(warnSpy.mock.calls), authHeaders);
  });

  it("refreshes the cached provider token on InvalidProviderToken and logs nothing for Live Activities or dev proxy", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let nowMs = 1_767_045_297_000;
    const authHeaders: string[] = [];
    let callCount = 0;
    const sender = new ApnsRelaySender(
      BASE_CONFIG,
      async (_input, init) => {
        callCount += 1;
        const auth = new Headers(init.headers).get("authorization");
        if (auth) authHeaders.push(auth);
        if (callCount === 1) return new Response(JSON.stringify({ reason: "InvalidProviderToken" }), { status: 403 });
        if (callCount === 2) return new Response(null, { status: 200 });
        return new Response(JSON.stringify({ reason: "TopicDisallowed" }), { status: 400 });
      },
      () => nowMs,
    );

    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("rejected");
    nowMs += 2_000;
    expect(await Effect.runPromise(sender.sendNotification(makeNotification("production")))).toBe("sent");
    expect(authHeaders).toHaveLength(2);
    expect(authHeaders[0]).not.toBe(authHeaders[1]);

    // Live Activity pushes emit no alert diagnostic logs.
    expect(await Effect.runPromise(sender.send(makeLiveActivity("production")))).toBe("rejected");

    // Local development proxy sends emit no real APNs alert diagnostic logs.
    const devSender = new ApnsRelaySender(
      { ...BASE_CONFIG, origin: "http://127.0.0.1:3100/__dev/apns" },
      async () => new Response(JSON.stringify({ reason: "TopicDisallowed" }), { status: 400 }),
    );
    expect(await Effect.runPromise(devSender.sendNotification(makeNotification("development")))).toBe("rejected");

    expect(infoSpy.mock.calls).toEqual([["APNs alert response:", "production", "status=200", "reason=none"]]);
    expect(warnSpy.mock.calls).toEqual([
      ["APNs alert response:", "production", "status=403", "reason=InvalidProviderToken"],
    ]);
    assertNoSensitiveData(loggedText([...infoSpy.mock.calls, ...warnSpy.mock.calls]), authHeaders);
  });

  it("refuses non-APNs origins and malformed URLs in createApnsFetch without exposing tokens or URLs", async () => {
    const transport = createApnsFetch(() => {
      throw new Error("Should not connect");
    });
    await expect(transport(`https://evil.example.com/3/device/${DEVICE_TOKEN}`, { method: "POST" })).rejects.toThrow(
      /^Unexpected APNs origin$/,
    );
    await expect(transport(`not-a-url/${DEVICE_TOKEN}/${RAW_SECRET}`, { method: "POST" })).rejects.toThrow(
      /^Unexpected APNs origin$/,
    );
  });

  it("cleans up stream, session, and listeners on abort, timeout, errors, and sync stream.end throws", async () => {
    // Pre-aborted signal rejects before opening a session.
    const connectSpy = vi.fn(() => {
      throw new Error("Should not connect");
    });
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      createApnsFetch(connectSpy)(APNS_TEST_URL, { method: "POST", signal: preAborted.signal }),
    ).rejects.toThrow(/^APNs request cancelled$/);
    expect(connectSpy).not.toHaveBeenCalled();

    // Mid-flight abort destroys stream and session, removes all listeners, and ignores late data.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const controller = new AbortController();
      const addSpy = vi.spyOn(controller.signal, "addEventListener");
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", signal: controller.signal });
      stream.emit("response", { ":status": 200 });
      stream.emit("data", Buffer.from("partial"));
      controller.abort();
      await expect(pending).rejects.toThrow(/^APNs request cancelled$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
      expect(addSpy).toHaveBeenCalledTimes(1);
      expect(removeSpy).toHaveBeenCalledTimes(1);
      // Late data after settle does not throw or re-settle.
      stream.emit("data", Buffer.alloc(32 * 1024, "x"));
      stream.emit("end");
    }

    // Stream timeout cleans up stream, session, and listeners.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const controller = new AbortController();
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", signal: controller.signal });
      stream.emit("timeout");
      await expect(pending).rejects.toThrow(/^APNs request timed out$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
      expect(removeSpy).toHaveBeenCalledTimes(1);
    }

    // Session timeout cleans up stream, session, and listeners.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const controller = new AbortController();
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", signal: controller.signal });
      session.emit("timeout");
      await expect(pending).rejects.toThrow(/^APNs request timed out$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
      expect(removeSpy).toHaveBeenCalledTimes(1);
    }

    // Synchronous session.request throw cleans up session and signal listener.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream, new Error("session closed"));
      const controller = new AbortController();
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
      await expect(
        createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", signal: controller.signal }),
      ).rejects.toThrow(/^session closed$/);
      expect(session.destroyed).toBe(true);
      assertInertErrorListenerOnly(session);
      expect(removeSpy).toHaveBeenCalledTimes(1);
    }

    // Session error cleans up stream, session, and listeners.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      session.emit("error", new Error("connection reset"));
      await expect(pending).rejects.toThrow(/^connection reset$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
    }

    // Stream error cleans up stream, session, and listeners.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      stream.emit("error", new Error("stream reset"));
      await expect(pending).rejects.toThrow(/^stream reset$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
    }

    // Synchronous stream.end throw rejects cleanly and cleans up stream, session, and signal listener.
    {
      const stream = new FakeHttp2Stream(() => {
        throw new Error("write after end");
      });
      const session = new FakeHttp2Session(stream);
      const controller = new AbortController();
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
      await expect(
        createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", body: "{}", signal: controller.signal }),
      ).rejects.toThrow(/^write after end$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
      expect(removeSpy).toHaveBeenCalledTimes(1);
    }
  });

  it("handles close-only paths while preserving completed responses and harmless GOAWAY", async () => {
    // Stream close-only before end rejects and cleans up.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      stream.emit("response", { ":status": 200 });
      stream.emit("data", Buffer.from('{"reason":'));
      stream.emit("close");
      await expect(pending).rejects.toThrow(/^APNs stream closed before end$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
    }

    // Session close-only before end rejects and cleans up.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      session.emit("close");
      await expect(pending).rejects.toThrow(/^APNs session closed before end$/);
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
    }

    // Harmless GOAWAY with an outstanding stream still resolves the completed response.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      session.emit("goaway", 0, 1);
      stream.emit("response", { ":status": 200 });
      stream.emit("data", Buffer.from(JSON.stringify({ ok: true })));
      stream.emit("end");
      const response = await pending;
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      // Late data or close after settle does not break the completed response.
      stream.emit("data", Buffer.alloc(32 * 1024, "z"));
      stream.emit("close");
      session.emit("close");
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
    }

    // Completed response whose stream `end` is queued in nextTick survives an immediate session `close`.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      stream.emit("response", { ":status": 400 });
      stream.emit("data", Buffer.from(JSON.stringify({ reason: "BadTopic" })));
      session.emit("close");
      process.nextTick(() => stream.emit("end"));
      const response = await pending;
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ reason: "BadTopic" });
      expect(stream.destroyed).toBe(true);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
    }
  });

  it("keeps one shared module-level inert error handler on stream and session across 200, failures, abort, and sync settle", async () => {
    // Two separate 200 completions share the exact same stateless error listener (no retained closures).
    const firstStream = new FakeHttp2Stream();
    const firstSession = new FakeHttp2Session(firstStream);
    {
      const pending = createApnsFetch(() => firstSession)(APNS_TEST_URL, { method: "POST", body: "{}" });
      firstStream.emit("response", { ":status": 200 });
      firstStream.emit("end");
      const response = await pending;
      expect(response.status).toBe(200);
      assertSharedInertErrorHandler(firstStream, firstSession);
    }
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", body: "{}" });
      stream.emit("response", { ":status": 200 });
      stream.emit("end");
      const response = await pending;
      expect(response.status).toBe(200);
      assertSharedInertErrorHandler(stream, session);
      assertSharedInertErrorHandler(firstStream, stream);
    }

    // Stream aborted and oversized response keep the same inert error handler and survive late errors.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      stream.emit("aborted");
      await expect(pending).rejects.toThrow(/^APNs stream aborted$/);
      assertSharedInertErrorHandler(stream, session);
      assertSharedInertErrorHandler(firstStream, stream);
    }
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream);
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      stream.emit("response", { ":status": 400 });
      stream.emit("data", Buffer.alloc(17 * 1024, "x"));
      await expect(pending).rejects.toThrow(/^APNs response too large$/);
      assertSharedInertErrorHandler(stream, session);
      assertSharedInertErrorHandler(firstStream, stream);
    }

    // Synchronous errors emitted during destroy() on either emitter cannot crash or re-enter request callbacks.
    {
      let sessionRef: FakeHttp2Session | null = null;
      const stream = new FakeHttp2Stream(null, () => {
        stream.emit("error", new Error("sync stream destroy error"));
        sessionRef?.emit("error", new Error("sync session error during stream destroy"));
      });
      const session = new FakeHttp2Session(stream, null, null, () => {
        session.emit("error", new Error("sync session destroy error"));
        stream.emit("error", new Error("sync stream error during session destroy"));
      });
      sessionRef = session;
      const pending = createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST" });
      stream.emit("response", { ":status": 200 });
      stream.emit("end");
      const response = await pending;
      expect(response.status).toBe(200);
      assertSharedInertErrorHandler(stream, session);
      assertSharedInertErrorHandler(firstStream, stream);
    }

    // Sync settle via session error during session.request destroys returned stream without attaching request listeners.
    {
      const stream = new FakeHttp2Stream();
      const session = new FakeHttp2Session(stream, null, (activeSession) => {
        activeSession.emit("error", new Error("sync session error during request"));
      });
      const addListenerSpy = vi.spyOn(stream, "on");
      await expect(createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", body: "{}" })).rejects.toThrow(
        /^sync session error during request$/,
      );
      expect(stream.destroyed).toBe(true);
      expect(stream.destroyCalls).toBe(1);
      expect(stream.endCalls).toBe(0);
      expect(session.destroyed).toBe(true);
      expect(addListenerSpy.mock.calls.map(([event]) => event)).toEqual(["error"]);
      assertSharedInertErrorHandler(stream, session);
      assertSharedInertErrorHandler(firstStream, stream);
    }

    // Sync settle via AbortSignal during session.request safely swallows stream.destroy() throws.
    {
      const controller = new AbortController();
      const stream = new FakeHttp2Stream(null, () => {
        throw new Error("destroy boom");
      });
      const session = new FakeHttp2Session(stream, null, () => {
        controller.abort();
      });
      await expect(
        createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", body: "{}", signal: controller.signal }),
      ).rejects.toThrow(/^APNs request cancelled$/);
      expect(stream.destroyed).toBe(true);
      expect(stream.destroyCalls).toBe(1);
      expect(stream.endCalls).toBe(0);
      expect(session.destroyed).toBe(true);
      assertSharedInertErrorHandler(stream, session);
      assertSharedInertErrorHandler(firstStream, stream);
    }

    // Sync settle via session timeout during session.request still installs inert error handler on already-destroyed stream.
    {
      const stream = new FakeHttp2Stream();
      stream.destroyed = true;
      const session = new FakeHttp2Session(stream, null, (activeSession) => {
        activeSession.emit("timeout");
      });
      await expect(createApnsFetch(() => session)(APNS_TEST_URL, { method: "POST", body: "{}" })).rejects.toThrow(
        /^APNs request timed out$/,
      );
      expect(stream.destroyCalls).toBe(0);
      expect(stream.endCalls).toBe(0);
      assertSharedInertErrorHandler(stream, session);
      assertSharedInertErrorHandler(firstStream, stream);
    }
  });

  it("survives realistic HTTP/2 TCP reset after response and mid-flight abort without uncaught exceptions", async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => {
      uncaught.push(error);
    };
    process.on("uncaughtException", onUncaught);

    let mode: "reset-after-200" | "abort-and-reset" = "reset-after-200";
    let heldReadyResolve: (() => void) | null = null;
    const heldReady = new Promise<void>((resolve) => {
      heldReadyResolve = resolve;
    });
    const serverSessions = new Set<ServerHttp2Session>();
    const server = createServer((req, res) => {
      if (mode === "reset-after-200") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("ok");
        req.stream.session?.socket?.resetAndDestroy();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.write("partial");
      const serverSession = req.stream.session;
      req.stream.once("close", () => {
        serverSession?.socket?.resetAndDestroy();
      });
      heldReadyResolve?.();
    });
    server.on("session", (serverSession) => {
      serverSessions.add(serverSession);
      serverSession.once("close", () => serverSessions.delete(serverSession));
    });

    try {
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      const address = server.address();
      expect(address && typeof address === "object").toBe(true);
      if (!address || typeof address !== "object") return;

      const sessionClosedPromises: Promise<void>[] = [];
      const apnsFetch = createApnsFetch(() => {
        const session = connect(`http://127.0.0.1:${address.port}`);
        sessionClosedPromises.push(trackSessionClose(session));
        return session;
      });

      // Reset immediately after 200 response: may resolve 200 or reject on ECONNRESET, never crash.
      for (let i = 0; i < 3; i += 1) {
        const result = await apnsFetch(APNS_TEST_URL, { method: "POST", body: "{}" }).catch((error: unknown) => error);
        if (result instanceof Response) {
          expect(result.status).toBe(200);
        } else {
          expect(result).toBeInstanceOf(Error);
        }
        await sessionClosedPromises.at(-1);
      }

      // Mid-flight abort followed by TCP RST from server: rejects cancelled, never crashes.
      mode = "abort-and-reset";
      const controller = new AbortController();
      const pending = apnsFetch(APNS_TEST_URL, { method: "POST", body: "{}", signal: controller.signal });
      await heldReady;
      controller.abort();
      await expect(pending).rejects.toThrow(/^APNs request cancelled$/);
      await sessionClosedPromises.at(-1);
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
      for (const serverSession of serverSessions) {
        if (!serverSession.destroyed) serverSession.destroy();
      }
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});
