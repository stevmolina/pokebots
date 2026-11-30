import SharedAgentSettingsPanel from "@pokebots/ui/features/conversation/AgentSettingsPanel";
import { AgentSessions } from "@pokebots/ui/features/conversation/threads/AgentSessions";
import type { ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "../../../stories/fixtures";

function makeSession(id: string, title: string, minutesAgo: number): ThreadItem {
  return {
    id,
    kind: "side",
    title,
    updatedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    status: { kind: "idle" },
    unread: 0,
  };
}

describe("AgentSessions minimalist borderless list", () => {
  it("shows 5 recent sessions by default with + New in the header, All N sessions, and Archived toggle", async () => {
    const onNew = vi.fn();
    const sessions = [
      makeSession("s1", "Minimalist UI mockups", 1),
      makeSession("s2", "Main chat", 2),
      makeSession("s3", "We don't see the models on side chats", 3),
      makeSession("s4", "Ready reply without tools", 4),
      makeSession("s5", "Apify chat status idle activity", 5),
      makeSession("s6", "Older thread 6", 6),
    ];
    const archived = [makeSession("a1", "Old archived session", 60)];

    render(() => (
      <AgentSessions
        sessions={sessions}
        archived={archived}
        activeId="s1"
        canStartNew
        onOpen={vi.fn()}
        onNew={onNew}
        onArchive={vi.fn()}
        onRestore={vi.fn()}
      />
    ));

    expect(screen.getByText("Minimalist UI mockups")).toBeTruthy();
    expect(screen.getByText("Apify chat status idle activity")).toBeTruthy();
    expect(screen.queryByText("Older thread 6")).toBeNull();
    expect(screen.queryByText("Old archived session")).toBeNull();

    const newBtn = screen.getByRole("button", { name: "New session" });
    expect(newBtn.textContent).toContain("New");
    fireEvent.click(newBtn);
    expect(onNew).toHaveBeenCalledTimes(1);

    const allBtn = screen.getByRole("button", { name: "All 7 sessions" });
    expect(allBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(allBtn);

    await waitFor(() => {
      expect(allBtn.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByText("Older thread 6")).toBeTruthy();
      expect(screen.queryByText("Old archived session")).toBeNull();
    });

    const archivedBtn = screen.getByRole("button", { name: "Archived" });
    expect(archivedBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(archivedBtn);

    await waitFor(() => {
      expect(archivedBtn.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByText("Old archived session")).toBeTruthy();
    });
  });
});

describe("SharedAgentSettingsPanel Dusk 3-tab layout", () => {
  it("renders inline heroMeta under the name without the subtitle, and switches tabs", async () => {
    render(() => (
      <SharedAgentSettingsPanel
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        width={320}
        maxWidth={() => 640}
        onClose={vi.fn()}
        onResize={vi.fn()}
        onResizeEnd={vi.fn()}
        onUpdateAgent={vi.fn(async () => undefined)}
        onUpdateRuntimeSettings={vi.fn(async () => true)}
        onSetAgentAvatar={vi.fn(async () => undefined)}
        notificationLevel={{ current: null, serverLevel: "all", onOpen: vi.fn() }}
        heroMeta={<span>Inline model and computer status</span>}
        overview={<div>Activity summary content</div>}
        libraryOverview={<div>Library files content</div>}
        tools={<div>Tools section content</div>}
        links={<div>Links section content</div>}
      />
    ));

    expect(screen.getByText("Inline model and computer status")).toBeTruthy();
    expect(screen.queryByText(STORY_AGENT.title)).toBeNull();
    expect(screen.getByRole("tab", { name: "Activity" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Library" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();

    // Activity tab is active by default and hides Notifications, Tools, and edit fields
    expect(screen.getByText("Activity summary content")).toBeTruthy();
    expect(screen.queryByText("Notify me")).toBeNull();
    expect(screen.queryByText("Tools section content")).toBeNull();

    // Switch to Library tab
    fireEvent.click(screen.getByRole("tab", { name: "Library" }));
    await waitFor(() => {
      expect(screen.getByText("Library files content")).toBeTruthy();
      expect(screen.queryByText("Activity summary content")).toBeNull();
    });

    // Switch to Settings tab
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Agent name")).toBeTruthy();
      expect(screen.getByText("Notify me")).toBeTruthy();
      expect(screen.getByText("Tools section content")).toBeTruthy();
      expect(screen.getByText("Links section content")).toBeTruthy();
    });
  });
});
