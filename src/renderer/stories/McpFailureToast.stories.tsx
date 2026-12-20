import { Toaster } from "@pokebots/ui";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { showMcpFailureToast } from "../src/features/agents/mcp-failure-toast";

const meta = {
  title: "Agents/MCP failure toast",
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const REPORT = { operation: "provider", source: "provider", cause_code: "unknown" } as const;
const REPORTS = [
  "ChatGPT could not use the MCP server Volt, because the server asks for a sign-in. Open Volt in Marketplace, Apps, and choose Sign in.",
  "ChatGPT could not start the MCP server typefully. Its tools are not available to ChatGPT. ChatGPT starts the server itself, so the connection test in Pokebots can pass. Start a new chat to try again.",
  "ChatGPT could not start the MCP server buffer. Its tools are not available to ChatGPT. ChatGPT starts the server itself, so the connection test in Pokebots can pass. Start a new chat to try again.",
];

function ToastStory(props: { reports: readonly string[] }) {
  // A story shows the toast each time it opens, so a close in an earlier visit does not hide it.
  try {
    window.localStorage.removeItem("openbot:mcp-failure-dismissed");
  } catch {
    // Blocked storage keeps nothing, so there is nothing to clear.
  }
  setTimeout(() => {
    for (const text of props.reports) showMcpFailureToast({ text, openMarketplace: fn(), report: REPORT });
  }, 0);
  return <Toaster />;
}

/** One server: the full report, as before. */
export const OneServer: Story = { render: () => <ToastStory reports={REPORTS.slice(0, 1)} /> };

/** Three servers at one session start: one toast, one line for each server. */
export const ThreeServers: Story = { render: () => <ToastStory reports={REPORTS} /> };
