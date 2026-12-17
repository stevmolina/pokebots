import { NewInstancePicker } from "@pokebots/ui/components/NewInstancePicker";
import type { AgentProfile } from "@pokebots/ui/data";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { requireFixture, STORY_AGENTS } from "../src/preview/fixtures";

const base = requireFixture(STORY_AGENTS[0], "Chief agent");

function sampleAgent(id: string, name: string, title: string, hue: AgentProfile["avatarHue"]): AgentProfile {
  return { ...base, id, name, title, avatarSeed: id, avatarHue: hue, threadId: `thread-${id}` };
}

// Sample bots only. Several mention "Mac" in their title, so a search for "Mac" reorders the list.
const agents: AgentProfile[] = [
  sampleAgent("research", "Research Desk", "Finds and checks sources", 100),
  sampleAgent("ops", "Ops Helper", "Mac fleet operations", 30),
  sampleAgent("mail", "Mail Sorter", "Sorts the inbox", 215),
  sampleAgent("design", "Design Critic", "Reviews Mac app screens", 245),
  sampleAgent("launch", "Launch Planner", "Plans releases", 150),
  sampleAgent("mac", "Mac", "Runs commands on the Mac", 0),
];

const meta = {
  title: "Conversation/NewInstancePicker",
  component: NewInstancePicker,
  args: { open: true, agents, onOpenChange: fn(), onSelectAgent: fn(), onNewBot: fn() },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof NewInstancePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Rest the pointer over the list, then type "Mac": the best match, row one, stays highlighted. */
export const Default: Story = {};
