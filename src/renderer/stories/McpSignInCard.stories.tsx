import type { McpServerConfig } from "@pokebots/contracts/ipc";
import { McpSignInCard, type McpSignInCardState } from "@pokebots/ui/features/conversation/McpSignInCard";
import { createSignal } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { type ChatMcpSignInCalls, startChatMcpSignIn } from "../src/features/conversation/mcp-chat-sign-in";

/*
 * Issue #2673: an agent added an MCP server that needs a sign-in. The person signs in from the chat,
 * then tells the agent to continue, and the agent tests the server again.
 */

const meta = {
  title: "Conversation/MCP sign-in",
  component: McpSignInCard,
  render: (args) => (
    <main style={{ width: "min(560px, 100vw)", padding: "var(--openbot-space-4)" }}>
      <McpSignInCard {...args} />
    </main>
  ),
  args: {
    name: "example",
    address: "https://example.com/mcp",
    state: "sign-in",
    unavailableText: "Sign in to example in OpenBot on your computer, in Marketplace, Apps, example.",
    onSignIn: fn(),
    onContinue: fn(),
  },
  argTypes: {
    state: { control: "select", options: ["sign-in", "signed-in", "sent", "unavailable"] },
  },
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta<typeof McpSignInCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SignIn: Story = {};

export const SignedIn: Story = { args: { state: "signed-in" } };

export const Sent: Story = { args: { state: "sent" } };

export const Unavailable: Story = { args: { state: "unavailable", onSignIn: undefined } };

/**
 * Sign in runs the real chat sign-in helper against a stub host: the provider page "opens" (the status
 * line names it) and the card changes to signed in, with no Marketplace step.
 */
export const DirectSignIn: Story = {
  render: () => {
    const [state, setState] = createSignal<McpSignInCardState>("sign-in");
    const [status, setStatus] = createSignal("Waiting for a click on Sign in.");
    const row: McpServerConfig = {
      id: "firecrawl",
      name: "Firecrawl",
      transport: "http",
      enabled: true,
      command: "",
      args: [],
      env: [],
      envPassthrough: [],
      workingDirectory: "",
      url: "https://mcp.firecrawl.dev/v2/mcp-oauth",
      headers: [],
    };
    const calls: ChatMcpSignInCalls = {
      listMcpServers: async () => [row],
      signInMcpServer: async ({ config }) => {
        setStatus(`Sign-in started: provider page opened for ${config.url}`);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        return { toolCount: 7, error: null };
      },
    };
    return (
      <main style={{ width: "min(560px, 100vw)", padding: "var(--openbot-space-4)" }}>
        <McpSignInCard
          name={row.name}
          address="https://mcp.firecrawl.dev/v2/mcp-oauth"
          state={state()}
          unavailableText=""
          onSignIn={() =>
            void startChatMcpSignIn({
              calls,
              serverId: "local",
              mcpServerId: row.id,
              refresh: () => {
                setState("signed-in");
                setStatus("Signed in. Marketplace was not opened.");
              },
              fallback: () => setStatus("Fallback: Marketplace page opened."),
            })
          }
          onContinue={() => undefined}
        />
        <p data-testid="sign-in-status" role="status">
          {status()}
        </p>
      </main>
    );
  },
};
