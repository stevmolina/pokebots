import { describe, expect, it } from "vitest";
import { canUseChatActions } from "./server-status";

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
