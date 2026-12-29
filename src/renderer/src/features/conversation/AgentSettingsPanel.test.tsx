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

describe("AgentSessions", () => {
  it("orders chats by activity, starts a chat, toggles the list and pages on scroll", async () => {
    const onNew = vi.fn();
    const onRestore = vi.fn();
    render(() => (
      <AgentSessions
        sessions={[
          { ...makeSession("main", "Main chat", 2), kind: "main" },
          { ...makeSession("s1", "Minimalist UI mockups", 1), unread: 1 },
        ]}
        archived={Array.from({ length: 30 }, (_, index) =>
          makeSession(`a${index}`, `Settled chat ${index}`, 60 + index),
        )}
        activeId="s1"
        canStartNew
        onOpen={vi.fn()}
        onNew={onNew}
        onArchive={vi.fn()}
        onRestore={onRestore}
      />
    ));

    const newer = screen.getByText("Minimalist UI mockups");
    expect(
      newer.compareDocumentPosition(screen.getByText("Main chat")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Chats\s*32$/u, expanded: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(onNew).toHaveBeenCalledTimes(1);

    // Two active chats and 23 archived chats fill the first page.
    expect(screen.getByText("Settled chat 22")).toBeTruthy();
    expect(await screen.findByText("Settled chat 29")).toBeTruthy();

    const listToggle = screen.getByRole("button", { name: /^Chats\s*32$/u, expanded: true });
    fireEvent.click(listToggle);
    await waitFor(() => expect(screen.queryByText("Settled chat 0")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /^Chats\s*32$/u, expanded: false }));
    expect(await screen.findByText("Settled chat 0")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Bring back: Settled chat 3" }));
    expect(onRestore).toHaveBeenCalledWith("a3");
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
    expect(screen.getByRole("tab", { name: "Chats" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Routines" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Library" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();

    // The Chats tab is active by default and hides Notifications, Tools, and edit fields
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
