import { describe, expect, it } from "vitest";
import { isToolbarReconnectPhase, type ToolbarReconnectServer, toolbarReconnectServers } from "./toolbar-reconnect";

function server(
  patch: Partial<ToolbarReconnectServer> & Pick<ToolbarReconnectServer, "id" | "name">,
): ToolbarReconnectServer {
  return { state: "online", ...patch };
}

describe("isToolbarReconnectPhase", () => {
  it("is only a wait that retries itself", () => {
    expect(isToolbarReconnectPhase("waiting", null)).toBe(true);
    expect(isToolbarReconnectPhase("waiting", "plan_ended")).toBe(false);
    expect(isToolbarReconnectPhase("updating", null)).toBe(true);
    expect(isToolbarReconnectPhase("updating", "plan_ended")).toBe(false);
    expect(isToolbarReconnectPhase("reconnecting", null)).toBe(false);
    expect(isToolbarReconnectPhase("blocked", null)).toBe(false);
  });
});

describe("toolbarReconnectServers", () => {
  const servers = [
    server({ id: "a", name: "Personal VPS", state: "offline" }),
    server({ id: "b", name: "Resorsi Dev", state: "connecting" }),
    server({ id: "c", name: "Sleeping", state: "connecting", hostedSleep: "sleeping" }),
    server({ id: "d", name: "Blocked", state: "incompatible" }),
  ];

  it("counts the open server only while its banner would show, plus servers that are connecting", () => {
    expect(toolbarReconnectServers(servers, "a", true).map((item) => item.id)).toEqual(["a", "b"]);
    expect(toolbarReconnectServers(servers, "a", false).map((item) => item.id)).toEqual(["b"]);
  });

  it("leaves out a server that needs the user", () => {
    expect(toolbarReconnectServers(servers, "c", true).map((item) => item.id)).toEqual(["b"]);
  });

  it("counts a server that updates while its workspace is on screen", () => {
    const updating = [
      server({ id: "a", name: "Personal VPS", state: "offline", hostRestart: { state: "restarting" } }),
      server({ id: "b", name: "Resorsi Dev", state: "connecting", hostRestart: { state: "restarting" } }),
      server({ id: "c", name: "Idle", state: "offline", hostRestart: { state: "restarting" } }),
    ];
    expect(toolbarReconnectServers(updating, "a", true).map((item) => item.id)).toEqual(["a", "b"]);
    expect(toolbarReconnectServers(updating, "a", false).map((item) => item.id)).toEqual(["b"]);
  });

  it("keeps a restarting server counted during a transient transport issue, but leaves out hosted or blocking issues", () => {
    const updating = [
      server({
        id: "a",
        name: "Personal VPS",
        state: "error",
        hostRestart: { state: "restarting" },
        issue: { code: "network_unavailable" },
      }),
      server({
        id: "b",
        name: "Resorsi Dev",
        state: "connecting",
        hostRestart: { state: "restarting" },
        hostedIssue: "plan_ended",
      }),
      server({
        id: "c",
        name: "Incompatible",
        state: "incompatible",
        hostRestart: { state: "restarting" },
      }),
      server({
        id: "d",
        name: "Offline with issue",
        state: "connecting",
        issue: { code: "network_unavailable" },
      }),
    ];
    expect(toolbarReconnectServers(updating, "a", true).map((item) => item.id)).toEqual(["a"]);
  });
});
