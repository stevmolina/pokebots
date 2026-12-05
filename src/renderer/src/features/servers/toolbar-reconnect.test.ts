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
});
