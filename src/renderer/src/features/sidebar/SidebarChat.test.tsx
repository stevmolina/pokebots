import {
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import type { ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import type { SidebarAgentThreads } from "@pokebots/ui/features/sidebar/sidebar-types";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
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
  const agentThreads: SidebarAgentThreads = {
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

  return { onSelectAgent, onOpenThread, loadThreads, onNewThread };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
