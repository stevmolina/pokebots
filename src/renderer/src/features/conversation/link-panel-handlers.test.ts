import type { TeamMemberSummary } from "@pokebots/contracts/ipc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  invalidateSoleServerOwner,
  openUrlInBrowserPanel,
  prefetchSoleServerOwner,
  SOLE_SERVER_OWNER_CACHE_TTL_MS,
  SOLE_SERVER_OWNER_REVALIDATE_AFTER_MS,
  soleServerOwner,
} from "./link-panel-handlers";

function member(overrides: Partial<TeamMemberSummary> = {}): TeamMemberSummary {
  return {
    id: "owner-1",
    username: "owner",
    email: null,
    name: null,
    role: "owner",
    disabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("soleServerOwner caching, safety, and invalidation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T12:00:00.000Z"));
    invalidateSoleServerOwner();
  });

  afterEach(() => {
    invalidateSoleServerOwner();
    vi.useRealTimers();
  });

  it("caches sole-owner status per server id within TTL so repeat clicks skip listMembers", async () => {
    const listMembers = vi.fn(async () => [member()]);
    const server = { id: "srv-1", role: "owner" as const, state: "online" as const, connectionSequence: 1 };

    expect(await soleServerOwner(server, listMembers)).toBe(true);
    expect(listMembers).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(SOLE_SERVER_OWNER_REVALIDATE_AFTER_MS - 1_000);
    expect(await soleServerOwner(server, listMembers)).toBe(true);
    expect(listMembers).toHaveBeenCalledTimes(1);
  });

  it("returns cached result immediately in the SWR window and flips to false when background refresh finds a second member", async () => {
    const listMembers = vi
      .fn<() => Promise<TeamMemberSummary[]>>()
      .mockResolvedValueOnce([member()])
      .mockResolvedValueOnce([member(), member({ id: "member-2", username: "ada", role: "member" })]);
    const server = { id: "srv-swr", role: "owner" as const, state: "online" as const, connectionSequence: 1 };

    expect(await soleServerOwner(server, listMembers)).toBe(true);
    expect(listMembers).toHaveBeenCalledTimes(1);

    // Inside SWR window: serves cached true immediately while refreshing in background.
    vi.advanceTimersByTime(SOLE_SERVER_OWNER_REVALIDATE_AFTER_MS + 1_000);
    expect(await soleServerOwner(server, listMembers)).toBe(true);
    expect(listMembers).toHaveBeenCalledTimes(2);

    // Flush the background refresh promise -> subsequent click immediately sees false.
    await Promise.resolve();
    await Promise.resolve();
    expect(await soleServerOwner(server, listMembers)).toBe(false);
    expect(listMembers).toHaveBeenCalledTimes(2);
  });

  it("re-fetches blocking after TTL expires or when connectionSequence changes", async () => {
    const listMembers = vi
      .fn<() => Promise<TeamMemberSummary[]>>()
      .mockResolvedValueOnce([member()])
      .mockResolvedValueOnce([member(), member({ id: "member-2", username: "bob", role: "admin" })])
      .mockResolvedValueOnce([member()]);

    expect(
      await soleServerOwner({ id: "srv-ttl", role: "owner", state: "online", connectionSequence: 1 }, listMembers),
    ).toBe(true);

    // Past TTL -> blocking refresh sees second member.
    vi.advanceTimersByTime(SOLE_SERVER_OWNER_CACHE_TTL_MS + 1);
    expect(
      await soleServerOwner({ id: "srv-ttl", role: "owner", state: "online", connectionSequence: 1 }, listMembers),
    ).toBe(false);
    expect(listMembers).toHaveBeenCalledTimes(2);

    // Reconnect (connectionSequence bumps) -> invalidates cache immediately.
    expect(
      await soleServerOwner({ id: "srv-ttl", role: "owner", state: "online", connectionSequence: 2 }, listMembers),
    ).toBe(true);
    expect(listMembers).toHaveBeenCalledTimes(3);
  });

  it("immediately returns false and invalidates cache when server is offline or role is not owner", async () => {
    const listMembers = vi.fn(async () => [member()]);
    expect(
      await soleServerOwner({ id: "srv-safe", role: "owner", state: "online", connectionSequence: 1 }, listMembers),
    ).toBe(true);
    expect(listMembers).toHaveBeenCalledTimes(1);

    // Offline must return false without hitting listMembers and clear cache.
    expect(
      await soleServerOwner({ id: "srv-safe", role: "owner", state: "offline", connectionSequence: 1 }, listMembers),
    ).toBe(false);
    expect(listMembers).toHaveBeenCalledTimes(1);

    // Coming back online must re-fetch rather than trusting the pre-offline entry.
    expect(
      await soleServerOwner({ id: "srv-safe", role: "owner", state: "online", connectionSequence: 1 }, listMembers),
    ).toBe(true);
    expect(listMembers).toHaveBeenCalledTimes(2);

    // Non-owner role returns false immediately without hitting listMembers.
    expect(
      await soleServerOwner({ id: "srv-safe", role: "admin", state: "online", connectionSequence: 1 }, listMembers),
    ).toBe(false);
    expect(listMembers).toHaveBeenCalledTimes(2);
  });

  it("prefetches in the background and deduplicates concurrent in-flight requests with clicks", async () => {
    let resolveMembers!: (members: TeamMemberSummary[]) => void;
    const listMembers = vi.fn(
      () =>
        new Promise<TeamMemberSummary[]>((resolve) => {
          resolveMembers = resolve;
        }),
    );
    const server = { id: "srv-prefetch", role: "owner" as const, state: "online" as const, connectionSequence: 3 };

    prefetchSoleServerOwner(server, listMembers);
    expect(listMembers).toHaveBeenCalledTimes(1);

    const clickPromise = soleServerOwner(server, listMembers);
    expect(listMembers).toHaveBeenCalledTimes(1);

    resolveMembers([member()]);
    expect(await clickPromise).toBe(true);

    // Explicit invalidation clears cache immediately.
    invalidateSoleServerOwner("srv-prefetch");
    const nextList = vi.fn(async () => [member(), member({ id: "m2", username: "guest", role: "member" })]);
    expect(await soleServerOwner(server, nextList)).toBe(false);
    expect(nextList).toHaveBeenCalledTimes(1);
  });

  it("queries listMembers directly without caching when server.id is omitted", async () => {
    const listMembers = vi
      .fn<() => Promise<TeamMemberSummary[]>>()
      .mockResolvedValueOnce([member()])
      .mockResolvedValueOnce([member(), member({ id: "m2", username: "ada", role: "admin" })]);

    expect(await soleServerOwner({ role: "owner", state: "online" }, listMembers)).toBe(true);
    expect(await soleServerOwner({ role: "owner", state: "online" }, listMembers)).toBe(false);
    expect(listMembers).toHaveBeenCalledTimes(2);
  });
});

describe("openUrlInBrowserPanel immediate feedback and error cleanup", () => {
  it("opens the browser panel immediately before openAddress resolves", async () => {
    let panel: "none" | "browser" | "browser-expanded" | "settings" = "none";
    let resolveOpen!: (tab: { id: string } | undefined) => void;
    const transitions: string[] = [];

    const opening = openUrlInBrowserPanel("https://docs.example.test", {
      canOpen: () => true,
      activePanel: () => panel,
      hasBrowserPane: () => false,
      hasBrowserTabs: () => false,
      hasPendingOpens: () => false,
      openAddress: () =>
        new Promise((resolve) => {
          transitions.push(`openAddress(panel=${panel})`);
          resolveOpen = resolve;
        }),
      openBrowserPanel: () => {
        panel = "browser";
        transitions.push("setPanel(browser)");
      },
      restorePanel: (mode) => {
        panel = mode;
        transitions.push(`setPanel(${mode})`);
      },
      removeBrowserPane: () => transitions.push("removeBrowserPane"),
      hideBrowserPanel: () => {
        panel = "none";
        transitions.push("hideBrowserPanel");
      },
    });

    // Panel opened synchronously before the remote tab open finished.
    expect(panel).toBe("browser");
    expect(transitions).toEqual(["setPanel(browser)", "openAddress(panel=browser)"]);

    resolveOpen({ id: "tab-1" });
    expect(await opening).toBe(true);
    expect(panel).toBe("browser");
  });

  it("keeps browser-expanded open when clicking a link from expanded mode", async () => {
    let panel: "none" | "browser" | "browser-expanded" = "browser-expanded";
    const openBrowserPanel = vi.fn(() => {
      panel = "browser";
    });
    const restorePanel = vi.fn((mode: "none" | "browser" | "browser-expanded") => {
      panel = mode;
    });

    const opened = await openUrlInBrowserPanel("https://docs.example.test", {
      canOpen: () => true,
      activePanel: () => panel,
      hasBrowserPane: () => true,
      hasBrowserTabs: () => true,
      hasPendingOpens: () => false,
      openAddress: async () => ({ id: "tab-2" }),
      openBrowserPanel,
      restorePanel,
      removeBrowserPane: vi.fn(),
      hideBrowserPanel: vi.fn(),
    });

    expect(opened).toBe(true);
    expect(panel).toBe("browser-expanded");
    expect(openBrowserPanel).not.toHaveBeenCalled();
    expect(restorePanel).not.toHaveBeenCalled();
  });

  it("reverts cleanly when open fails and the empty browser pane was opened solely for this click", async () => {
    let panel: "none" | "browser" | "settings" = "settings";
    const removeBrowserPane = vi.fn();
    const hideBrowserPanel = vi.fn(() => {
      panel = "none";
    });

    const opened = await openUrlInBrowserPanel("https://broken.example.test", {
      canOpen: () => true,
      activePanel: () => panel,
      hasBrowserPane: () => false,
      hasBrowserTabs: () => false,
      hasPendingOpens: () => false,
      openAddress: async () => undefined,
      openBrowserPanel: () => {
        panel = "browser";
      },
      restorePanel: (mode) => {
        panel = mode;
      },
      removeBrowserPane,
      hideBrowserPanel,
    });

    expect(opened).toBe(false);
    expect(removeBrowserPane).toHaveBeenCalledTimes(1);
    expect(panel).toBe("settings");
    expect(hideBrowserPanel).not.toHaveBeenCalled();

    // From closed ("none") panel, hides cleanly on failure.
    panel = "none";
    const openedFromNone = await openUrlInBrowserPanel("https://broken.example.test", {
      canOpen: () => true,
      activePanel: () => panel,
      hasBrowserPane: () => false,
      hasBrowserTabs: () => false,
      hasPendingOpens: () => false,
      openAddress: async () => undefined,
      openBrowserPanel: () => {
        panel = "browser";
      },
      restorePanel: (mode) => {
        panel = mode;
      },
      removeBrowserPane,
      hideBrowserPanel,
    });

    expect(openedFromNone).toBe(false);
    expect(hideBrowserPanel).toHaveBeenCalledTimes(1);
    expect(panel).toBe("none");
  });

  it("does not revert if tabs already exist or the user switched panes while waiting", async () => {
    let panel: "none" | "browser" | "files" = "none";
    let resolveOpen!: (value: undefined) => void;
    const hideBrowserPanel = vi.fn();

    const opening = openUrlInBrowserPanel("https://slow.example.test", {
      canOpen: () => true,
      activePanel: () => panel,
      hasBrowserPane: () => false,
      hasBrowserTabs: () => false,
      hasPendingOpens: () => false,
      openAddress: () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
      openBrowserPanel: () => {
        panel = "browser";
      },
      restorePanel: (mode) => {
        panel = mode;
      },
      removeBrowserPane: vi.fn(),
      hideBrowserPanel,
    });

    // User switches to files while request is in flight.
    panel = "files";
    resolveOpen(undefined);
    expect(await opening).toBe(false);
    expect(panel).toBe("files");
    expect(hideBrowserPanel).not.toHaveBeenCalled();
  });
});
