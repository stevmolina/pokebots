import type { BrowserPreview, BrowserTab, ServerSummary } from "@pokebots/contracts/ipc";
import type { AgentProfile } from "@pokebots/ui/data";
import BrowserPreviewSidebar from "@pokebots/ui/features/conversation/BrowserPreviewSidebar";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockPokebots } from "../../../../stories/mock-pokebots";
import { createBrowserTabProfiles } from "../../browser/stores/browser-tab-profiles";
import type { ConversationRuntime } from "../conversation-runtime";
import type { RightPanelMode } from "../conversation-types";
import { type BrowserStoreProps, createBrowserStore } from "./browser-store";

function sampleTab(overrides: Partial<BrowserTab> = {}): BrowserTab {
  return {
    id: "tab-1",
    title: "Example Docs",
    url: "https://docs.example.test/guide",
    loading: true,
    ownerThreadId: "thread-1",
    ownerAgentId: "agent-1",
    ...overrides,
  };
}

function remoteServer(overrides: Partial<ServerSummary> = {}): ServerSummary {
  return {
    id: "srv-remote",
    name: "Remote VPS",
    kind: "remote",
    role: "owner",
    state: "online",
    apiUrl: "https://remote.example.test",
    remoteDesktopAvailable: false,
    logoUrl: null,
    active: true,
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    compatibility: {
      localAppVersion: "1.0.0",
      hostAppVersion: "1.0.0",
      localProtocol: { minimum: 1, maximum: 10 },
      hostProtocol: { minimum: 1, maximum: 10 },
      negotiatedProtocol: 10,
      capabilities: ["browser-control", "browser-navigation", "browser-view"],
    },
    ...overrides,
  };
}

function sampleAgent(): AgentProfile {
  return {
    id: "agent-1",
    name: "Builder",
    title: "Engineer",
    description: "",
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: "thread-1",
    avatarSeed: "agent-1",
    avatarHue: null,
    avatarUrl: null,
    notifications: false,
    time: "",
    preview: "",
  };
}

describe("fast built-in browser open UI, optimistic pending cards, and lazy profile gating", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows an optimistic loading preview card in BrowserPreviewSidebar instead of flashing empty state", () => {
    render(() => (
      <BrowserPreviewSidebar
        tabs={[]}
        pendingTabs={[{ id: "pending-1", url: "https://docs.example.test/guide", title: "docs.example.test" }]}
        hidden={false}
        suspended={false}
        contextKey="srv-remote:agent-1"
        readWidth={() => 360}
        saveWidth={() => undefined}
        resetWidth={() => undefined}
        maxWidth={() => 640}
        onWidthChange={() => undefined}
        onOpenTab={() => undefined}
        onNewTab={() => undefined}
      />
    ));

    const label = screen.getByText("docs.example.test");
    expect(label).toBeTruthy();
    expect(label.closest("[aria-busy='true']")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /open page/i })).toBeNull();
  });

  it("starts capturePreview immediately on mount without waiting for IntersectionObserver and retries loading tabs quickly", async () => {
    vi.useFakeTimers();
    const observe = vi.fn();
    const disconnect = vi.fn();
    // IntersectionObserver that never invokes its callback immediately (simulates deferred layout observation).
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = observe;
        disconnect = disconnect;
      },
    );

    const preview: BrowserPreview = {
      dataUrl: "data:image/jpeg;base64,abc",
      width: 960,
      height: 600,
    };
    const capturePreview = vi
      .fn<(tabId: string) => Promise<BrowserPreview>>()
      .mockRejectedValueOnce(new Error("Browser preview is empty."))
      .mockResolvedValueOnce(preview);

    render(() => (
      <BrowserPreviewSidebar
        tabs={[sampleTab({ id: "tab-fast", loading: true })]}
        hidden={false}
        suspended={false}
        contextKey="srv-remote:agent-1"
        readWidth={() => 360}
        saveWidth={() => undefined}
        resetWidth={() => undefined}
        maxWidth={() => 640}
        onWidthChange={() => undefined}
        onOpenTab={() => undefined}
        capturePreview={capturePreview}
      />
    ));

    // First capture fires right away without waiting for IntersectionObserver.
    expect(capturePreview).toHaveBeenCalledTimes(1);
    expect(capturePreview).toHaveBeenCalledWith("tab-fast");

    // Flush rejection -> loading tab without a frame retries at 500ms, not 3000ms.
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(500);

    expect(capturePreview).toHaveBeenCalledTimes(2);
    expect(screen.getByAltText(/Example Docs/i)).toBeTruthy();
  });

  it("tracks pendingBrowserTabs during browser.open, merges the returned tab immediately, and clears cleanly on failure", async () => {
    let resolveOpen!: (tab: BrowserTab) => void;
    let rejectOpen!: (error: Error) => void;
    const openMock = vi
      .fn<() => Promise<BrowserTab>>()
      .mockImplementationOnce(
        () =>
          new Promise<BrowserTab>((resolve) => {
            resolveOpen = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<BrowserTab>((_resolve, reject) => {
            rejectOpen = reject;
          }),
      );

    const composerErrors: Array<string | null> = [];
    const agent = sampleAgent();
    const browserRuntime: ConversationRuntime["browser"] = {
      open: openMock,
      capturePreview: vi.fn(),
      navigate: vi.fn(),
      reload: vi.fn(),
      stop: vi.fn(),
      setColorScheme: vi.fn(),
      takeControl: vi.fn(),
      releaseControl: vi.fn(),
      startTeach: vi.fn(),
      stopTeach: vi.fn(),
      setVisible: vi.fn(),
      openPictureInPicture: vi.fn(),
      closePictureInPicture: vi.fn(),
      onPictureInPictureEvent: () => () => undefined,
    };
    const mockApi = createMockPokebots().api;
    const stubRuntime: ConversationRuntime = {
      agent: mockApi.agent,
      browser: browserRuntime,
      voice: mockApi.voice,
      openUrl: vi.fn(async () => undefined),
    };

    const mounted = createRoot((dispose) => {
      const [tabsSignal, setTabsSignal] = createSignal<BrowserTab[]>([]);
      const [activePanel, setActivePanel] = createSignal<RightPanelMode>("none");
      const [address, setAddress] = createSignal("");

      const props: BrowserStoreProps = {
        server: remoteServer(),
        agent,
        agents: [agent],
        get browserTabs() {
          return tabsSignal();
        },
        activeBrowserTabId: null,
        browserControlState: { sessions: [] },
        browserEnabled: true,
        browserVisibilitySuspended: false,
        browserTakeover: undefined,
        messages: [],
        runtime: stubRuntime,
        onActivateBrowserTab: vi.fn(),
        onCloseBrowserTab: vi.fn(async () => undefined),
        onRespondToBrowserTakeover: vi.fn(async () => false),
        onSelectAgent: vi.fn(),
      };

      const store = createBrowserStore({
        props,
        browserOpenRequests: new Map(),
        browserAddress: address,
        setBrowserAddress: setAddress,
        takeoverPageRequest: () => null,
        setTakeoverPageRequest: () => undefined,
        setComposerError: (error) => composerErrors.push(error),
        panels: {
          activeRightPanel: activePanel,
          setActiveRightPanel: (mode) => setActivePanel(mode),
          closeBrowserPane: () => setActivePanel("none"),
        },
      });
      return { store, setTabsSignal, dispose };
    });

    try {
      flush();

      // 1. Kick off open -> pendingBrowserTabs populates immediately while request is in flight.
      const openPromise = mounted.store.openBrowserAddress("https://docs.example.test/start", true);
      flush();
      expect(mounted.store.pendingBrowserTabs()).toEqual([
        expect.objectContaining({
          url: "https://docs.example.test/start",
          title: "docs.example.test",
        }),
      ]);

      // 2. Host returns the tab before browser-changed arrives -> tab is merged into browserTabs immediately.
      const returnedTab = sampleTab({ id: "tab-new", url: "https://docs.example.test/start" });
      resolveOpen(returnedTab);
      const result = await openPromise;
      flush();
      expect(result?.id).toBe("tab-new");
      expect(mounted.store.pendingBrowserTabs()).toEqual([]);
      expect(mounted.store.browserTabs().map((tab) => tab.id)).toEqual(["tab-new"]);

      // Once host event arrives with the same tab, no duplicate appears.
      mounted.setTabsSignal([returnedTab]);
      flush();
      expect(mounted.store.browserTabs().map((tab) => tab.id)).toEqual(["tab-new"]);

      // 3. Failed open clears pendingBrowserTabs and reports the composer error.
      const failedPromise = mounted.store.openBrowserAddress("https://broken.example.test/fail", true);
      flush();
      expect(mounted.store.pendingBrowserTabs()).toHaveLength(1);
      rejectOpen(new Error("Host unreachable"));
      expect(await failedPromise).toBeUndefined();
      flush();
      expect(mounted.store.pendingBrowserTabs()).toEqual([]);
      expect(composerErrors.at(-1)).toBeTruthy();
    } finally {
      mounted.dispose();
    }
  });

  it("does not load browser tab profiles while expanded view is closed and loads them once expanded", async () => {
    const readProfiles = vi.fn(async () => [{ tabId: "tab-1", name: "Work", hue: 215 as const }]);

    const mounted = createRoot((dispose) => {
      const [expanded, setExpanded] = createSignal(false);
      const tabs = () => [sampleTab({ id: "tab-1" })];
      const profileForTab = createBrowserTabProfiles(() => readProfiles, tabs, expanded);
      return { setExpanded, profileForTab, dispose };
    });

    try {
      flush();

      // Sidebar-only mode must not fire profile/proxy RPCs.
      expect(readProfiles).toHaveBeenCalledTimes(0);
      expect(mounted.profileForTab(sampleTab({ id: "tab-1" }))).toBeUndefined();

      // Expanding triggers the load once.
      mounted.setExpanded(true);
      flush();
      await Promise.resolve();
      await Promise.resolve();
      expect(readProfiles).toHaveBeenCalledTimes(1);
      expect(mounted.profileForTab(sampleTab({ id: "tab-1" }))).toEqual({ tabId: "tab-1", name: "Work", hue: 215 });

      // Collapsing back to sidebar keeps the cached label without re-fetching.
      mounted.setExpanded(false);
      flush();
      expect(readProfiles).toHaveBeenCalledTimes(1);
      expect(mounted.profileForTab(sampleTab({ id: "tab-1" }))).toEqual({ tabId: "tab-1", name: "Work", hue: 215 });
    } finally {
      mounted.dispose();
    }
  });
});
