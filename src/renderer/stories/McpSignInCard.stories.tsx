import type { McpServerConfig, McpSignInRelayPage, McpTestResult } from "@pokebots/contracts/ipc";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { McpSignInCard, type McpSignInCardState } from "@pokebots/ui/features/conversation/McpSignInCard";
import { McpSignInRelayDialog } from "@pokebots/ui/features/settings/McpSignInPage";
import { createSignal, Show } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { type ChatMcpSignInCalls, startChatMcpSignIn } from "../src/features/conversation/mcp-chat-sign-in";
import { createWebMcpChatSignIn } from "../src/features/web-client/web-mcp-chat-sign-in";

/*
 * Issue #2673: an agent added an MCP server that needs a sign-in. The person signs in from the chat,
 * then tells the agent to continue, and the agent tests the server again.
 */

const meta = {
  title: "Conversation/MCP sign-in",
  component: McpSignInCard,
  render: (args) => (
    <main style={{ width: "min(560px, 100vw)", padding: "var(--pokebots-space-4)" }}>
      <McpSignInCard {...args} />
    </main>
  ),
  args: {
    name: "example",
    address: "https://example.com/mcp",
    state: "sign-in",
    unavailableText: "Sign in to example in Pokebots on your computer, in Marketplace, Apps, example.",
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
      <main style={{ width: "min(560px, 100vw)", padding: "var(--pokebots-space-4)" }}>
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

/**
 * The browser client: Sign in opens the provider page in a new tab from the click, and a small dialog
 * takes the address that the browser shows at the end. A stub relay stands in for the host.
 */
export const WebDirectSignIn: Story = {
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
    const page: McpSignInRelayPage = {
      authorizeHost: "auth.firecrawl.dev",
      url: "https://auth.firecrawl.dev/authorize?state=example",
      listening: false,
      pasteable: true,
    };
    const unused: TeamApiRequest = () => Promise.reject(new Error("unused"));
    let finish: (result: McpTestResult) => void = () => undefined;
    const signIn = createWebMcpChatSignIn({
      request: () => unused,
      listMcpServers: async () => [row],
      refresh: () => {
        setState("signed-in");
        setStatus("Signed in. Marketplace was not opened.");
      },
      fallback: () => setStatus("Fallback: Marketplace page opened."),
      relay: (onPage) => ({
        signIn: (_request, config) =>
          new Promise<McpTestResult | null>((resolve) => {
            finish = resolve;
            setTimeout(() => onPage(config.url, page), 400);
          }),
        address: () => page.url,
        open: () => undefined,
        paste: async () => {
          setStatus("Address sent to the server.");
          setTimeout(() => finish({ toolCount: 7, error: null }), 600);
        },
        cancel: () => finish({ toolCount: 0, error: "cancelled" }),
      }),
      openTab: () => {
        setStatus("New tab opened from the click.");
        return {
          goTo: (address) => setStatus(`New tab went to the provider page: ${address}`),
          close: () => undefined,
        };
      },
    });
    return (
      <main style={{ width: "min(560px, 100vw)", padding: "var(--pokebots-space-4)" }}>
        <McpSignInCard
          name={row.name}
          address={row.url}
          state={state()}
          unavailableText=""
          onSignIn={() => void signIn.start("cloud", row.id)}
          onContinue={() => undefined}
        />
        <p data-testid="sign-in-status" role="status">
          {status()}
        </p>
        <Show when={signIn.waiting()} keyed>
          {(wait) => (
            <McpSignInRelayDialog
              name={wait.name}
              hostName="Cloud server"
              page={wait.page}
              onOpen={signIn.open}
              onPaste={signIn.paste}
              onCancel={signIn.cancel}
            />
          )}
        </Show>
      </main>
    );
  },
};
