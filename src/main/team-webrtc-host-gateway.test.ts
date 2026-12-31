import { EventEmitter } from "node:events";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteWorkflowError } from "./remote-service-effects";
import { TeamWebRtcHostGateway } from "./team-webrtc-host-gateway";

vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, MessageChannelMain: class {} }));

const HOST = "host-1";

/** Signal as the host sees it: a host that is in `joined` can get devices. */
function signal() {
  const joined = new Set<string>();
  const calls: string[] = [];
  const bridge = Object.assign(new EventEmitter(), {
    start: () => Effect.void,
    connect: ({ peerId, token }: { peerId: string; token: string }) =>
      Effect.sync(() => {
        calls.push(`connect ${token}`);
        joined.add(peerId);
        bridge.emit("signalReady", peerId);
      }),
    disconnect: (peerId: string) =>
      Effect.sync(() => {
        calls.push("disconnect");
        joined.delete(peerId);
      }),
    disconnectPeer: () => Effect.void,
    setPrivateNetwork: () => Effect.void,
    send: () => Effect.void,
  });
  let tickets = 0;
  const renewal = { fails: 0 };
  const gateway = new TeamWebRtcHostGateway({
    bridge: bridge as never,
    store: {} as never,
    appVersion: "1.0.0",
    transferDirectory: "/tmp/unused",
    renewSignal: () =>
      Effect.suspend(() => {
        if (renewal.fails > 0) {
          renewal.fails -= 1;
          return Effect.fail(new RemoteWorkflowError({ cause: new Error("offline") }));
        }
        tickets += 1;
        return Effect.succeed({ signalUrl: "wss://signal.test", ticket: `ticket-${tickets}` });
      }),
  });
  const start = () =>
    Effect.runPromise(
      gateway.start({ hostId: HOST, signalUrl: "wss://signal.test", ticket: "first", localApiPort: 1 }),
    );
  return { gateway, bridge, joined, calls, renewal, start };
}

describe("TeamWebRtcHostGateway release", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => void vi.useRealTimers());

  it("leaves Signal, so that no device can reconnect, and joins with a new ticket", async () => {
    const { gateway, joined, calls, start } = signal();
    await start();
    await expect(Effect.runPromise(gateway.release())).resolves.toBe(true);
    expect(joined.has(HOST)).toBe(false);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(calls).toEqual(["connect first", "disconnect"]);

    await Effect.runPromise(gateway.restore());
    await vi.waitFor(() => expect(joined.has(HOST)).toBe(true));
    expect(calls.at(-1)).toBe("connect ticket-1");
  });

  it("does nothing on a second release or restore", async () => {
    const { gateway, calls, start } = signal();
    await start();
    await Effect.runPromise(gateway.release());
    await Effect.runPromise(gateway.release());
    expect(calls).toEqual(["connect first", "disconnect"]);
    await Effect.runPromise(gateway.restore());
    await vi.waitFor(() => expect(calls.at(-1)).toBe("connect ticket-1"));
    const count = calls.length;
    await Effect.runPromise(gateway.restore());
    expect(calls).toHaveLength(count);
  });

  it("tries again when the network is not back at the restore", async () => {
    const { gateway, joined, renewal, start } = signal();
    await start();
    await Effect.runPromise(gateway.release());
    renewal.fails = 2;
    await Effect.runPromise(gateway.restore());
    await vi.advanceTimersByTimeAsync(4_000);
    expect(joined.has(HOST)).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(joined.has(HOST)).toBe(true);
  });

  it("stops the retry when the computer lets go again", async () => {
    const { gateway, joined, renewal, start } = signal();
    await start();
    await Effect.runPromise(gateway.release());
    renewal.fails = 1;
    await Effect.runPromise(gateway.restore());
    await vi.advanceTimersByTimeAsync(100);
    await expect(Effect.runPromise(gateway.release())).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(joined.has(HOST)).toBe(false);
  });

  it("has nothing to release before a start and after a stop", async () => {
    const { gateway, calls, start } = signal();
    await expect(Effect.runPromise(gateway.release())).resolves.toBe(false);
    await start();
    await Effect.runPromise(gateway.release());
    await Effect.runPromise(gateway.stop());
    const count = calls.length;
    await Effect.runPromise(gateway.restore());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(count);
  });
});
