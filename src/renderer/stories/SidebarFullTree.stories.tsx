import type { AgentTask } from "@pokebots/contracts/ipc";
import { onSettled } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { requireFixture, STORY_AGENT_SUMMARIES } from "../src/preview/fixtures";
import type { MockOpenBotOptions } from "../src/preview/mock-openbot";
import { PrototypeApp } from "./prototype-support";

/**
 * Prototype: today's full bot rows, plus a tree of up to 3 recent sessions under each bot.
 * Story only: `__openbotSidebarFullTree` turns the grouped tree on; the app never sets it.
 * Bot names are Steven's personal VPS bots. Sessions spread over Today, Yesterday, Earlier.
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

const running = { state: "running", outcome: null, activeTurnId: "turn-live" } as Partial<AgentTask>;

const OPTIONS: MockOpenBotOptions = {
  agents: BOTS,
  tasks: {
    chief: [
      task("chief", "chief-tree", "Sidebar full-tree prototype", 0.3, running),
      task("chief", "chief-shots", "Screenshot pass for the sidebar", 2),
      task("chief", "chief-yday", "Yesterday: thread shelves review", 26),
      task("chief", "chief-old", "Earlier: bot list cleanup", 74),
      task("chief", "chief-older", "Earlier: rooms naming pass", 120),
    ],
    "coding-bot": [
      task("coding-bot", "cb-fix", "Fix the thread row hover", 1, running),
      task("coding-bot", "cb-old", "Earlier: CI speed check", 96),
    ],
    "second-brain": [task("second-brain", "sb-machines", "Yesterday: machines page update", 28)],
    rooms: [
      task("rooms", "rooms-today", "Room check-in with two agents", 4),
      task("rooms", "rooms-yday", "Yesterday: room transcript summary", 30),
      task("rooms", "rooms-old", "Earlier: room rename", 80),
    ],
    finance: [],
  },
  taskUnread: { "chief-shots": 1 },
};

function FullTreeApp() {
  (globalThis as { __openbotSidebarFullTree?: boolean }).__openbotSidebarFullTree = true;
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

/** Style B: the tree toggle is a round chevron badge on the bottom-left corner of the avatar. */
export const FullTreeStyleB: Story = { render: () => <FullTreeApp /> };
