import type { McpServerConfig, McpTestResult } from "@pokebots/contracts/ipc";
import { describe, expect, it, vi } from "vitest";
import { startChatMcpSignIn } from "./mcp-chat-sign-in";

const firecrawl: McpServerConfig = {
  id: "firecrawl",
  name: "Firecrawl",
  transport: "http",
  enabled: true,
  command: "",
  args: [],
  env: [],
  envPassthrough: [],
  workingDirectory: "",
  url: "https://mcp.firecrawl.dev/v2/mcp-oauth",
  headers: [],
};

function setup(result: McpTestResult = { toolCount: 3, error: null }) {
  const calls = {
    listMcpServers: vi.fn(async () => [firecrawl]),
    signInMcpServer: vi.fn(async () => result),
  };
  const refresh = vi.fn();
  const fallback = vi.fn();
  return { calls, refresh, fallback };
}

describe("startChatMcpSignIn", () => {
  it("starts the sign-in of the row directly and reads the states again", async () => {
    const { calls, refresh, fallback } = setup();
    const outcome = await startChatMcpSignIn({ calls, serverId: "s1", mcpServerId: "firecrawl", refresh, fallback });
    expect(outcome).toBe("signed-in");
    expect(calls.signInMcpServer).toHaveBeenCalledWith({ config: firecrawl }, "s1");
    expect(refresh).toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("opens the Marketplace page when the sign-in fails", async () => {
    const { calls, refresh, fallback } = setup({ toolCount: 0, error: "refused" });
    const outcome = await startChatMcpSignIn({ calls, serverId: "s1", mcpServerId: "firecrawl", refresh, fallback });
    expect(outcome).toBe("fallback");
    expect(fallback).toHaveBeenCalledOnce();
  });

  it("opens the Marketplace page when the row is not found or the call throws", async () => {
    const missing = setup();
    expect(await startChatMcpSignIn({ ...missing, serverId: "s1", mcpServerId: "other" })).toBe("fallback");
    expect(missing.calls.signInMcpServer).not.toHaveBeenCalled();
    const thrown = setup();
    thrown.calls.signInMcpServer.mockRejectedValueOnce(new Error("offline"));
    expect(await startChatMcpSignIn({ ...thrown, serverId: "s1", mcpServerId: "firecrawl" })).toBe("fallback");
    expect(thrown.fallback).toHaveBeenCalledOnce();
  });

  it("starts one sign-in at a time for the same row", async () => {
    const { calls, refresh, fallback } = setup();
    const first = startChatMcpSignIn({ calls, serverId: "s1", mcpServerId: "firecrawl", refresh, fallback });
    const second = await startChatMcpSignIn({ calls, serverId: "s1", mcpServerId: "firecrawl", refresh, fallback });
    expect(second).toBe("busy");
    expect(await first).toBe("signed-in");
    expect(calls.signInMcpServer).toHaveBeenCalledOnce();
  });
});
