import { describe, expect, it } from "vitest";
import { type SessionStackRoute, sessionSwitchAction } from "./session-switch";

const route = (key: string, name: string): SessionStackRoute => ({ key, name });

describe("sessionSwitchAction", () => {
  it("changes the side session under the list and closes the list", () => {
    const routes = [route("home", "connected"), route("session", "task/[taskId]"), route("list", "agent-sessions")];
    expect(sessionSwitchAction(routes, 2)).toEqual({ kind: "retarget", taskKey: "session", sheetKey: "list" });
  });

  it("changes the session when the agent's own chat is still underneath", () => {
    const routes = [
      route("home", "connected"),
      route("chat", "chat/[agentId]"),
      route("session", "task/[taskId]"),
      route("list", "agent-sessions"),
    ];
    expect(sessionSwitchAction(routes, 3)).toEqual({ kind: "retarget", taskKey: "session", sheetKey: "list" });
  });

  it("replaces the list when it was opened from the agent's own chat", () => {
    const routes = [route("home", "connected"), route("chat", "chat/[agentId]"), route("list", "agent-sessions")];
    expect(sessionSwitchAction(routes, 2)).toEqual({ kind: "replace" });
  });

  it("ignores routes preloaded after the list", () => {
    const routes = [
      route("home", "connected"),
      route("session", "task/[taskId]"),
      route("list", "agent-sessions"),
      route("later", "task/[taskId]"),
    ];
    expect(sessionSwitchAction(routes, 2)).toEqual({ kind: "retarget", taskKey: "session", sheetKey: "list" });
  });
});
