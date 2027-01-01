import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteWorkflowError } from "./remote-service-effects";
import { TeamStore } from "./team-store";
import { TeamWebRtcBridge } from "./team-webrtc-bridge";
import { TeamWebRtcHostGateway } from "./team-webrtc-host-gateway";

const HOST = "host-1";

/** Signal as the host sees it: a host that is in `joined` can get devices. */
class SignalBridge extends TeamWebRtcBridge {
  readonly joined = new Set<string>();
  readonly calls: string[] = [];

  override readonly start = Effect.fn("SignalBridge.start")(() => Effect.void);

  override readonly connect = Effect.fn("SignalBridge.connect")((input: { peerId: string; token: string }) =>
    Effect.sync(() => {
      this.calls.push(`connect ${input.token}`);
      this.joined.add(input.peerId);
      this.emit("signalReady", input.peerId);
    }),
  );

  override readonly disconnect = Effect.fn("SignalBridge.disconnect")((peerId: string) =>
    Effect.sync(() => {
      this.calls.push("disconnect");
      this.joined.delete(peerId);
    }),
  );
}

function signal() {
  const bridge = new SignalBridge();
  let tickets = 0;
  const renewal = { fails: 0 };
  const gateway = new TeamWebRtcHostGateway({
    bridge,
    // Release and restore do not read the store; no device connects here.
    store: new TeamStore("/tmp/unused-team.json"),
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
  return { gateway, joined: bridge.joined, calls: bridge.calls, renewal, start };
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
