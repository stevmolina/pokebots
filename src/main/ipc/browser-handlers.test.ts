// @vitest-environment node

import type { BrowserTab } from "@pokebots/contracts/ipc";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { BROWSER_PAGE_STATE_ROUTES } from "@pokebots/contracts/team-protocol/browser-page-state-v1";
import { BROWSER_PROFILES_ROUTES } from "@pokebots/contracts/team-protocol/browser-profiles-v1";
import { BROWSER_PROXIES_ROUTES } from "@pokebots/contracts/team-protocol/browser-proxies-v1";
import { BROWSER_USER_CONTROL_ROUTES } from "@pokebots/contracts/team-protocol/browser-user-control-v1";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalSignInWindows } from "../local-sign-in-window";
import { remoteReadPriority } from "../remote-read-gate";
import { type BrowserIpcDependencies, browserIpcHandlers } from "./browser-handlers";

const { registrations } = vi.hoisted(() => ({
  registrations: new Map<string, (event: unknown, payload?: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle(channel: string, listener: (event: unknown, payload?: unknown) => unknown) {
      registrations.set(channel, listener);
    },
  },
}));

function sampleTab(id = "tab-1"): BrowserTab {
  return {
    id,
    title: "Docs",
    url: "https://docs.example.test",
    loading: false,
    ownerThreadId: "thread-1",
    ownerAgentId: "agent-1",
  };
}

function unusedBrowserStub(): BrowserIpcDependencies["browser"] {
  const unused = () => Effect.die(new Error("unused"));
  return {
    open: unused,
    activate: unused,
    loadUrl: unused,
    navigate: unused,
    reload: unused,
    stop: unused,
    setColorScheme: unused,
    close: unused,
    takeUserControl: unused,
    releaseUserControl: () => undefined,
    startTeach: unused,
    stopTeach: () => [],
    listTabs: () => [],
    getDisplayState: () => ({ tabs: [], activeTabId: null }),
    getControlState: () => ({ sessions: [] }),
    capturePreview: unused,
    setVisible: unused,
  };
}

describe("browserIpcHandlers remote tab-state parallelization and read-gate classification", () => {
  beforeEach(() => {
    registrations.clear();
  });

  it("fetches user-control and page-state in parallel for remote getDisplayState and skips both when no tabs are open", async () => {
    const active: string[] = [];
    let maxConcurrent = 0;
    const requestedPaths: string[] = [];
    let tabsToReturn: BrowserTab[] = [sampleTab("tab-1")];
    const bothStarted = Promise.withResolvers<void>();

    const request: BrowserIpcDependencies["remoteServers"]["request"] = (_serverId, path, decode) =>
      Effect.promise(async () => {
        requestedPaths.push(path);
        if (path === TEAM_API_ROUTES.browser.display) {
          return decode({ tabs: tabsToReturn, activeTabId: tabsToReturn[0]?.id ?? null });
        }
        active.push(path);
        maxConcurrent = Math.max(maxConcurrent, active.length);
        if (active.length === 2) bothStarted.resolve();
        await bothStarted.promise;
        active.splice(active.indexOf(path), 1);
        if (path === BROWSER_USER_CONTROL_ROUTES.state) return decode({ tabIds: ["tab-1"] });
        if (path === BROWSER_PAGE_STATE_ROUTES.state) {
          return decode({ tabs: [{ tabId: "tab-1", canGoBack: true, canGoForward: false }] });
        }
        throw new Error(`Unexpected path: ${path}`);
      });

    const handlers = browserIpcHandlers({
      browserPictureInPicture: {
        open: vi.fn(),
        close: vi.fn(),
        dock: vi.fn(),
        hide: vi.fn(),
      },
      browser: unusedBrowserStub(),
      remoteServers: {
        supportsCapability: () => true,
        request,
      },
      activeServerFor: () => "srv-remote",
      isAdditionalWindow: () => false,
      browserView: { start: vi.fn(), stop: vi.fn(), sendInput: vi.fn() },
      localSignIn: new LocalSignInWindows(),
    });

    handlers.browser.getDisplayState("browser:get-display-state");
    const listener = registrations.get("browser:get-display-state");
    expect(listener).toBeTypeOf("function");

    const event = {
      sender: { id: 1, once: vi.fn() },
      senderFrame: { url: "openbot-app://app/index.html" },
    };
    const display = await listener?.(event);
    expect(maxConcurrent).toBe(2);
    expect(display).toEqual({
      activeTabId: "tab-1",
      tabs: [
        expect.objectContaining({
          id: "tab-1",
          userControl: true,
          canGoBack: true,
          canGoForward: false,
        }),
      ],
    });

    // When no tabs exist, skip both extra tab-state RPCs.
    requestedPaths.length = 0;
    tabsToReturn = [];
    const emptyDisplay = await listener?.(event);
    expect(emptyDisplay).toEqual({ tabs: [], activeTabId: null });
    expect(requestedPaths).toEqual([TEAM_API_ROUTES.browser.display]);
  });

  it("classifies browser profile/proxy metadata reads as background while keeping interactive browser calls unheld", () => {
    expect(remoteReadPriority(BROWSER_PROFILES_ROUTES.tabs, "POST", {})).toBe("background");
    expect(remoteReadPriority(BROWSER_PROFILES_ROUTES.list, "POST", {})).toBe("background");
    expect(remoteReadPriority(BROWSER_PROFILES_ROUTES.agent, "POST", { agentId: "a1" })).toBe("background");
    expect(remoteReadPriority(BROWSER_PROXIES_ROUTES.list, "POST", {})).toBe("background");

    expect(remoteReadPriority(TEAM_API_ROUTES.browser.open, "POST", { url: "https://example.test" })).toBe("other");
    expect(remoteReadPriority(TEAM_API_ROUTES.browser.preview, "POST", { tabId: "t1" })).toBe("other");
    expect(remoteReadPriority(TEAM_API_ROUTES.browser.display, "GET", undefined)).toBe("other");
    expect(remoteReadPriority(TEAM_API_ROUTES.browser.viewSessions, "POST", { tabId: "t1" })).toBe("other");
  });
});
