import SharedAgentSettingsPanel from "@pokebots/ui/features/conversation/AgentSettingsPanel";
import { AgentSessions } from "@pokebots/ui/features/conversation/threads/AgentSessions";
import type { ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "../../../stories/fixtures";
import { AgentRoutinesOverview } from "./AgentRoutinesOverview";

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

describe("AgentSessions timeline", () => {
  it("groups sessions by day, shows 8 by default, and keeps New, All N sessions, and Archived", async () => {
    const onNew = vi.fn();
    const sessions = [
      makeSession("s1", "Minimalist UI mockups", 1),
      makeSession("s2", "Main chat", 2),
      makeSession("s3", "We don't see the models on side chats", 3),
      makeSession("s4", "Ready reply without tools", 4),
      makeSession("s5", "Apify chat status idle activity", 5),
      makeSession("s6", "Older thread 6", 6),
      makeSession("s7", "Older thread 7", 7),
      makeSession("s8", "Older thread 8", 8),
      makeSession("s9", "Older thread 9", 9),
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
    expect(screen.getByText("Older thread 8")).toBeTruthy();
    expect(screen.queryByText("Older thread 9")).toBeNull();
    expect(screen.queryByText("Old archived session")).toBeNull();

    const newBtn = screen.getByRole("button", { name: "New session" });
    fireEvent.click(newBtn);
    expect(onNew).toHaveBeenCalledTimes(1);

    const allBtn = screen.getByRole("button", { name: "All 10 sessions" });
    expect(allBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(allBtn);

    await waitFor(() => {
      expect(allBtn.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByText("Older thread 9")).toBeTruthy();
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

describe("SharedAgentSettingsPanel tab layout", () => {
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
        routinesOverview={<div>Routines list content</div>}
        libraryOverview={<div>Library files content</div>}
        tools={<div>Tools section content</div>}
        links={<div>Links section content</div>}
      />
    ));

    expect(screen.getByText("Inline model and computer status")).toBeTruthy();
    expect(screen.queryByText(STORY_AGENT.title)).toBeNull();
    expect(screen.getByRole("tab", { name: "Sessions" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Routines" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Library" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();

    // Activity tab is active by default and hides Notifications, Tools, and edit fields
    expect(screen.getByText("Activity summary content")).toBeTruthy();
    expect(screen.queryByText("Notify me")).toBeNull();
    expect(screen.queryByText("Tools section content")).toBeNull();

    // Switch to Routines tab
    fireEvent.click(screen.getByRole("tab", { name: "Routines" }));
    await waitFor(() => {
      expect(screen.getByText("Routines list content")).toBeTruthy();
      expect(screen.queryByText("Activity summary content")).toBeNull();
    });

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

it("distinguishes opening a routine, creating one and viewing the whole list", () => {
  const onOpen = vi.fn();
  const stamp = new Date().toISOString();
  render(() => (
    <AgentRoutinesOverview
      onOpen={onOpen}
      routines={[
        {
          id: "weekly",
          name: "Team digest",
          instruction: "Summarize",
          active: false,
          timezone: "UTC",
          createdAt: stamp,
          updatedAt: stamp,
          trigger: {
            id: "trigger",
            routineId: "weekly",
            schedule: { kind: "weekly", weekday: 5, time: "17:00" },
            nextRunAt: stamp,
            createdAt: stamp,
            updatedAt: stamp,
          },
        },
      ]}
    />
  ));
  fireEvent.click(screen.getByRole("button", { name: /Team digest/ }));
  expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ routineId: "weekly", routineName: "Team digest" }));
  fireEvent.click(screen.getByRole("button", { name: "New routine" }));
  expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ routineId: null }));
  fireEvent.click(screen.getByRole("button", { name: "Routines" }));
  expect(onOpen).toHaveBeenLastCalledWith(null);
});
