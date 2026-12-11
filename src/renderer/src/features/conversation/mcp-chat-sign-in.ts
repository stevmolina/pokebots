import type { McpServerConfig, McpTestResult, TestMcpServerInput } from "@pokebots/contracts/ipc";

/** The MCP calls that a chat sign-in needs: the same calls the Marketplace sign-in button uses. */
export interface ChatMcpSignInCalls {
  listMcpServers: (serverId: string) => Promise<McpServerConfig[]>;
  signInMcpServer: (input: TestMcpServerInput, serverId: string) => Promise<McpTestResult>;
}

export interface ChatMcpSignInOptions {
  calls: ChatMcpSignInCalls;
  serverId: string;
  mcpServerId: string;
  /** Reads the sign-in states again, so the card shows "signed in". */
  refresh: () => void | Promise<void>;
  /** Opens the row's Marketplace page: for a row that is not found, or a sign-in that failed. */
  fallback: () => void;
}

export type ChatMcpSignInOutcome = "signed-in" | "fallback" | "busy";

/** The sign-ins that run now, by server and row, so a second click does not start a second page. */
const running = new Set<string>();

/**
 * Sign in on an agent's card starts the sign-in of the row directly, as the Marketplace button does:
 * the provider page opens in the user's browser (on a joined server, through its relay). When the
 * row is not found or the sign-in fails, the row's Marketplace page opens, which shows the error.
 */
export async function startChatMcpSignIn(options: ChatMcpSignInOptions): Promise<ChatMcpSignInOutcome> {
  const key = `${options.serverId}\n${options.mcpServerId}`;
  if (running.has(key)) return "busy";
  running.add(key);
  try {
    const rows = await options.calls.listMcpServers(options.serverId);
    const config = rows.find((row) => row.id === options.mcpServerId && row.transport === "http");
    if (!config) {
      options.fallback();
      return "fallback";
    }
    const result = await options.calls.signInMcpServer({ config }, options.serverId);
    await options.refresh();
    if (result.error) {
      options.fallback();
      return "fallback";
    }
    return "signed-in";
  } catch {
    options.fallback();
    return "fallback";
  } finally {
    running.delete(key);
  }
}
