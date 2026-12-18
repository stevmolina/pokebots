import {
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import type { ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { THREAD_CARD_OPEN_DELAY } from "@pokebots/ui/features/sidebar/sidebar-thread-list";
import type {
  SidebarAgentState,
  SidebarAgentThreads,
  SidebarChatOrder,
  SidebarThreadPreferenceUpdate,
} from "@pokebots/ui/features/sidebar/sidebar-types";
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
    selectedSession?: string;
    serverUpdate?: { version: string; running: boolean; onOpen: () => void };
    reconnect?: { count: number; name: string; onRetry: () => void };
  },
) {
  const onSelectAgent = vi.fn();
  const onOpenThread = vi.fn();
  const loadThreads = vi.fn();
  const onNewThread = vi.fn();
  const preview = vi.fn(async () => [{ mine: false, text: "Ready for review" }]);
  const agentThreads: SidebarAgentThreads = {
    preview,
    threads: (agentId) => (agentId === "builder" ? threads : []),
    openId: () => notices?.selectedSession,
    load: loadThreads,
    onOpen: onOpenThread,
    onNew: onNewThread,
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

  return { onSelectAgent, onOpenThread, loadThreads, onNewThread, preview };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SidebarChat bot session preview card", () => {
  it("previews only after a sustained hover and opens only on request", async () => {
    vi.useFakeTimers();
    const { preview, onOpenThread } = renderChatSidebar();
    fireEvent.pointerEnter(screen.getByRole("button", { name: /Building the sidebar update/i }));
    await vi.advanceTimersByTimeAsync(THREAD_CARD_OPEN_DELAY);
    const row = screen.getByRole("button", { name: /Sidebar compact toggle/i }).closest("li");
    if (!row) throw new Error("Missing session");
    fireEvent.pointerEnter(row);
    await vi.advanceTimersByTimeAsync(179);
    expect(preview).not.toHaveBeenCalled();
    fireEvent.pointerLeave(row);
    await vi.advanceTimersByTimeAsync(30);
    expect(preview).not.toHaveBeenCalled();
    fireEvent.pointerEnter(row);
    await vi.advanceTimersByTimeAsync(180);
    expect(preview).toHaveBeenCalledWith("builder", "t-1");
    expect(screen.getByText("Ready for review")).toBeTruthy();
    expect(onOpenThread).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Open thread/i }));
    expect(onOpenThread).toHaveBeenCalledWith("builder", "t-1");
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
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Sidebar compact toggle");
  });

  it("opens the hover preview card while the sessions show under the bot", async () => {
    renderChatSidebar();
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    fireEvent.click(builderRow);
    await waitFor(() => expect(screen.getByRole("button", { name: /Sidebar compact toggle/i })).toBeTruthy());
    fireEvent.pointerEnter(builderRow);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy());
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Hover card timing");
  });
});

describe("SidebarChat session tree in the bot list", () => {
  async function renderFolders(threads: readonly ThreadItem[] = treeThreads) {
    const calls = renderChatSidebar(threads);
    // Builder is in a folder, which is open at first, while its conversation tree starts collapsed.
    await screen.findByRole("button", { name: /Building the sidebar update/i });
    return calls;
  }
  const sessions = () =>
    [...(screen.queryByRole("list", { name: /Builder/i })?.querySelectorAll(".sidebar-tree-title") ?? [])].map(
      (title) => title.textContent,
    );

  it("keeps a working child beside its idle parent and only shows the selected step", async () => {
    const session = (title: string, minutes: number): ThreadItem => ({
      id: title,
      kind: "side",
      title,
      updatedAt: new Date(minutes * 60000).toISOString(),
      status: { kind: "idle" },
    });
    const { onOpenThread } = renderChatSidebar(
      [
        { ...session("Approval", 6), status: { kind: "waiting", reason: "approval" } },
        { ...session("Layout", 5), status: { kind: "working" }, progress: "Comparing designs" },
        { ...session("Sync", 4), status: { kind: "working" }, progress: "Hidden step" },
        session("Extra", 3),
        session("Verify", 2),
        { ...session("Build", 1), parentId: "Verify", status: { kind: "working" } },
      ],
      false,
      { selectedSession: "Layout" },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Building the sidebar update/i }));
    await waitFor(() => expect(sessions()).toContain("Build"));
    const child = screen.getByRole("button", { name: /^Build.*Working/ });
    expect(child.closest("li")?.hasAttribute("data-child")).toBe(true);
    expect(sessions()).toEqual(["Approval", "Layout", "Sync", "Verify", "Build"]);
    expect(screen.getByRole("button", { name: /Verify.*Idle/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Approval.*Needs you/ })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Layout.*Comparing designs.*Working/ }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.queryByText("Hidden step")).toBeNull();
    expect(screen.getByRole("button", { name: /All threads/ })).toBeTruthy();
    fireEvent.click(child);
    expect(onOpenThread).toHaveBeenCalledWith("builder", "Build");
  });

  it("starts collapsed by default with unread state preserved, and expands the three newest sessions on click", async () => {
    await renderFolders();

    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    expect(builderRow.getAttribute("aria-expanded")).toBe("false");
    expect(builderRow.hasAttribute("data-unread")).toBe(true);
    expect(sessions()).toEqual([]);
    expect(screen.queryByRole("list", { name: /Builder/i })).toBeNull();

    fireEvent.click(builderRow);
    await waitFor(() => expect(sessions()).toEqual(["Sidebar tree", "Screenshot pass", "Thread shelves review"]));
    expect(builderRow.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: /Screenshot pass/ }).hasAttribute("data-unread")).toBe(true);
    expect(screen.getByRole("button", { name: /Sidebar tree/ }).hasAttribute("data-unread")).toBe(false);
  });

  it("expands and collapses the sessions of a bot with five sessions when its row is clicked", async () => {
    const { onSelectAgent } = await renderFolders();
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    const three = ["Sidebar tree", "Screenshot pass", "Thread shelves review"];

    expect(sessions()).toEqual([]);
    for (const want of [three, [], three, []] as const) {
      fireEvent.click(builderRow);
      await waitFor(() => expect(sessions()).toEqual([...want]));
    }
    expect(onSelectAgent).toHaveBeenCalledWith("builder");
    expect(onSelectAgent.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("expands and collapses the sessions of a bot with two sessions when its row is clicked", async () => {
    const calls = await renderFolders(builderThreads);
    const two = ["Sidebar compact toggle", "Hover card timing"];
    expect(sessions()).toEqual([]);
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    for (const want of [two, [], two, []] as const) {
      fireEvent.click(builderRow);
      await waitFor(() => expect(sessions()).toEqual([...want]));
    }
    expect(calls.onSelectAgent).toHaveBeenCalledWith("builder");
  });

  it("shows every session from Show more and goes back with Show less", async () => {
    const { onOpenThread } = await renderFolders();
    fireEvent.click(screen.getByRole("button", { name: /Building the sidebar update/i }));
    await waitFor(() => expect(sessions()).toEqual(["Sidebar tree", "Screenshot pass", "Thread shelves review"]));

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

  it("opens the card on hover while the bot sessions are hidden, and while they show", async () => {
    await renderFolders();
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    expect(sessions()).toEqual([]);
    fireEvent.pointerEnter(builderRow);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy());
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Sidebar tree");
    fireEvent.pointerLeave(builderRow);
    fireEvent.click(builderRow);
    await waitFor(() => expect(sessions()).toEqual(["Sidebar tree", "Screenshot pass", "Thread shelves review"]));
    fireEvent.pointerEnter(builderRow);
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Builder/i })).toBeTruthy());
    expect(screen.getByRole("dialog", { name: /Builder/i }).textContent).toContain("Rooms naming pass");
  });

  it("starts a new thread from the plus on a bot row, with or without sessions, without opening the tree", async () => {
    const { onNewThread, onSelectAgent } = await renderFolders();
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });

    fireEvent.click(screen.getByRole("button", { name: "New thread, Writer" }));
    expect(onNewThread).toHaveBeenCalledWith("writer");

    fireEvent.click(screen.getByRole("button", { name: "New thread, Builder" }));
    expect(onNewThread).toHaveBeenLastCalledWith("builder");
    expect(onSelectAgent).not.toHaveBeenCalled();
    expect(builderRow.getAttribute("aria-expanded")).toBe("false");
  });

  it("has no chevron or aria-expanded on a bot without sessions, which keeps the same row", async () => {
    await renderFolders();

    expect(screen.queryByRole("button", { name: "Threads of Writer" })).toBeNull();
    expect(screen.queryByRole("list", { name: /Writer/i })).toBeNull();
    const builderRow = screen.getByRole("button", { name: /Building the sidebar update/i });
    const writerRow = screen.getByRole("button", { name: /Release notes are ready/i });
    expect([builderRow, writerRow].map((row) => row.classList.contains("sidebar-chat-tree"))).toEqual([true, true]);
    expect(builderRow.getAttribute("aria-expanded")).toBe("false");
    expect(writerRow.hasAttribute("aria-expanded")).toBe(false);
  });
});

describe("SidebarChat session shelf headers", () => {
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

  it("starts a new thread from the plus on a bot's own chat row in a shelf and keeps hover actions short", async () => {
    const now = Date.now();
    const onNewAgentThread = vi.fn();
    const onSelectAgent = vi.fn();
    render(() => (
      <StaticI18nProvider locale="en">
        <Sidebar
          serverName="Personal"
          onOpenServerSettings={vi.fn()}
          agents={sampleAgents.map((agent) => ({ ...agent, updatedAt: new Date(now - 60_000).toISOString() }))}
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
          onSelectAgent={onSelectAgent}
          onSelectPerson={vi.fn()}
          onCreateAgent={vi.fn()}
          onEditAgent={vi.fn()}
          onDeleteAgent={vi.fn(async () => undefined)}
          onNewAgentThread={onNewAgentThread}
          compact={false}
          onExpand={vi.fn()}
          onOpenSearch={vi.fn()}
          onOpenMarketplace={vi.fn()}
          activeThreads={{
            main: (agentId) =>
              agentId === "builder"
                ? { phase: "working", eventAt: now - 5_000, startedAt: now - 5_000, unread: false }
                : { phase: "done", eventAt: now - 5_000, unread: false },
            preference: () => ({}),
            update: vi.fn(),
            updateMany: vi.fn(),
            reconnecting: () => false,
          }}
          agentThreads={{ threads: () => [], openId: () => undefined, load: vi.fn(), onOpen: vi.fn() }}
          pages={storySidebarPages()}
        />
      </StaticI18nProvider>
    ));

    const builderPlus = await screen.findByRole("button", { name: "New thread, Builder" });
    fireEvent.click(builderPlus);
    expect(onNewAgentThread).toHaveBeenCalledWith("builder");
    expect(onSelectAgent).not.toHaveBeenCalled();

    // Hover stays short: snooze lives in the more menu, and only a Done row keeps its check.
    expect(screen.queryAllByRole("button", { name: "Snooze" })).toHaveLength(0);
    const builderActions = builderPlus.closest(".sidebar-thread-actions");
    expect(builderActions?.querySelectorAll("button")).toHaveLength(2);
    const writerActions = screen.getByRole("button", { name: "New thread, Writer" }).closest(".sidebar-thread-actions");
    expect(writerActions?.querySelector('[aria-label="Settle"]')).toBeTruthy();
    expect(writerActions?.querySelectorAll("button")).toHaveLength(3);
  });

  it("groups multiple sessions of the same bot under one branch tree in a shelf, collapsed by default", async () => {
    const now = Date.now();
    const onOpen = vi.fn();
    const [firstAgent, secondAgent] = sampleAgents;
    if (!firstAgent || !secondAgent) throw new Error("Expected at least two test agents");
    const groupedAgents = [
      { ...firstAgent, id: "builder", name: "Builder", preview: "Latest build summary" },
      { ...secondAgent, id: "writer", name: "Writer", preview: "Drafting release notes" },
    ];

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
            agents={groupedAgents}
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
      );
    });

    const doneSection = document.querySelector<HTMLElement>('[data-dock-group="thread-shelf:done"]');
    expect(doneSection).toBeTruthy();

    // Writer is the selected bot with 3 Done sessions and still starts collapsed until clicked.
    const groupedBots = doneSection?.querySelectorAll(".sidebar-shelf-bot-group") ?? [];
    expect(groupedBots).toHaveLength(1);
    const botHeader = groupedBots[0]?.querySelector<HTMLButtonElement>(".sidebar-shelf-bot-head");
    expect(botHeader?.getAttribute("aria-expanded")).toBe("false");
    expect(groupedBots[0]?.querySelector(".sidebar-tree-list")).toBeNull();

    // Builder has only 1 Done session, so it stays a single flat shelf row.
    expect(doneSection?.querySelectorAll(".sidebar-shelf-row")).toHaveLength(1);

    // Clicking the bot header expands its sessions.
    if (!botHeader) throw new Error("Bot header missing");
    fireEvent.click(botHeader);
    await waitFor(() => expect(botHeader.getAttribute("aria-expanded")).toBe("true"));
    expect(groupedBots[0]?.querySelectorAll(".sidebar-tree-session")).toHaveLength(3);

    // Clicking a grouped session opens that session.
    const releaseButton = await screen.findByRole("button", { name: /^Release notes draft/i });
    fireEvent.click(releaseButton);
    expect(onOpen).toHaveBeenCalledWith("writer", "side-1");

    // Clicking the bot header again collapses its sessions.
    fireEvent.click(botHeader);
    await waitFor(() => expect(botHeader.getAttribute("aria-expanded")).toBe("false"));
    expect(groupedBots[0]?.querySelector(".sidebar-tree-list")).toBeNull();
  });

  it("keeps bot trees collapsed across hide/reopen, regrouping, refresh, and new unread activity", async () => {
    const now = Date.now();
    const [firstAgent, secondAgent] = sampleAgents;
    if (!firstAgent || !secondAgent) throw new Error("Expected at least two test agents");
    const bots = [
      { ...firstAgent, id: "builder", name: "Builder", preview: "Latest build summary" },
      { ...secondAgent, id: "writer", name: "Writer", preview: "Drafting release notes" },
    ];
    const [compact, setCompact] = createSignal(false);
    const [chatOrder, setChatOrder] = createSignal<SidebarChatOrder>("manual");
    const [agentStates, setAgentStates] = createSignal<Record<string, SidebarAgentState>>({});
    const [builderSideCount, setBuilderSideCount] = createSignal(2);
    const [writerUnread, setWriterUnread] = createSignal(false);
    const [collapsed, setCollapsed] = createSignal<string[]>([]);
    const toggleSection = (sectionId: string) =>
      setCollapsed((current) =>
        current.includes(sectionId) ? current.filter((id) => id !== sectionId) : [...current, sectionId],
      );

    const buildThreads = (): SidebarAgentThreads => ({
      threads: (agentId) => {
        if (agentId === "builder") {
          const all: ThreadItem[] = [
            {
              id: "b-1",
              kind: "side",
              title: "Build pipeline",
              updatedAt: new Date(now - 2_000).toISOString(),
              status: { kind: "idle" },
              unread: 0,
            },
            {
              id: "b-2",
              kind: "side",
              title: "Cache check",
              updatedAt: new Date(now - 4_000).toISOString(),
              status: { kind: "idle" },
              unread: 0,
            },
          ];
          return all.slice(0, builderSideCount());
        }
        return [
          {
            id: "w-1",
            kind: "side",
            title: "Release notes draft",
            updatedAt: new Date(now - 3_000).toISOString(),
            status: { kind: writerUnread() ? "working" : "idle" },
            unread: writerUnread() ? 2 : 0,
          },
          {
            id: "w-2",
            kind: "side",
            title: "Changelog polish",
            updatedAt: new Date(now - 6_000).toISOString(),
            status: { kind: "idle" },
            unread: 0,
          },
        ];
      },
      openId: () => undefined,
      load: vi.fn(),
      onOpen: vi.fn(),
      activity: (agentId) => {
        if (agentId === "builder") {
          return [
            {
              id: "b-1",
              title: "Build pipeline",
              activity: { phase: "done" as const, eventAt: now - 2_000, unread: false },
            },
            {
              id: "b-2",
              title: "Cache check",
              activity: { phase: "done" as const, eventAt: now - 4_000, unread: false },
            },
          ].slice(0, builderSideCount());
        }
        return [
          {
            id: "w-1",
            title: "Release notes draft",
            activity: { phase: "done" as const, eventAt: now - 3_000, unread: writerUnread() },
          },
          {
            id: "w-2",
            title: "Changelog polish",
            activity: { phase: "done" as const, eventAt: now - 6_000, unread: false },
          },
        ];
      },
    });

    const renderView = () =>
      render(() => (
        <StaticI18nProvider locale="en">
          <Sidebar
            serverName="Personal"
            onOpenServerSettings={vi.fn()}
            agents={bots}
            activeAgentId="builder"
            people={[]}
            directThreads={[]}
            activeDirectMemberId={null}
            agentStates={agentStates()}
            agentMoods={{}}
            channels={[]}
            layout={sampleLayout}
            chatOrder={chatOrder()}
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
            compact={compact()}
            onExpand={() => setCompact(false)}
            onOpenSearch={vi.fn()}
            onOpenMarketplace={vi.fn()}
            activeThreads={{
              main: () => ({ phase: "done", eventAt: now - 5_000, unread: false }),
              preference: () => ({}),
              update: vi.fn(),
              reconnecting: () => false,
            }}
            agentThreads={buildThreads()}
            pages={storySidebarPages()}
          />
        </StaticI18nProvider>
      ));

    const mounted = renderView();

    const shelfHead = (agentId: string) =>
      document.querySelector<HTMLButtonElement>(
        `[data-dock-group="thread-shelf:done"] [data-shelf-chat="agent:${agentId}"][aria-expanded]`,
      );
    const requireShelfHead = (agentId: string) => {
      const button = shelfHead(agentId);
      if (!button) throw new Error(`Missing shelf bot header for ${agentId}`);
      return button;
    };
    const folderRow = (agentId: string) =>
      document.querySelector<HTMLButtonElement>(`[data-sidebar-chat="agent:${agentId}"][aria-expanded]`);
    const requireFolderRow = (agentId: string) => {
      const button = folderRow(agentId);
      if (!button) throw new Error(`Missing folder bot row for ${agentId}`);
      return button;
    };
    const openLists = () => screen.queryAllByRole("list");

    // 1. Both bots (including selected Builder) start collapsed in shelves and folders.
    expect(requireShelfHead("builder").getAttribute("aria-expanded")).toBe("false");
    expect(requireShelfHead("writer").getAttribute("aria-expanded")).toBe("false");
    expect(requireFolderRow("builder").getAttribute("aria-expanded")).toBe("false");
    expect(requireFolderRow("writer").getAttribute("aria-expanded")).toBe("false");
    expect(openLists()).toHaveLength(0);

    // 2. Clicking Builder in Done expands only Builder in Done, leaving Writer and folder trees collapsed.
    fireEvent.click(requireShelfHead("builder"));
    await waitFor(() => expect(requireShelfHead("builder").getAttribute("aria-expanded")).toBe("true"));
    expect(requireShelfHead("writer").getAttribute("aria-expanded")).toBe("false");
    expect(requireFolderRow("builder").getAttribute("aria-expanded")).toBe("false");
    expect(requireFolderRow("writer").getAttribute("aria-expanded")).toBe("false");

    // 3. Expand Writer in Done too, then close all.
    fireEvent.click(requireShelfHead("writer"));
    await waitFor(() => expect(requireShelfHead("writer").getAttribute("aria-expanded")).toBe("true"));
    fireEvent.click(requireShelfHead("builder"));
    fireEvent.click(requireShelfHead("writer"));
    await waitFor(() => expect(openLists()).toHaveLength(0));

    // 4. Hide and reopen sidebar: all closed trees stay closed.
    setCompact(true);
    await waitFor(() => expect(screen.queryByRole("navigation")).toBeNull());
    setCompact(false);
    await waitFor(() => expect(shelfHead("builder")).toBeTruthy());
    expect(requireShelfHead("builder").getAttribute("aria-expanded")).toBe("false");
    expect(requireShelfHead("writer").getAttribute("aria-expanded")).toBe("false");
    expect(requireFolderRow("builder").getAttribute("aria-expanded")).toBe("false");
    expect(openLists()).toHaveLength(0);

    // 5. Regrouping (Builder drops from 3 Done sessions -> 1 flat row -> 3 grouped sessions) keeps it collapsed.
    setBuilderSideCount(0);
    await waitFor(() => expect(shelfHead("builder")).toBeNull());
    setBuilderSideCount(2);
    await waitFor(() => expect(shelfHead("builder")).toBeTruthy());
    expect(requireShelfHead("builder").getAttribute("aria-expanded")).toBe("false");

    // 6. Change grouping order and receive new unread activity: no auto-expansion, unread indicators show.
    setChatOrder("recent");
    setWriterUnread(true);
    setAgentStates({ writer: { kind: "unread", count: 2 } });
    await waitFor(() => {
      expect(requireShelfHead("writer").hasAttribute("data-unread")).toBe(true);
      expect(requireFolderRow("writer").hasAttribute("data-unread")).toBe(true);
    });
    expect(requireShelfHead("writer").getAttribute("aria-expanded")).toBe("false");
    expect(requireFolderRow("writer").getAttribute("aria-expanded")).toBe("false");
    expect(openLists()).toHaveLength(0);

    // 7. Explicitly expand Builder in Folders, then hide/reopen and simulate a full refresh (unmount/remount):
    //    Builder stays expanded while Writer and Done shelf trees remain collapsed.
    fireEvent.click(requireFolderRow("builder"));
    await waitFor(() => expect(requireFolderRow("builder").getAttribute("aria-expanded")).toBe("true"));
    setCompact(true);
    await waitFor(() => expect(screen.queryByRole("navigation")).toBeNull());
    setCompact(false);
    await waitFor(() => expect(requireFolderRow("builder").getAttribute("aria-expanded")).toBe("true"));
    expect(requireShelfHead("builder").getAttribute("aria-expanded")).toBe("false");
    expect(requireShelfHead("writer").getAttribute("aria-expanded")).toBe("false");

    mounted.unmount();
    renderView();
    await waitFor(() => expect(requireFolderRow("builder").getAttribute("aria-expanded")).toBe("true"));
    expect(requireShelfHead("builder").getAttribute("aria-expanded")).toBe("false");
    expect(requireShelfHead("writer").getAttribute("aria-expanded")).toBe("false");
    expect(requireFolderRow("writer").getAttribute("aria-expanded")).toBe("false");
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
