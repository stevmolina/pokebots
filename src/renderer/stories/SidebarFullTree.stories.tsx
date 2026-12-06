import type { AgentTask } from "@pokebots/contracts/ipc";
import { onCleanup, onSettled, untrack } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { requireFixture, STORY_AGENT_SUMMARIES } from "../src/preview/fixtures";
import type { MockOpenBotOptions } from "../src/preview/mock-openbot";
import { PrototypeApp } from "./prototype-support";

/**
 * Prototype: today's full bot rows, plus a tree of up to 3 recent sessions under each bot.
 * Story only: `__openbotSidebarFullTree` turns the tree on and `__openbotSidebarFullTreeStyle`
 * picks its look; the app never sets them.
 * Bot names are the personal VPS bots. Sessions spread over several days.
 */

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const bot = (id: string, name: string, preview: string, hours: number) => ({
  ...requireFixture(STORY_AGENT_SUMMARIES[0], "Story agent"),
  id,
  name,
  title: "",
  threadId: `thread-${id}`,
  avatarSeed: id,
  preview,
  updatedAt: hoursAgo(hours),
});

const BOTS = [
  bot("chief", "Chief", "Sidebar tree prototype is ready to look at.", 0.3),
  bot("coding-bot", "Coding Bot", "The sidebar tests pass on one worker.", 1),
  bot("second-brain", "Second Brain", "Machines page is updated.", 5),
  bot("rooms", "Rooms", "Two agents are waiting in the room.", 26),
  bot("finance", "Finance", "The card bill is paid.", 50),
];

function task(agentId: string, id: string, title: string, hours: number, fields: Partial<AgentTask> = {}): AgentTask {
  const at = hoursAgo(hours);
  return {
    id,
    agentId,
    threadId: `thread-${id}`,
    origin: "user",
    title,
    state: "idle",
    outcome: "completed",
    hold: null,
    activeTurnId: null,
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: at,
    updatedAt: at,
    closedAt: null,
    ...fields,
  };
}

const running: Partial<AgentTask> = { state: "running", outcome: null, activeTurnId: "turn-live" };

const OPTIONS: MockOpenBotOptions = {
  agents: BOTS,
  tasks: {
    chief: [
      task("chief", "chief-tree", "Sidebar tree prototype", 0.3, running),
      task("chief", "chief-shots", "Screenshot pass", 2),
      task("chief", "chief-yday", "Thread shelves review", 26),
      task("chief", "chief-old", "Bot list cleanup", 74),
      task("chief", "chief-older", "Rooms naming pass", 120),
    ],
    "coding-bot": [
      task("coding-bot", "cb-fix", "Fix thread row hover", 1, running),
      task("coding-bot", "cb-old", "CI speed check", 96),
    ],
    "second-brain": [task("second-brain", "sb-machines", "Machines page update", 28)],
    rooms: [
      task("rooms", "rooms-today", "Check-in with two agents", 4),
      task("rooms", "rooms-yday", "Transcript summary", 30),
      task("rooms", "rooms-old", "Room rename", 80),
    ],
    finance: [],
  },
  taskUnread: { "chief-shots": 1, "rooms-today": 1 },
};

function FullTreeApp(props: { style?: "minimal" }) {
  // The flags outlive a story in the same frame, so each story sets both and clears them when it goes.
  globalThis.__openbotSidebarFullTree = true;
  globalThis.__openbotSidebarFullTreeStyle = untrack(() => props.style);
  onCleanup(() => {
    globalThis.__openbotSidebarFullTree = undefined;
    globalThis.__openbotSidebarFullTreeStyle = undefined;
  });
  document.documentElement.dataset.openbotColorScheme = "light";
  onSettled(() => {
    document.documentElement.dataset.openbotColorScheme = "light";
    void window.openbot?.setAppAppearancePreference({ appearance: "light" });
    // The tree lives on the Folders list (the full bot rows), so open that view as the user would.
    let opened = false;
    const observer = new MutationObserver(() => {
      if (opened) return;
      const tab = document.querySelector<HTMLElement>('[data-sidebar-list-view="folders"]');
      if (tab) {
        opened = true;
        tab.click();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { subtree: true, childList: true });
    return () => observer.disconnect();
  });
  return (
    <div style={{ height: "100vh" }}>
      <PrototypeApp options={OPTIONS} />
    </div>
  );
}

const meta = {
  title: "Prototype/Sidebar full tree",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Full bot rows as today, with up to 3 recent sessions as a grouped tree under each bot. */
export const FullTree: Story = { render: () => <FullTreeApp /> };
/** Full bot rows, then a flat list of up to 3 recent sessions, with one column for marks and ages. */
export const FullTreeMinimal: Story = { render: () => <FullTreeApp style="minimal" /> };
