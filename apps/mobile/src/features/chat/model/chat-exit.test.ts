import { describe, expect, it } from "vitest";
import { chatExitAction, type StackRouteEntry } from "./chat-exit";

const route = (key: string, name: string): StackRouteEntry => ({ key, name });

describe("chatExitAction", () => {
  it("pops a single bot chat back to connected", () => {
    const routes = [route("r0", "connected"), route("r1", "chat/[agentId]")];
    expect(chatExitAction(routes, 1, "r1")).toEqual({ kind: "pop", count: 1, sourceKey: "r1" });
  });

  it("pops a saved session and the bot chat underneath it back to connected", () => {
    const routes = [route("r0", "connected"), route("r1", "chat/[agentId]"), route("r2", "task/[taskId]")];
    expect(chatExitAction(routes, 2, "r2")).toEqual({ kind: "pop", count: 2, sourceKey: "r2" });
  });

  it("pops multiple stacked chats and channels back to connected", () => {
    const routes = [
      route("r0", "connected"),
      route("r1", "chat/[agentId]"),
      route("r2", "channel/[channelId]"),
      route("r3", "chat/[agentId]"),
    ];
    expect(chatExitAction(routes, 3, "r3")).toEqual({ kind: "pop", count: 3, sourceKey: "r3" });
  });

  it("also pops a sheet still mounted above stacked chats", () => {
    const routes = [
      route("r0", "connected"),
      route("r1", "chat/[agentId]"),
      route("r2", "task/[taskId]"),
      route("r3", "agent-sessions"),
    ];
    expect(chatExitAction(routes, 3, "r2")).toEqual({ kind: "pop", count: 3, sourceKey: "r3" });
  });

  it("stops at a non-chat screen such as hidden-chats", () => {
    const routes = [
      route("r0", "connected"),
      route("r1", "hidden-chats"),
      route("r2", "chat/[agentId]"),
      route("r3", "task/[taskId]"),
    ];
    expect(chatExitAction(routes, 3, "r3")).toEqual({ kind: "pop", count: 2, sourceKey: "r3" });
  });

  it("returns first when only chat routes are in the stack", () => {
    const routes = [route("r0", "chat/[agentId]"), route("r1", "task/[taskId]")];
    expect(chatExitAction(routes, 1, "r1")).toEqual({ kind: "first" });
  });

  it("pops only the side question when skipStackedChats is false", () => {
    const routes = [route("r0", "connected"), route("r1", "chat/[agentId]"), route("r2", "side-question/[agentId]")];
    expect(chatExitAction(routes, 2, "r2", { skipStackedChats: false })).toEqual({
      kind: "pop",
      count: 1,
      sourceKey: "r2",
    });
  });

  it("ignores preloaded routes after activeIndex and no-ops if routeKey is gone", () => {
    const routes = [route("r0", "connected"), route("r1", "chat/[agentId]"), route("r2", "task/[taskId]")];
    expect(chatExitAction(routes, 1, "r1")).toEqual({ kind: "pop", count: 1, sourceKey: "r1" });
    expect(chatExitAction(routes, 1, "r2")).toEqual({ kind: "noop" });
  });
});
