import {
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import type { ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { THREAD_CARD_OPEN_DELAY } from "@pokebots/ui/features/sidebar/sidebar-thread-list";
import type { SidebarAgentThreads } from "@pokebots/ui/features/sidebar/sidebar-types";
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

function renderChatSidebar() {
  const onSelectAgent = vi.fn();
  const onOpenThread = vi.fn();
  const loadThreads = vi.fn();
  const agentThreads: SidebarAgentThreads = {
    threads: (agentId) => (agentId === "builder" ? builderThreads : []),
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
});
