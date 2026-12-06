import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { BotTreePrototype } from "./bot-tree-prototype";

const meta = {
  title: "Prototypes/Bot list",
  component: BotTreePrototype,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof BotTreePrototype>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The original tree: a face beside the name, sessions under a quiet line. */
export const Tree: Story = {
  name: "B · Tree",
};
