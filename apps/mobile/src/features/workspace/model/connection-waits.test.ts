import { sourceText } from "@pokebots/i18n/source";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionWaits } from "./connection-waits";

afterEach(() => vi.useRealTimers());

describe("ConnectionWaits", () => {
  it("releases a request once after any number of failed attempts", async () => {
    const waits = new ConnectionWaits();
    const send = vi.fn();
    waits.update("server", "waiting");
    const result = waits.whenConnected("server").then(send);
    waits.update("server", "connecting");
    waits.update("server", "cooldown");
    await waits.whenConnected("other");
    expect(send).not.toHaveBeenCalled();
    waits.update("server", "online");
    waits.update("server", "online");
    await result;
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("expires each wait even when the server keeps retrying", async () => {
    vi.useFakeTimers();
    const waits = new ConnectionWaits();
    waits.update("server", "connecting");
    const send = vi.fn();
    const first = expect(waits.whenConnected("server").then(send)).rejects.toThrow(
      sourceText("error.remote.selectedServerOffline"),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    waits.update("server", "cooldown");
    const second = waits.whenConnected("server").then(send);
    await vi.advanceTimersByTimeAsync(30_000);
    await first;
    expect(send).not.toHaveBeenCalled();
    waits.update("server", "online");
    await second;
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects waits on suspension, removal and sign-out", async () => {
    const waits = new ConnectionWaits();
    const stop = new Error("Session ended");
    for (const id of ["suspended", "removed", "signed-out"]) waits.update(id, "connecting");
    const suspended = expect(waits.whenConnected("suspended")).rejects.toThrow(
      sourceText("error.remote.selectedServerOffline"),
    );
    const removed = expect(waits.whenConnected("removed")).rejects.toBe(stop);
    const signedOut = expect(waits.whenConnected("signed-out")).rejects.toBe(stop);
    waits.update("suspended", "suspended");
    await expect(waits.whenConnected("suspended")).rejects.toThrow(sourceText("error.remote.selectedServerOffline"));
    waits.drop("removed", stop);
    waits.dropAll(stop);
    await Promise.all([suspended, removed, signedOut]);
  });
});
