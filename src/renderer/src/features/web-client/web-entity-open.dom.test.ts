import { createRoot, createSignal, flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { isMobileWebBrowser, takeWebEntityOpenLink, watchWebEntityOpens } from "./web-entity-open";

describe("web-entity-open", () => {
  it("extracts entity link params and cleans them from the URL while preserving other params", () => {
    window.history.replaceState(null, "", "/app?host=srv-1&bot=agent-2&session=task-9&keep=yes");
    const target = takeWebEntityOpenLink();
    expect(target).toEqual({
      serverId: "srv-1",
      agentId: "agent-2",
      sessionId: "task-9",
      channelId: null,
    });
    expect(window.location.pathname).toBe("/app");
    expect(window.location.search).toBe("?keep=yes");
    expect(takeWebEntityOpenLink()).toBeNull();
  });

  it("detects mobile web browsers (iOS Safari, iPadOS, Android) and excludes desktop and standalone PWAs", () => {
    expect(
      isMobileWebBrowser({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      }),
    ).toBe(true);
    expect(
      isMobileWebBrowser({
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      isMobileWebBrowser({
        userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36",
      }),
    ).toBe(true);
    expect(
      isMobileWebBrowser({
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
        standalone: true,
      }),
    ).toBe(false);
    expect(
      isMobileWebBrowser({
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
        platform: "MacIntel",
        maxTouchPoints: 0,
      }),
    ).toBe(false);
  });

  it("waits until the target host is listed before opening the bot and session", () => {
    const openServer = vi.fn();
    const openAgent = vi.fn();
    const openChannel = vi.fn();
    const onConsumed = vi.fn();

    const [hosts, setHosts] = createSignal<string[]>([]);
    const [link, setLink] = createSignal<{
      serverId: string | null;
      agentId: string | null;
      sessionId: string | null;
      channelId: string | null;
    } | null>({
      serverId: "srv-1",
      agentId: "agent-2",
      sessionId: "task-9",
      channelId: null,
    });
    const dispose = createRoot((stop) => {
      watchWebEntityOpens({
        startLink: link,
        onConsumed: () => {
          onConsumed();
          setLink(null);
        },
        hostListed: (hostId) => hosts().includes(hostId),
        hasActiveHost: () => hosts().length > 0,
        openServer,
        openAgent,
        openChannel,
      });
      return stop;
    });

    flush();
    expect(openAgent).not.toHaveBeenCalled();

    setHosts(["srv-1"]);
    flush();
    expect(openAgent).toHaveBeenCalledTimes(1);
    expect(openAgent).toHaveBeenCalledWith("srv-1", "agent-2", "task-9");
    expect(onConsumed).toHaveBeenCalledTimes(1);
    dispose();
  });
});
