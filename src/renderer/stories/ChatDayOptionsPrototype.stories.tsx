import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ChatDayOptionsPrototype } from "./chat-day-options-prototype";

const meta = {
  title: "Prototypes/Chat day options",
  component: ChatDayOptionsPrototype,
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof ChatDayOptionsPrototype>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The real chat with every routine run and agent message still in the list. */
export const Before: Story = {
  name: "Before",
  args: { initialMode: "before" },
};

/** Each day is a date divider. The divider shows the task count and the agent-message count. */
export const DateDivider: Story = {
  name: "B. Date divider",
  args: { initialMode: "divider" },
};

/** The header Activity drawer holds completed tasks and agent messages. The failure stays in the chat. */
export const ActivityDrawer: Story = {
  name: "C. Activity drawer",
  args: { initialMode: "activity" },
};
