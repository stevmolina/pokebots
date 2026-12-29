import { afterEach, describe, expect, it, vi } from "vitest";
import { createBackgroundSendController, pendingSendServers } from "./background-send-controller";
import type { OutboxMessage } from "./outbox";

function outboxMessage(
  overrides: Partial<OutboxMessage> & { clientMessageId: string; serverId?: string },
): OutboxMessage {
  const { serverId = "server-a", ...rest } = overrides;
  return {
    target: { kind: "agent", serverId, agentId: "agent-1" },
    text: "hello",
    replyToMessageId: null,
    files: [],
    createdAt: "2026-12-29T00:00:00.000Z",
    firstAttemptAt: null,
    repeatSafe: false,
    state: "waiting",
    messageId: null,
    error: null,
    returned: false,
    stopped: false,
    ...rest,
  };
}

describe("pendingSendServers", () => {
  it("includes only waiting and sending messages that are not being edited", () => {
    const servers = pendingSendServers({
      messages: [
        outboxMessage({ clientMessageId: "m1", serverId: "s-sending", state: "sending" }),
        outboxMessage({ clientMessageId: "m2", serverId: "s-waiting", state: "waiting" }),
        outboxMessage({ clientMessageId: "m3", serverId: "s-sent", state: "sent" }),
        outboxMessage({ clientMessageId: "m4", serverId: "s-failed", state: "failed" }),
        outboxMessage({ clientMessageId: "m5", serverId: "s-editing", state: "waiting" }),
      ],
      editing: new Set(["m5"]),
    });
    expect([...servers].sort()).toEqual(["s-sending", "s-waiting"]);
  });
});

describe("createBackgroundSendController", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps sending servers active across backgrounding and releases them when sending finishes", () => {
    vi.useFakeTimers();
    const nativeStates: boolean[] = [];
    const controller = createBackgroundSendController({
      foreground: true,
      maxBackgroundMs: 30_000,
      setNativePending: (pending) => nativeStates.push(pending),
    });

    controller.setServers("chat", new Set(["server-a"]));
    expect([...controller.snapshot()]).toEqual(["server-a"]);
    expect(nativeStates).toEqual([true]);

    // User immediately leaves the app after pressing Send.
    controller.setForeground(false);
    expect([...controller.snapshot()]).toEqual(["server-a"]);
    expect(nativeStates).toEqual([true]);

    // Upload + send completes 5 seconds later in the background.
    vi.advanceTimersByTime(5_000);
    controller.setServers("chat", new Set());
    expect([...controller.snapshot()]).toEqual([]);
    expect(nativeStates).toEqual([true, false]);

    // Safety timer was cleared; advancing past maxBackgroundMs does nothing.
    vi.advanceTimersByTime(60_000);
    expect(nativeStates).toEqual([true, false]);
    controller.dispose();
  });

  it("merges chat and task outbox servers independently", () => {
    const nativeStates: boolean[] = [];
    const controller = createBackgroundSendController({
      foreground: false,
      maxBackgroundMs: 30_000,
      setNativePending: (pending) => nativeStates.push(pending),
    });

    controller.setServers("chat", new Set(["server-a"]));
    controller.setServers("task", new Set(["server-b"]));
    expect([...controller.snapshot()].sort()).toEqual(["server-a", "server-b"]);
    expect(nativeStates).toEqual([true]);

    controller.setServers("chat", new Set());
    expect([...controller.snapshot()]).toEqual(["server-b"]);
    expect(nativeStates).toEqual([true]);

    controller.setServers("task", new Set());
    expect([...controller.snapshot()]).toEqual([]);
    expect(nativeStates).toEqual([true, false]);
    controller.dispose();
  });

  it("releases background servers on OS expiration and resets on foreground return", () => {
    vi.useFakeTimers();
    const nativeStates: boolean[] = [];
    const notifications = vi.fn();
    const controller = createBackgroundSendController({
      foreground: true,
      maxBackgroundMs: 30_000,
      setNativePending: (pending) => nativeStates.push(pending),
    });
    const unsubscribe = controller.subscribe(notifications);

    controller.setServers("chat", new Set(["server-a"]));
    controller.setForeground(false);
    expect([...controller.snapshot()]).toEqual(["server-a"]);

    // iOS background task expires before a giant upload finishes.
    controller.expire();
    expect([...controller.snapshot()]).toEqual([]);
    expect(nativeStates).toEqual([true, false]);

    // Returning to the foreground resets expiration so the pending server can finish.
    controller.setForeground(true);
    expect([...controller.snapshot()]).toEqual(["server-a"]);
    expect(nativeStates).toEqual([true, false, true]);

    unsubscribe();
    controller.dispose();
  });

  it("falls back to maxBackgroundMs safety timer if no OS expiration event fires", () => {
    vi.useFakeTimers();
    const nativeStates: boolean[] = [];
    const controller = createBackgroundSendController({
      foreground: true,
      maxBackgroundMs: 25_000,
      setNativePending: (pending) => nativeStates.push(pending),
    });

    controller.setServers("chat", new Set(["server-a"]));
    controller.setForeground(false);
    vi.advanceTimersByTime(24_999);
    expect([...controller.snapshot()]).toEqual(["server-a"]);

    vi.advanceTimersByTime(1);
    expect([...controller.snapshot()]).toEqual([]);
    expect(nativeStates).toEqual([true, false]);
    controller.dispose();
  });
});
