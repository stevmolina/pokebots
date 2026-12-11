import type { McpServerConfig, McpSignInRelayPage, McpTestResult } from "@pokebots/contracts/ipc";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { describe, expect, it, vi } from "vitest";
import { createWebMcpChatSignIn } from "./web-mcp-chat-sign-in";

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
const page: McpSignInRelayPage = {
  authorizeHost: "auth.firecrawl.dev",
  url: "https://auth.firecrawl.dev/authorize",
  listening: false,
  pasteable: true,
};

function setup(outcome: McpTestResult | null = { toolCount: 3, error: null }) {
  let onPage: (url: string, view: McpSignInRelayPage | null) => void = () => undefined;
  let finish: (result: McpTestResult | null) => void = () => undefined;
  const relay = {
    signIn: vi.fn(
      () =>
        new Promise<McpTestResult | null>((resolve) => {
          finish = resolve;
          onPage(firecrawl.url, page);
        }),
    ),
    address: vi.fn(() => "https://auth.firecrawl.dev/authorize?state=x"),
    open: vi.fn(),
    paste: vi.fn(async () => finish(outcome)),
    cancel: vi.fn(() => finish({ toolCount: 0, error: "cancelled" })),
  };
  const tab = { goTo: vi.fn(), close: vi.fn() };
  const refresh = vi.fn();
  const fallback = vi.fn();
  const signIn = createWebMcpChatSignIn({
    request: () => unusedRequest,
    listMcpServers: async () => [firecrawl],
    refresh,
    fallback,
    relay: (listener) => {
      onPage = listener;
      return relay;
    },
    openTab: () => tab,
  });
  return { signIn, relay, tab, refresh, fallback };
}

/** The fake relay never calls the host. */
const unusedRequest: TeamApiRequest = () => Promise.reject(new Error("unused"));

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createWebMcpChatSignIn", () => {
  it("sends the click's tab to the provider page and signs in with the pasted address", async () => {
    const { signIn, relay, tab, refresh, fallback } = setup();
    const done = signIn.start("s1", "firecrawl");
    await tick();
    expect(tab.goTo).toHaveBeenCalledWith("https://auth.firecrawl.dev/authorize?state=x");
    expect(signIn.waiting()).toEqual({ url: firecrawl.url, name: "Firecrawl", page });
    await signIn.paste("https://localhost/callback?code=1&state=x");
    expect(relay.paste).toHaveBeenCalledWith(firecrawl.url, "https://localhost/callback?code=1&state=x");
    expect(await done).toBe("signed-in");
    expect(refresh).toHaveBeenCalledWith("s1");
    expect(fallback).not.toHaveBeenCalled();
    expect(tab.close).not.toHaveBeenCalled();
    expect(signIn.waiting()).toBeNull();
  });

  it("opens the Marketplace page when the sign-in fails", async () => {
    const { signIn, fallback } = setup({ toolCount: 0, error: "refused" });
    const done = signIn.start("s1", "firecrawl");
    await tick();
    await signIn.paste("https://localhost/callback?code=1");
    expect(await done).toBe("fallback");
    expect(fallback).toHaveBeenCalledWith("firecrawl");
  });

  it("closes the blank tab and opens the Marketplace for a row it does not know", async () => {
    const { signIn, tab, fallback, relay } = setup();
    expect(await signIn.start("s1", "missing")).toBe("fallback");
    expect(relay.signIn).not.toHaveBeenCalled();
    expect(tab.close).toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledWith("missing");
  });

  it("opens the Marketplace for a page that only the host reaches", async () => {
    const { signIn, fallback, relay, tab } = setup();
    relay.signIn.mockImplementationOnce(async () => null);
    expect(await signIn.start("s1", "firecrawl")).toBe("fallback");
    expect(tab.close).toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledWith("firecrawl");
  });

  it("ends the sign-in on cancel without the Marketplace", async () => {
    const { signIn, relay, fallback } = setup();
    const done = signIn.start("s1", "firecrawl");
    await tick();
    signIn.cancel();
    expect(relay.cancel).toHaveBeenCalledWith(firecrawl.url);
    expect(await done).toBe("fallback");
    expect(fallback).not.toHaveBeenCalled();
  });
});
