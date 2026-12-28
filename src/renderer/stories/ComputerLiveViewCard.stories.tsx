import { ComputerLiveViewCard } from "@pokebots/ui/features/conversation/ComputerLiveViewCard";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

/*
 * An inline cloud computer preview card in the conversation. It shows a live screenshot
 * of the machine's desktop with auto-refresh, a slim header with status, and a maximize
 * overlay for the full view.
 */

const PLACEHOLDER_SCREENSHOT =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1280' height='800' fill='%23334'%3E%3Crect width='1280' height='800'/%3E%3Ctext x='640' y='400' text-anchor='middle' fill='%23889' font-size='32' font-family='sans-serif'%3ECloud computer desktop%3C/text%3E%3C/svg%3E";

const meta = {
  title: "Conversation/Cloud computer live view",
  component: ComputerLiveViewCard,
  render: (args) => (
    <main
      style={{ width: "100vw", "max-width": "560px", padding: "var(--pokebots-space-4)", "box-sizing": "border-box" }}
    >
      <ComputerLiveViewCard {...args} />
    </main>
  ),
  args: {
    status: "live",
    onOpen: fn(),
    onMaximize: fn(),
    screenshotUrl: PLACEHOLDER_SCREENSHOT,
  },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof ComputerLiveViewCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Live: Story = {};

export const Snapshot: Story = { args: { status: "snapshot" } };

export const Loading: Story = { args: { status: "loading", screenshotUrl: undefined } };

export const Unavailable: Story = {
  args: {
    status: "unavailable",
    screenshotUrl: undefined,
    onOpen: undefined,
    onMaximize: undefined,
    note: "An owner or admin of this server can open the live view.",
  },
};

export const Opening: Story = { args: { busy: true } };

export const NotFound: Story = {
  args: { note: "This server's cloud computer list does not have this machine. Open it from Machines." },
};
