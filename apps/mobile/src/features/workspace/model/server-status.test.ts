import { describe, expect, it } from "vitest";
import { canUseChatActions, showsConnectionStatus, showsHeaderConnectionStatus, showsOffline } from "./server-status";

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

describe("muted pictures", () => {
  it("stays full color while the server reconnects or quietly resumes", () => {
    expect(showsOffline({ state: "connecting" })).toBe(false);
    expect(showsOffline({ state: "offline" })).toBe(false);
    expect(showsOffline({ state: "connecting", resuming: true })).toBe(false);
    expect(showsOffline({ state: "unknown" })).toBe(false);
    expect(showsOffline(undefined)).toBe(false);
  });

  it("mutes only a truly unreachable server", () => {
    expect(showsOffline({ state: "offline", hostOffline: true })).toBe(true);
    expect(showsOffline({ state: "connecting", hostOffline: true })).toBe(true);
    expect(showsOffline({ state: "error" })).toBe(true);
    expect(showsOffline({ state: "online", hostOffline: true })).toBe(false);
  });
});

describe("connection line in the sidebar header", () => {
  it("stays hidden while a reconnect is in progress, even after the quiet resume", () => {
    expect(showsHeaderConnectionStatus({ state: "connecting", initialConnectionPending: true })).toBe(false);
    expect(showsHeaderConnectionStatus({ state: "connecting", initialConnectionPending: false, resuming: true })).toBe(
      false,
    );
    expect(showsHeaderConnectionStatus({ state: "connecting", initialConnectionPending: false })).toBe(false);
    expect(showsHeaderConnectionStatus({ state: "offline", initialConnectionPending: false })).toBe(false);
    expect(showsHeaderConnectionStatus({ state: "online", initialConnectionPending: false })).toBe(false);
    expect(showsHeaderConnectionStatus(undefined)).toBe(false);
  });

  it("shows only a truly unreachable server", () => {
    expect(showsHeaderConnectionStatus({ state: "offline", initialConnectionPending: false, hostOffline: true })).toBe(
      true,
    );
    expect(showsHeaderConnectionStatus({ state: "error", initialConnectionPending: false })).toBe(true);
  });
});
