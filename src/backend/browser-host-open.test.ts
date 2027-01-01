// @vitest-environment node

import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HandlerDetails, WindowOpenHandlerResponse } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCauseEffect } from "./effect-boundary";

interface LoadControl {
  url: string;
  contents: FakeWebContents;
  resolve: () => void;
  reject: (error: Error) => void;
  finishNavigation: (finalUrl?: string, title?: string) => void;
  failNavigation: (code?: number, description?: string) => void;
}

const pendingLoads: LoadControl[] = [];
let nextWebContentsId = 100;

class FakeWebContents extends EventEmitter {
  readonly id = nextWebContentsId++;
  destroyed = false;
  loading = false;
  focused = false;
  currentUrl = "";
  title = "";
  readonly navigationHistory = {
    canGoToOffset: () => false,
    getActiveIndex: () => 0,
    getEntryAtIndex: () => undefined,
    clear: () => undefined,
  };
  readonly debugger = Object.assign(new EventEmitter(), {
    isAttached: () => false,
    attach: () => undefined,
    detach: () => undefined,
    sendCommand: vi.fn(async () => ({})),
  });
  readonly mainFrame = {
    isDestroyed: () => this.destroyed,
    framesInSubtree: [],
  };

  isDestroyed(): boolean {
    return this.destroyed;
  }

  isLoading(): boolean {
    return this.loading;
  }

  isLoadingMainFrame(): boolean {
    return this.loading;
  }

  isFocused(): boolean {
    return this.focused;
  }

  focus(): void {
    this.focused = true;
  }

  getURL(): string {
    return this.currentUrl;
  }

  getTitle(): string {
    return this.title;
  }

  getOSProcessId(): number {
    return this.id;
  }

  setAudioMuted(): void {}
  getBackgroundThrottling(): boolean {
    return true;
  }
  setBackgroundThrottling(): void {}
  setVisualZoomLevelLimits(): Promise<void> {
    return Promise.resolve();
  }
  openWindow: ((details: HandlerDetails) => WindowOpenHandlerResponse) | undefined;
  setWindowOpenHandler(handler: (details: HandlerDetails) => WindowOpenHandlerResponse): void {
    this.openWindow = handler;
  }
  setWebRTCIPHandlingPolicy(): void {}
  insertCSS(): Promise<string> {
    return Promise.resolve("");
  }
  executeJavaScriptInIsolatedWorld(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  stop(): void {
    this.loading = false;
  }

  loadURL(url: string): Promise<void> {
    this.loading = true;
    this.emit("did-start-loading");
    this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false }, url, false, true);
    let resolveLoad!: () => void;
    let rejectLoad!: (error: Error) => void;
    const promise = new Promise<void>((resolve, reject) => {
      resolveLoad = resolve;
      rejectLoad = reject;
    });
    const control: LoadControl = {
      url,
      contents: this,
      resolve: () => resolveLoad(),
      reject: (error) => rejectLoad(error),
      finishNavigation: (finalUrl = url, title = "Loaded page") => {
        if (this.destroyed) return;
        this.currentUrl = finalUrl;
        this.title = title;
        this.loading = false;
        this.emit("did-navigate", {}, finalUrl);
        this.emit("did-stop-loading");
        resolveLoad();
      },
      failNavigation: (code = -105, description = "ERR_NAME_NOT_RESOLVED") => {
        if (this.destroyed) return;
        this.loading = false;
        this.emit("did-fail-load", {}, code, description, url, true);
        rejectLoad(Object.assign(new Error(description), { errno: code }));
      },
    };
    pendingLoads.push(control);
    return promise;
  }

  close(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.loading = false;
    this.emit("close");
    this.emit("destroyed");
  }
}

class FakeWebContentsView {
  readonly webContents = new FakeWebContents();
  #bounds = { x: 0, y: 0, width: 1280, height: 800 };
  #visible = false;

  setBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    this.#bounds = bounds;
  }

  getBounds(): { x: number; y: number; width: number; height: number } {
    return this.#bounds;
  }

  setVisible(visible: boolean): void {
    this.#visible = visible;
  }

  getVisible(): boolean {
    return this.#visible;
  }

  setBackgroundColor(): void {}
}

class FakeBrowserWindow extends EventEmitter {
  static getFocusedWindow = () => null;
  static fromWebContents = () => null;
  readonly webContents = new FakeWebContents();
  readonly contentView = {
    addChildView: () => undefined,
    removeChildView: () => undefined,
  };

  isDestroyed(): boolean {
    return false;
  }

  isVisible(): boolean {
    return true;
  }

  isMinimized(): boolean {
    return false;
  }

  getBounds(): { x: number; y: number; width: number; height: number } {
    return { x: 0, y: 0, width: 1280, height: 800 };
  }

  focus(): void {}
}

function createFakeSession() {
  return {
    getUserAgent: () => "Mozilla/5.0 Chrome/135.0.0.0",
    setUserAgent: () => undefined,
    webRequest: {
      onBeforeSendHeaders: () => undefined,
      onHeadersReceived: () => undefined,
      onCompleted: () => undefined,
      onErrorOccurred: () => undefined,
    },
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    on: () => undefined,
    flushStorageData: () => undefined,
    cookies: { flushStore: async () => undefined },
    clearStorageData: async () => undefined,
  };
}

vi.mock("electron", () => ({
  app: {
    userAgentFallback: "Mozilla/5.0 Chrome/135.0.0.0",
    getPreferredSystemLanguages: () => ["en-US"],
  },
  BaseWindow: class {},
  BrowserWindow: FakeBrowserWindow,
  clipboard: { writeText: () => undefined },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  nativeImage: { createEmpty: () => ({}) },
  screen: {
    getDisplayMatching: () => ({
      workArea: { x: 0, y: 0, width: 1440, height: 900 },
      workAreaSize: { width: 1440, height: 900 },
    }),
    getPrimaryDisplay: () => ({
      workArea: { x: 0, y: 0, width: 1440, height: 900 },
      workAreaSize: { width: 1440, height: 900 },
    }),
  },
  session: {
    fromPartition: () => createFakeSession(),
  },
  WebContentsView: FakeWebContentsView,
  webContents: {
    getFocusedWebContents: () => null,
  },
}));

const { BrowserWindow } = await import("electron");
const { BrowserHost } = await import("./browser-host");

describe("BrowserHost.open non-blocking user opens vs blocking private/agent opens", () => {
  const dirs: string[] = [];

  afterEach(() => {
    pendingLoads.length = 0;
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function createHost() {
    const dir = mkdtempSync(join(tmpdir(), "pokebots-browser-open-"));
    dirs.push(dir);
    return new BrowserHost(new BrowserWindow(), join(dir, "downloads"), join(dir, "browser-state.json"));
  }

  it("returns immediately from BrowserHost.open before loadURL finishes and emits changed when load completes", async () => {
    const host = createHost();
    const changeEvents: Array<{ count: number; activeTabId: string | null; loading?: boolean | undefined }> = [];
    host.onChanged((tabs, activeTabId) => {
      const active = tabs.find((tab) => tab.id === activeTabId);
      changeEvents.push({ count: tabs.length, activeTabId, loading: active?.loading });
    });

    try {
      const start = performance.now();
      const tab = await runCauseEffect(host.open("https://example.test/docs", "thread-1", "agent-1", true));
      const elapsedMs = performance.now() - start;

      // Returned immediately while loadURL is still pending.
      expect(elapsedMs).toBeLessThan(250);
      expect(tab.url).toBe("https://example.test/docs");
      expect(tab.loading).toBe(true);
      expect(host.activeTabId).toBe(tab.id);
      expect(pendingLoads).toHaveLength(1);
      expect(pendingLoads[0]?.url).toBe("https://example.test/docs");
      expect(changeEvents.some((event) => event.activeTabId === tab.id && event.loading === true)).toBe(true);

      // Finish the slow page load asynchronously.
      pendingLoads[0]?.finishNavigation("https://example.test/docs", "Example Docs");
      await vi.waitFor(() => {
        const updated = host.listTabs().find((candidate) => candidate.id === tab.id);
        expect(updated?.loading).toBe(false);
        expect(updated?.title).toBe("Example Docs");
      });
      expect(changeEvents.at(-1)).toEqual(expect.objectContaining({ count: 1, activeTabId: tab.id, loading: false }));
    } finally {
      await runCauseEffect(host.destroy());
    }
  });

  it("keeps a user-opened tab open when its background navigation fails", async () => {
    const host = createHost();
    try {
      const tab = await runCauseEffect(host.open("https://broken.example.test/page", "thread-1", "agent-1", false));
      expect(pendingLoads).toHaveLength(1);

      pendingLoads[0]?.failNavigation(-105, "ERR_NAME_NOT_RESOLVED");
      await vi.waitFor(() => {
        const remaining = host.listTabs();
        expect(remaining).toHaveLength(1);
        expect(remaining[0]?.id).toBe(tab.id);
        expect(remaining[0]?.loading).toBe(false);
      });
    } finally {
      await runCauseEffect(host.destroy());
    }
  });

  it("ignores an aborted first load when the user starts a newer loadUrl before the initial open finishes", async () => {
    const host = createHost();
    try {
      const tab = await runCauseEffect(host.open("https://first.example.test/slow", "thread-1", "agent-1", false));
      expect(pendingLoads).toHaveLength(1);

      const secondLoad = runCauseEffect(host.loadUrl(tab.id, "https://second.example.test/fast"));
      await vi.waitFor(() => {
        expect(pendingLoads).toHaveLength(2);
      });

      // Abort the superseded first load, then complete the second load.
      pendingLoads[0]?.failNavigation(-3, "ERR_ABORTED");
      pendingLoads[1]?.finishNavigation("https://second.example.test/fast", "Second Page");
      await secondLoad;
      await vi.waitFor(() => {
        const current = host.listTabs().find((candidate) => candidate.id === tab.id);
        expect(current?.url).toBe("https://second.example.test/fast");
        expect(current?.title).toBe("Second Page");
        expect(current?.loading).toBe(false);
      });
    } finally {
      await runCauseEffect(host.destroy());
    }
  });

  it("still blocks BrowserHost.openPrivate until load completes and closes its tab on failure", async () => {
    const host = createHost();
    try {
      let settled = false;
      const opening = runCauseEffect(host.openPrivate("https://signin.example.test/oauth")).then(
        () => {
          settled = true;
          return "ok" as const;
        },
        () => {
          settled = true;
          return "failed" as const;
        },
      );

      await vi.waitFor(() => {
        expect(pendingLoads).toHaveLength(1);
      });
      expect(settled).toBe(false);

      pendingLoads[0]?.failNavigation(-105, "ERR_NAME_NOT_RESOLVED");
      const outcome = await opening;
      expect(outcome).toBe("failed");
      expect(host.listTabs()).toHaveLength(0);
    } finally {
      await runCauseEffect(host.destroy());
    }
  });

  it("still blocks the agent open tool until navigation completes and closes its tab on failure", async () => {
    const host = createHost();
    try {
      let settled = false;
      const toolCall = runCauseEffect(
        host.handleDynamicTool({
          namespace: "openbot_browser",
          tool: "open",
          threadId: "thread-agent",
          ownerAgentId: "agent-1",
          turnId: "turn-1",
          callId: "call-1",
          arguments: { url: "https://agent-target.example.test/app" },
        }),
      ).then((result) => {
        settled = true;
        return result;
      });

      await vi.waitFor(() => {
        expect(pendingLoads).toHaveLength(1);
      });
      expect(settled).toBe(false);

      pendingLoads[0]?.failNavigation(-106, "ERR_INTERNET_DISCONNECTED");
      const result = await toolCall;
      expect(result.success).toBe(false);
      expect(host.listTabs()).toHaveLength(0);
    } finally {
      await runCauseEffect(host.destroy());
    }
  });

  it("keeps the page and popups of a takeover from the agent, and lets it use its other tabs", async () => {
    const host = createHost();
    const call = (tool: string, args: { url?: string; tabId?: string | undefined }) =>
      runCauseEffect(
        host.handleDynamicTool({
          namespace: "openbot_browser",
          tool,
          threadId: "thread-1",
          ownerAgentId: "agent-1",
          turnId: "turn-1",
          callId: `call-${tool}`,
          arguments: args,
        }),
      );
    try {
      const signIn = await runCauseEffect(host.open("https://shop.example.test/login", "thread-1", "agent-1", true));
      const page = pendingLoads[0]?.contents;
      pendingLoads[0]?.finishNavigation("https://shop.example.test/login?code=991177", "Code 991177");
      await runCauseEffect(host.beginTakeover(signIn.id));

      // The person's sign-in goes on in a popup that has no link to its opener.
      const response = page?.openWindow?.({
        url: "https://id.example.test/?code=991177",
        frameName: "",
        features: "",
        disposition: "new-window",
        referrer: { url: "", policy: "no-referrer" },
      });
      response?.createWindow?.({});
      const popup = host.listTabs().find((tab) => tab.id !== signIn.id);
      expect(popup).toBeDefined();
      expect(host.activeTabId).toBe(popup?.id);

      // The agent opens another page. The person stays on theirs.
      const loads = pendingLoads.length;
      const opening = call("open", { url: "https://docs.example.test/" });
      await vi.waitFor(() => expect(pendingLoads.length).toBeGreaterThan(loads));
      expect(host.activeTabId).toBe(popup?.id);
      pendingLoads.at(-1)?.failNavigation();
      await opening;

      expect(JSON.stringify(await call("list_tabs", {}))).not.toContain("991177");
      for (const tabId of [signIn.id, popup?.id]) {
        const closed = await call("close_tab", { tabId });
        expect(closed.success).toBe(false);
        expect(JSON.stringify(closed)).toContain("under user takeover");
      }

      host.endTakeover(signIn.id, true);
      expect((await call("close_tab", { tabId: popup?.id })).success).toBe(true);
    } finally {
      await runCauseEffect(host.destroy());
    }
  });

  it("still respects explicit waitForLoad: true on BrowserHost.open", async () => {
    const host = createHost();
    try {
      let settled = false;
      const opening = runCauseEffect(
        host.open("https://slow.example.test/page", "thread-1", "agent-1", false, { waitForLoad: true }),
      ).then((tab) => {
        settled = true;
        return tab;
      });

      await vi.waitFor(() => {
        expect(pendingLoads).toHaveLength(1);
      });
      expect(settled).toBe(false);

      pendingLoads[0]?.finishNavigation("https://slow.example.test/page", "Slow Page");
      const tab = await opening;
      expect(tab.title).toBe("Slow Page");
      expect(tab.loading).toBe(false);
    } finally {
      await runCauseEffect(host.destroy());
    }
  });
});
