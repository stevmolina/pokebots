import { encodeTeamProtocolV2Frame } from "@pokebots/contracts/team-protocol/v2";
import { errorReference } from "@pokebots/user-errors/reference";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRemoteFileSender } from "../../packages/team-client/src/file-upload";

describe("createRemoteFileSender disconnect references", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tags cancel() on peer close with http/503/remote_disconnected", async () => {
    const opened = Promise.withResolvers<void>();
    const sender = createRemoteFileSender(
      () =>
        Effect.sync(() => {
          opened.resolve();
        }),
      () => "tx-close",
    );
    const pending = Effect.runPromiseExit(
      sender.upload({
        name: "photo.jpg",
        mimeType: "image/jpeg",
        base64: "AAAA",
      }),
    );
    await opened.promise;
    sender.cancel();
    const exit = await pending;
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      const error = exit.cause.reasons.find((r) => r._tag === "Fail")?.error;
      expect(errorReference(error)).toBe("http/503/remote_disconnected");
    }
  });

  it("preserves http/503/remote_disconnected from the underlying transport", async () => {
    const dropped = Object.assign(new Error("The selected server is offline."), {
      reference: "http/503/remote_disconnected",
    });
    const sender = createRemoteFileSender(
      () => Effect.fail(dropped),
      () => "tx-offline",
    );
    const exit = await Effect.runPromiseExit(
      sender.upload({
        name: "photo.jpg",
        mimeType: "image/jpeg",
        base64: "AAAA",
      }),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      const error = exit.cause.reasons.find((r) => r._tag === "Fail")?.error;
      expect(errorReference(error)).toBe("http/503/remote_disconnected");
    }
  });

  it("does not tag host file-cancel rejection as a disconnect", async () => {
    const opened = Promise.withResolvers<void>();
    const sender = createRemoteFileSender(
      () =>
        Effect.sync(() => {
          opened.resolve();
        }),
      () => "tx-reject",
    );
    const pending = Effect.runPromiseExit(
      sender.upload({
        name: "photo.jpg",
        mimeType: "image/jpeg",
        base64: "AAAA",
      }),
    );
    await opened.promise;
    sender.receive(
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "file-cancel",
        transferId: "tx-reject",
        reason: "Rejected by host",
      }),
    );
    const exit = await pending;
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      const error = exit.cause.reasons.find((r) => r._tag === "Fail")?.error;
      expect(errorReference(error)).not.toBe("http/503/remote_disconnected");
    }
  });

  it("tags upload timeout with timeout/upload", async () => {
    vi.useFakeTimers();
    const opened = Promise.withResolvers<void>();
    const sender = createRemoteFileSender(
      () =>
        Effect.sync(() => {
          opened.resolve();
        }),
      () => "tx-timeout",
    );
    const pending = Effect.runPromiseExit(
      sender.upload({
        name: "photo.jpg",
        mimeType: "image/jpeg",
        base64: "AAAA",
      }),
    );
    await opened.promise;
    await vi.advanceTimersByTimeAsync(60_000);
    const exit = await pending;
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      const error = exit.cause.reasons.find((r) => r._tag === "Fail")?.error;
      expect(errorReference(error)).toBe("timeout/upload");
    }
  });
});
