import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { BotTreePrototype } from "./bot-tree-prototype";

const meta = {
  title: "Prototypes/Bot list",
  component: BotTreePrototype,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof BotTreePrototype>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every bot shows up to three sessions. Dots sit on one spine. */
export const Spine: Story = {
  name: "B1 · Spine",
  args: { look: "spine" },
};

/** Sessions show only when a bot is unread or running. */
export const Quiet: Story = {
  name: "B2 · Quiet",
  args: { look: "quiet" },
};

/** One bot is open. The rest stay a single row. */
export const OneOpen: Story = {
  name: "B3 · One open",
  args: { look: "one" },
};
