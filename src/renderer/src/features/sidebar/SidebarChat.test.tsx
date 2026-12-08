import {
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import type { ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { THREAD_CARD_OPEN_DELAY } from "@pokebots/ui/features/sidebar/sidebar-thread-list";
import type { SidebarAgentThreads, SidebarThreadPreferenceUpdate } from "@pokebots/ui/features/sidebar/sidebar-types";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireFixture, STORY_AGENTS } from "../../../stories/fixtures";
import { storySidebarPages } from "../../../stories/sidebar-pages-story";
import { StaticI18nProvider } from "../../i18n-context";

const sampleAgents = [
  {
    ...requireFixture(STORY_AGENTS[0], "Story agent"),
    id: "builder",
    name: "Builder",
    title: "",
    threadId: "thread-builder",
    avatarSeed: "builder",
    preview: "Building the sidebar update.",
    updatedAt: "2026-11-30T14:58:00.000Z",
  },
  {
    ...requireFixture(STORY_AGENTS[1], "Story agent"),
    id: "writer",
    name: "Writer",
    title: "",
    threadId: "thread-writer",
    avatarSeed: "writer",
    preview: "Release notes are ready.",
    updatedAt: "2026-11-30T14:50:00.000Z",
  },
];

const folderId = "11111111-1111-4111-8111-111111111111";
const sampleLayout: SidebarLayoutSnapshot = {
  revision: 1,
  sections: [{ id: folderId, name: "Projects" }],
  order: [SIDEBAR_PEOPLE_SECTION_ID, folderId, SIDEBAR_UNASSIGNED_SECTION_ID],
  agentAssignments: { builder: folderId },
  agentOrder: [],
};

const builderThreads: ThreadItem[] = [
  {
    id: "t-1",
    kind: "side",
    title: "Sidebar compact toggle",
    updatedAt: "2026-11-30T14:57:00.000Z",
    status: { kind: "working" },
    unread: 1,
  },
  {
    id: "t-2",
    kind: "side",
    title: "Hover card timing",
    updatedAt: "2026-11-30T14:40:00.000Z",
    status: { kind: "idle" },
    unread: 0,
  },
];

/** Five sessions, not in time order. */
const treeThreads: ThreadItem[] = [
  ["old", "Bot list cleanup", "2026-11-27T10:00:00.000Z"],
  ["newest", "Sidebar tree", "2026-11-30T14:57:00.000Z"],
  ["oldest", "Rooms naming pass", "2026-11-25T10:00:00.000Z"],
  ["third", "Thread shelves review", "2026-11-29T10:00:00.000Z"],
  ["second", "Screenshot pass", "2026-11-30T12:00:00.000Z"],
].map(([id = "", title = "", updatedAt = ""]) => ({
  id,
  kind: "side",
  title,
  updatedAt,
  status: { kind: "idle" },
  unread: id === "second" ? 2 : 0,
}));

function renderChatSidebar(
  threads: readonly ThreadItem[] = builderThreads,
  withShelves = false,
  notices?: {
    serverUpdate?: { version: string; running: boolean; onOpen: () => void };
    reconnect?: { count: number; name: string; onRetry: () => void };
  },
) {
  const onSelectAgent = vi.fn();
  const onOpenThread = vi.fn();
  const loadThreads = vi.fn();
  const agentThreads: SidebarAgentThreads = {
    threads: (agentId) => (agentId === "builder" ? threads : []),
    openId: () => undefined,
    load: loadThreads,
    onOpen: onOpenThread,
    onNew: vi.fn(),
  };

  render(() => {
    const [activeId, setActiveId] = createSignal("writer");
    const [collapsed, setCollapsed] = createSignal<string[]>([]);
    const toggleSection = (sectionId: string) =>
      setCollapsed((current) =>
        current.includes(sectionId) ? current.filter((id) => id !== sectionId) : [...current, sectionId],
      );
    return (
      <StaticI18nProvider locale="en">
        <Sidebar
          serverName="Personal"
          serverUpdate={notices?.serverUpdate}
          reconnect={notices?.reconnect}
          onOpenServerSettings={vi.fn()}
          agents={sampleAgents}
          activeAgentId={activeId()}
          people={[]}
          directThreads={[]}
          activeDirectMemberId={null}
          agentStates={{ builder: { kind: "working" } }}
          agentMoods={{ builder: "working" }}
          channels={[]}
          layout={sampleLayout}
          collapsedSectionIds={collapsed()}
          onMutateLayout={vi.fn(async () => undefined)}
          onToggleSection={toggleSection}
          pinnedItems={[]}
          peopleOrder={[]}
          onPin={vi.fn()}
          onUnpin={vi.fn()}
          onReorderPinned={vi.fn()}
          onReorderPeople={vi.fn()}
          onSelectAgent={(id) => {
            setActiveId(id);
            onSelectAgent(id);
          }}
          onSelectPerson={vi.fn()}
          onCreateAgent={vi.fn()}
          onEditAgent={vi.fn()}
          onDeleteAgent={vi.fn(async () => undefined)}
          compact={false}
          onExpand={vi.fn()}
          onOpenSearch={vi.fn()}
          onOpenMarketplace={vi.fn()}
          agentThreads={agentThreads}
          activeThreads={
            withShelves
              ? {
                  main: (agentId: string) =>
                    agentId === "builder"
                      ? {
                          phase: "working" as const,
                          eventAt: Date.now() - 1000,
                          unread: false,
                          startedAt: Date.now() - 1000,
                        }
                      : undefined,
                  preference: () => ({}),
                  update: vi.fn(),
                  reconnecting: () => false,
                }
              : undefined
          }
          pages={storySidebarPages()}
        />
      </StaticI18nProvider>
    );
  });

  return { onSelectAgent, onOpenThread, loadThreads };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SidebarChat compact header toggle and collapsed bot sessions", () => {
  it("renders the compact Active/Folders icon toggle outside the chat nav and switches views", async () => {
    renderChatSidebar();

    const activeTab = screen.getByRole("tab", { name: "Active" });
    const foldersTab = screen.getByRole("tab", { name: "Folders" });
    const chatNav = screen.getByRole("navigation");
    expect(chatNav.contains(activeTab)).toBe(false);
    expect(activeTab.getAttribute("data-sidebar-list-view")).toBe("active");
    expect(foldersTab.getAttribute("data-sidebar-list-view")).toBe("folders");
    expect(activeTab.getAttribute("aria-selected")).toBe("true");

    fireEvent.pointerDown(foldersTab, { button: 0 });
    fireEvent.click(foldersTab);
    await waitFor(() => {
      expect(foldersTab.getAttribute("aria-selected")).toBe("true");
      expect(screen.getByText("Projects")).toBeTruthy();
    });

    fireEvent.pointerDown(activeTab, { button: 0 });
    fireEvent.click(activeTab);
    await waitFor(() => {
      expect(activeTab.getAttribute("aria-selected")).toBe("true");
    });
  });

  it("keeps live bot sessions collapsed by default and toggles them on bot click and indicator click", async () => {
    const { onSelectAgent } = renderChatSidebar();

    const toggle = screen.getByRole("button", { name: /Builder/i, expanded: false });
    expect(toggle.getAttribute("data-thread-count")).toBe("2");
    expect(screen.queryByRole("button", { name: /Sidebar compact toggle/i })).toBeNull();

    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });

    // Clicking the bot selects it and expands its sessions.
    fireEvent.click(builderRow);
    expect(onSelectAgent).toHaveBeenCalledWith("builder");
    await waitFor(() => {
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByRole("button", { name: /Sidebar compact toggle/i })).toBeTruthy();
    });

    // Clicking the bot again collapses its sessions.
    fireEvent.click(builderRow);
    await waitFor(() => {
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByRole("button", { name: /Sidebar compact toggle/i })).toBeNull();
    });

    // Clicking the indicator pill toggles sessions without calling onSelectAgent again.
    const callsBeforePill = onSelectAgent.mock.calls.length;
    fireEvent.click(toggle);
    expect(onSelectAgent).toHaveBeenCalledTimes(callsBeforePill);
    await waitFor(() => {
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByRole("button", { name: /Sidebar compact toggle/i })).toBeTruthy();
    });
  });

  it("opens the hover preview card after THREAD_CARD_OPEN_DELAY (250ms)", async () => {
    vi.useFakeTimers();
    renderChatSidebar();

    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });

    fireEvent.pointerEnter(builderRow);
    await vi.advanceTimersByTimeAsync(THREAD_CARD_OPEN_DELAY - 50);
    expect(screen.queryByRole("dialog", { name: /Builder/i })).toBeNull();

    await vi.advanceTimersByTimeAsync(50);
    expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy();
    expect(screen.getByText("Sidebar compact toggle")).toBeTruthy();
  });

  it("opens the hover preview card while the sessions show under the bot", async () => {
    renderChatSidebar();
    fireEvent.click(screen.getByRole("button", { name: /Builder/i, expanded: false }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Sidebar compact toggle/i })).toBeTruthy());
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    fireEvent.pointerEnter(builderRow);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy());
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Hover card timing");
  });
});

describe("SidebarChat session tree in the bot list", () => {
  async function renderFolders() {
    const calls = renderChatSidebar(treeThreads);
    fireEvent.click(screen.getByRole("tab", { name: "Folders" }));
    // Builder is in a folder, which is closed at first.
    fireEvent.click(await screen.findByRole("button", { name: /Projects/, expanded: false }));
    await screen.findByRole("list", { name: /Builder/i });
    return calls;
  }
  const sessions = () =>
    [...screen.getByRole("list", { name: /Builder/i }).querySelectorAll(".sidebar-tree-title")].map(
      (title) => title.textContent,
    );

  it("shows the three newest sessions under the bot, with no toggle", async () => {
    await renderFolders();

    expect(sessions()).toEqual(["Sidebar tree", "Screenshot pass", "Thread shelves review"]);
    expect(screen.queryByRole("button", { name: /Builder/i, expanded: true })).toBeNull();
    expect(screen.getByRole("button", { name: /Screenshot pass/ }).hasAttribute("data-unread")).toBe(true);
    expect(screen.getByRole("button", { name: /Sidebar tree/ }).hasAttribute("data-unread")).toBe(false);
  });

  it("hides and shows the sessions of a bot with five sessions when its row is clicked", async () => {
    const { onSelectAgent } = await renderFolders();
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    const three = ["Sidebar tree", "Screenshot pass", "Thread shelves review"];

    expect(sessions()).toEqual(three);
    for (const want of [[], three, [], three] as const) {
      fireEvent.click(builderRow);
      await waitFor(() => expect(sessions()).toEqual([...want]));
    }
    expect(onSelectAgent).toHaveBeenCalledWith("builder");
    expect(onSelectAgent.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("hides and shows the sessions of a bot with two sessions when its row is clicked", async () => {
    const calls = renderChatSidebar(builderThreads);
    fireEvent.click(screen.getByRole("tab", { name: "Folders" }));
    fireEvent.click(await screen.findByRole("button", { name: /Projects/, expanded: false }));
    await screen.findByRole("list", { name: /Builder/i });
    const titles = () =>
      [...screen.getByRole("list", { name: /Builder/i }).querySelectorAll(".sidebar-tree-title")].map(
        (title) => title.textContent,
      );
    const two = ["Sidebar compact toggle", "Hover card timing"];
    expect(titles()).toEqual(two);
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    for (const want of [[], two, [], two] as const) {
      fireEvent.click(builderRow);
      await waitFor(() => expect(titles()).toEqual([...want]));
    }
    expect(calls.onSelectAgent).toHaveBeenCalledWith("builder");
  });

  it("shows every session from Show more and goes back with Show less", async () => {
    const { onOpenThread } = await renderFolders();

    fireEvent.click(screen.getByRole("button", { name: /Show 2 more/i }));
    await waitFor(() =>
      expect(sessions()).toEqual([
        "Sidebar tree",
        "Screenshot pass",
        "Thread shelves review",
        "Bot list cleanup",
        "Rooms naming pass",
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: /Show less/i }));
    await waitFor(() => expect(sessions()).toEqual(["Sidebar tree", "Screenshot pass", "Thread shelves review"]));

    // A session click opens the session and does not hide the bot sessions.
    fireEvent.click(screen.getByRole("button", { name: /Screenshot pass/ }));
    expect(onOpenThread).toHaveBeenCalledWith("builder", "second");
    expect(sessions()).toEqual(["Sidebar tree", "Screenshot pass", "Thread shelves review"]);
  });

  it("opens the card on hover while the bot sessions show, and while they are hidden", async () => {
    await renderFolders();
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    expect(sessions()).toEqual(["Sidebar tree", "Screenshot pass", "Thread shelves review"]);
    fireEvent.pointerEnter(builderRow);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy());
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Rooms naming pass");
    fireEvent.pointerLeave(builderRow);
    fireEvent.click(builderRow);
    await waitFor(() => expect(sessions()).toEqual([]));
    fireEvent.pointerEnter(builderRow);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy());
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Sidebar tree");
  });

  it("has no chevron on a bot without sessions, which keeps the same row", async () => {
    await renderFolders();

    expect(screen.queryByRole("button", { name: "Threads of Writer" })).toBeNull();
    expect(screen.queryByRole("list", { name: /Writer/i })).toBeNull();
    const rows = [/Building the sidebar update/i, /Release notes are ready/i].map((name) =>
      screen.getByRole("button", { name }),
    );
    expect(rows.map((row) => row.classList.contains("sidebar-chat-tree"))).toEqual([true, true]);
  });
});

describe("SidebarChat Active shelf headers", () => {
  it("closes and opens a shelf on its header click and keeps the state", async () => {
    renderChatSidebar(builderThreads, true);
    const header = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>(".sidebar-dock-head");
      if (!found?.textContent?.includes("Working")) throw new Error("Working shelf header is missing");
      return found;
    });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header);
    await waitFor(() => expect(header.getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(header);
    await waitFor(() => expect(header.getAttribute("aria-expanded")).toBe("true"));
    fireEvent.click(header);
    await waitFor(() => expect(header.getAttribute("aria-expanded")).toBe("false"));
  });

  it("opens the sessions card on hover of a shelf row", async () => {
    renderChatSidebar(builderThreads, true);
    const shelfRow = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>(".sidebar-shelf-row .sidebar-thread-open");
      if (!found?.textContent?.includes("Builder")) throw new Error("Builder shelf row is missing");
      return found;
    });
    fireEvent.pointerEnter(shelfRow);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy());
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Sidebar compact toggle");
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Hover card timing");
  });

  it("shows Settle all only on Done, settles all Done rows in one batch, and keeps header collapse working", async () => {
    const now = Date.now();
    const update = vi.fn();
    const updateMany = vi.fn<(entries: readonly SidebarThreadPreferenceUpdate[]) => void>();
    const doneAgents = sampleAgents.map((agent, index) => ({
      ...agent,
      updatedAt: new Date(now - (index + 1) * 60_000).toISOString(),
    }));
    const prefs = new Map<string, SidebarThreadPreferenceUpdate["patch"]>();
    const [revision, setRevision] = createSignal(0);

    const applyMany = (entries: readonly SidebarThreadPreferenceUpdate[]) => {
      updateMany(entries);
      for (const entry of entries) {
        const key = `${entry.agentId}:${entry.threadId}`;
        prefs.set(key, { ...prefs.get(key), ...entry.patch });
      }
      setRevision((count) => count + 1);
    };

    render(() => {
      const [collapsed, setCollapsed] = createSignal<string[]>([]);
      const toggleSection = (sectionId: string) =>
        setCollapsed((current) =>
          current.includes(sectionId) ? current.filter((id) => id !== sectionId) : [...current, sectionId],
        );
      return (
        <StaticI18nProvider locale="en">
          <Sidebar
            serverName="Personal"
            onOpenServerSettings={vi.fn()}
            agents={doneAgents}
            activeAgentId="writer"
            people={[]}
            directThreads={[]}
            activeDirectMemberId={null}
            agentStates={{}}
            agentMoods={{}}
            channels={[]}
            layout={sampleLayout}
            collapsedSectionIds={collapsed()}
            onMutateLayout={vi.fn(async () => undefined)}
            onToggleSection={toggleSection}
            pinnedItems={[]}
            peopleOrder={[]}
            onPin={vi.fn()}
            onUnpin={vi.fn()}
            onReorderPinned={vi.fn()}
            onReorderPeople={vi.fn()}
            onSelectAgent={vi.fn()}
            onSelectPerson={vi.fn()}
            onCreateAgent={vi.fn()}
            onEditAgent={vi.fn()}
            onDeleteAgent={vi.fn(async () => undefined)}
            compact={false}
            onExpand={vi.fn()}
            onOpenSearch={vi.fn()}
            onOpenMarketplace={vi.fn()}
            activeThreads={{
              main: (agentId) => ({
                phase: agentId === "builder" ? "working" : "done",
                eventAt: now - 5_000,
                startedAt: agentId === "builder" ? now - 5_000 : undefined,
                unread: false,
              }),
              preference: (_serverId, agentId, threadId) => {
                revision();
                return prefs.get(`${agentId}:${threadId}`) ?? {};
              },
              update,
              updateMany: applyMany,
              reconnecting: () => false,
            }}
            agentThreads={{
              threads: () => [],
              openId: () => undefined,
              load: vi.fn(),
              onOpen: vi.fn(),
              activity: (agentId) =>
                agentId === "writer"
                  ? [
                      {
                        id: "side-done-1",
                        title: "Release notes draft",
                        activity: { phase: "done", eventAt: now - 10_000, unread: true },
                      },
                    ]
                  : [],
            }}
            pages={storySidebarPages()}
          />
        </StaticI18nProvider>
      );
    });

    const settleAllButton = await screen.findByRole("button", { name: "Settle all" });
    expect(screen.getAllByRole("button", { name: "Settle all" })).toHaveLength(1);

    const doneSection = document.querySelector<HTMLElement>('[data-dock-group="thread-shelf:done"]');
    const doneToggle = doneSection?.querySelector<HTMLButtonElement>(".sidebar-dock-head");
    expect(doneToggle?.getAttribute("aria-expanded")).toBe("true");

    // Clicking the Done header toggles collapse without triggering Settle all.
    if (!doneToggle) throw new Error("Done shelf toggle missing");
    fireEvent.click(doneToggle);
    await waitFor(() => expect(doneToggle.getAttribute("aria-expanded")).toBe("false"));
    expect(updateMany).not.toHaveBeenCalled();

    // Clicking Settle all settles every Done thread in one batch (main + side thread), leaving Working untouched.
    fireEvent.click(settleAllButton);
    await waitFor(() => expect(updateMany).toHaveBeenCalledTimes(1));
    expect(update).not.toHaveBeenCalled();
    const batch = updateMany.mock.calls[0]?.[0] ?? [];
    expect(batch.map((entry) => `${entry.agentId}:${entry.threadId}`).sort()).toEqual([
      "writer:main",
      "writer:side-done-1",
    ]);
    expect(batch.every((entry) => typeof entry.patch.settledAt === "number")).toBe(true);

    // Done shelf disappears once all its rows are settled, while Working stays.
    await waitFor(() => {
      expect(document.querySelector('[data-dock-group="thread-shelf:done"]')).toBeNull();
      expect(document.querySelector('[data-dock-group="thread-shelf:working"]')).toBeTruthy();
    });
  });

  it("groups multiple sessions of the same bot under one branch tree in Active shelves", async () => {
    const now = Date.now();
    const onOpen = vi.fn();
    const [firstAgent, secondAgent] = sampleAgents;
    if (!firstAgent || !secondAgent) throw new Error("Expected at least two test agents");
    const groupedAgents = [
      { ...firstAgent, id: "builder", name: "Builder", preview: "Latest build summary" },
      { ...secondAgent, id: "writer", name: "Writer", preview: "Drafting release notes" },
    ];

    render(() => (
      <StaticI18nProvider locale="en">
        <Sidebar
          serverName="Personal"
          onOpenServerSettings={vi.fn()}
          agents={groupedAgents}
          activeAgentId="writer"
          people={[]}
          directThreads={[]}
          activeDirectMemberId={null}
          agentStates={{}}
          agentMoods={{}}
          channels={[]}
          layout={sampleLayout}
          collapsedSectionIds={[]}
          onMutateLayout={vi.fn(async () => undefined)}
          onToggleSection={vi.fn()}
          pinnedItems={[]}
          peopleOrder={[]}
          onPin={vi.fn()}
          onUnpin={vi.fn()}
          onReorderPinned={vi.fn()}
          onReorderPeople={vi.fn()}
          onSelectAgent={vi.fn()}
          onSelectPerson={vi.fn()}
          onCreateAgent={vi.fn()}
          onEditAgent={vi.fn()}
          onDeleteAgent={vi.fn(async () => undefined)}
          compact={false}
          onExpand={vi.fn()}
          onOpenSearch={vi.fn()}
          onOpenMarketplace={vi.fn()}
          activeThreads={{
            main: () => ({ phase: "done", eventAt: now - 5_000, unread: false }),
            preference: () => ({}),
            update: vi.fn(),
            reconnecting: () => false,
          }}
          agentThreads={{
            threads: () => [],
            openId: (agentId) => (agentId === "writer" ? "side-1" : undefined),
            load: vi.fn(),
            onOpen,
            activity: (agentId) =>
              agentId === "writer"
                ? [
                    {
                      id: "side-1",
                      title: "Release notes draft",
                      activity: { phase: "done", eventAt: now - 2_000, unread: true },
                    },
                    {
                      id: "side-2",
                      title: "Changelog polish",
                      activity: { phase: "done", eventAt: now - 8_000, unread: false },
                    },
                  ]
                : [],
          }}
          pages={storySidebarPages()}
        />
      </StaticI18nProvider>
    ));

    const doneSection = document.querySelector<HTMLElement>('[data-dock-group="thread-shelf:done"]');
    expect(doneSection).toBeTruthy();

    // Writer has 3 Done sessions (main + 2 side threads), so it renders as one grouped bot with a branch tree.
    const groupedBots = doneSection?.querySelectorAll(".sidebar-shelf-bot-group") ?? [];
    expect(groupedBots).toHaveLength(1);
    const botHeader = groupedBots[0]?.querySelector<HTMLButtonElement>(".sidebar-shelf-bot-head");
    expect(botHeader?.getAttribute("aria-expanded")).toBe("true");
    const treeSessions = groupedBots[0]?.querySelectorAll(".sidebar-tree-session") ?? [];
    expect(treeSessions).toHaveLength(3);

    // Builder has only 1 Done session, so it stays a single flat shelf row.
    expect(doneSection?.querySelectorAll(".sidebar-shelf-row")).toHaveLength(1);

    // Clicking a grouped session opens that session.
    const releaseButton = await screen.findByRole("button", { name: /^Release notes draft/i });
    fireEvent.click(releaseButton);
    expect(onOpen).toHaveBeenCalledWith("writer", "side-1");

    // Clicking the bot header collapses and re-expands its sessions.
    if (!botHeader) throw new Error("Bot header missing");
    fireEvent.click(botHeader);
    await waitFor(() => expect(botHeader.getAttribute("aria-expanded")).toBe("false"));
    expect(groupedBots[0]?.querySelector(".sidebar-tree-list")).toBeNull();

    fireEvent.click(botHeader);
    await waitFor(() => expect(botHeader.getAttribute("aria-expanded")).toBe("true"));
    expect(groupedBots[0]?.querySelectorAll(".sidebar-tree-session")).toHaveLength(3);
  });
});

describe("SidebarChat desktop topbar notices", () => {
  it("renders a direct retry button without a combined notice menu when only one notice is active", () => {
    const onRetry = vi.fn();
    renderChatSidebar(builderThreads, false, {
      reconnect: { count: 1, name: "Studio", onRetry },
    });

    const retryButton = screen.getByRole("button", { name: "Reconnecting to Studio. Retry" });
    expect(screen.queryByRole("button", { name: /Update Personal/i })).toBeNull();

    fireEvent.click(retryButton);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("wires both split buttons and a combined narrow-width notice menu when update and reconnect are both active", async () => {
    const onOpen = vi.fn();
    const onRetry = vi.fn();
    renderChatSidebar(builderThreads, false, {
      serverUpdate: { version: "0.74.0", running: false, onOpen },
      reconnect: { count: 1, name: "Studio", onRetry },
    });

    fireEvent.click(screen.getByRole("button", { name: "Reconnecting to Studio. Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Update Personal to Pokebots 0.74.0" }));
    expect(onOpen).toHaveBeenCalledTimes(1);

    const mergedTrigger = screen.getByRole("button", {
      name: "Reconnecting to Studio. Retry. Update Personal to Pokebots 0.74.0",
    });
    expect(mergedTrigger.textContent).toBe("2");
    fireEvent.pointerDown(mergedTrigger, { pointerType: "mouse", button: 0 });

    expect(await screen.findByRole("menuitem", { name: "Reconnecting to Studio. Retry" })).toBeTruthy();
    expect(await screen.findByRole("menuitem", { name: "Update Personal to Pokebots 0.74.0" })).toBeTruthy();
  });
});
