import { generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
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
  readonly endImpl: ((chunk?: string) => void) | null;

  constructor(endImpl: ((chunk?: string) => void) | null = null) {
    super();
    this.endImpl = endImpl;
  }

  end(chunk?: string): this {
    this.endImpl?.(chunk);
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    this.destroyCalls += 1;
    return this;
  }
}

class FakeHttp2Session extends EventEmitter {
  destroyed = false;
  destroyCalls = 0;
  readonly stream: FakeHttp2Stream;
  readonly requestThrows: Error | null;

  constructor(stream: FakeHttp2Stream, requestThrows: Error | null = null) {
    super();
    this.stream = stream;
    this.requestThrows = requestThrows;
  }

  request(_headers: Record<string, string>): FakeHttp2Stream {
    if (this.requestThrows) throw this.requestThrows;
    return this.stream;
  }

  destroy(): this {
    this.destroyed = true;
    this.destroyCalls += 1;
    return this;
  }
}

function assertAllListenersRemoved(emitter: EventEmitter): void {
  expect(emitter.eventNames()).toEqual([]);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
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
      assertAllListenersRemoved(stream);
      assertAllListenersRemoved(session);
    }
  });
});
