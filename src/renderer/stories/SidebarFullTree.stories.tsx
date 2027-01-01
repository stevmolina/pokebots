import type { AgentTask } from "@pokebots/contracts/ipc";
import { onSettled } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { requireFixture, STORY_AGENT_SUMMARIES } from "../src/preview/fixtures";
import type { MockPokebotsOptions } from "../src/preview/mock-pokebots";
import { PrototypeApp } from "./prototype-support";

/**
 * The session tree of the bot list: the full bot rows, each with its latest sessions under it.
 * Sessions spread over several days, and one bot has none.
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

const OPTIONS: MockPokebotsOptions = {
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

function FullTreeApp() {
  document.documentElement.dataset.pokebotsColorScheme = "light";
  onSettled(() => {
    document.documentElement.dataset.pokebotsColorScheme = "light";
    void window.pokebots?.setAppAppearancePreference({ appearance: "light" });
  });
  return (
    <div style={{ height: "100vh" }}>
      <PrototypeApp options={OPTIONS} />
    </div>
  );
}

const meta = {
  title: "Navigation/Sidebar/Session tree",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const SessionTree: Story = { render: () => <FullTreeApp /> };
