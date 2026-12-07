import { describe, expect, it } from "vitest";
import { canUseChatActions, showsConnectionStatus } from "./server-status";

describe("cached chat actions", () => {
  it("allows actions during an attempt and between retries", () => {
    expect(canUseChatActions({ state: "connecting" }, true)).toBe(true);
    expect(canUseChatActions({ state: "offline" }, true)).toBe(true);
  });

  it("honors read-only chats and suspended recovery", () => {
    expect(canUseChatActions({ state: "online" }, false)).toBe(false);
    expect(canUseChatActions({ state: "error" }, true)).toBe(false);
    expect(canUseChatActions(undefined, true)).toBe(false);
  });
});

describe("connection line under a chat", () => {
  it("stays hidden while the app opens its first connection", () => {
    expect(showsConnectionStatus({ state: "connecting", initialConnectionPending: true })).toBe(false);
    expect(showsConnectionStatus({ state: "offline", initialConnectionPending: true })).toBe(false);
  });

  it("stays hidden during a quiet resume", () => {
    expect(showsConnectionStatus({ state: "connecting", initialConnectionPending: false, resuming: true })).toBe(false);
    expect(showsConnectionStatus({ state: "offline", initialConnectionPending: false, resuming: true })).toBe(false);
  });

  it("shows after a connection drops, and hides once online", () => {
    expect(showsConnectionStatus({ state: "connecting", initialConnectionPending: false })).toBe(true);
    expect(showsConnectionStatus({ state: "offline", initialConnectionPending: false })).toBe(true);
    expect(showsConnectionStatus({ state: "error", initialConnectionPending: false })).toBe(true);
    expect(showsConnectionStatus({ state: "online", initialConnectionPending: false })).toBe(false);
    expect(showsConnectionStatus(undefined)).toBe(false);
  });
});
