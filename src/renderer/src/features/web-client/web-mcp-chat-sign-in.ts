// Sign in on an agent's MCP card in the browser client. The click opens a tab at once, so the browser
// does not block it, and starts the relayed sign-in of the row (`sign-in-relay-v1`). When the host names
// the provider page, the tab goes there, and a small dialog takes the address that the browser shows at
// the end. A row that is not found, a failed sign-in or a page only the host reaches opens the Marketplace.

import type { McpServerConfig, McpSignInRelayPage, McpTestResult } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { type Accessor, createSignal } from "solid-js";
import { startChatMcpSignIn } from "../conversation/mcp-chat-sign-in";
import { type WebMcpRelay, webMcpRelay } from "./web-mcp-relay";

/** The relayed sign-in that waits for the pasted address. */
export interface WebMcpChatSignInWait {
  url: string;
  name: string;
  page: McpSignInRelayPage;
}

/** The tab that the click opened. */
export interface PendingTab {
  goTo: (address: string) => void;
  close: () => void;
}

export interface WebMcpChatSignInOptions {
  request: (serverId: string) => TeamApiRequest;
  listMcpServers: (serverId: string) => Promise<McpServerConfig[]>;
  /** Reads the sign-in states of `serverId` again, so the card shows Continue. */
  refresh: (serverId: string) => void | Promise<void>;
  /** Opens the row's Marketplace page, as the card did before. */
  fallback: (mcpServerId: string) => void;
  /** Tests replace the relay and the tab. */
  relay?: (
    onPage: (url: string, page: McpSignInRelayPage | null) => void,
  ) => Pick<WebMcpRelay, "signIn" | "address" | "open" | "paste" | "cancel">;
  openTab?: () => PendingTab | null;
}

export interface WebMcpChatSignIn {
  /** Call it from the click. */
  start: (serverId: string, mcpServerId: string) => Promise<"signed-in" | "fallback" | "busy">;
  waiting: Accessor<WebMcpChatSignInWait | null>;
  open: () => void;
  paste: (address: string) => Promise<void>;
  cancel: () => void;
}

/** A blank tab opened from the click. It has no opener once it leaves for the provider page. */
function openBlankTab(): PendingTab | null {
  const tab = window.open("", "_blank");
  if (!tab) return null;
  try {
    tab.opener = null;
  } catch {
    // Some browsers do not let the page change it; the provider page is https only.
  }
  return {
    goTo: (address) => {
      if (!tab.closed) tab.location.replace(address);
    },
    close: () => {
      if (!tab.closed) tab.close();
    },
  };
}

export function createWebMcpChatSignIn(options: WebMcpChatSignInOptions): WebMcpChatSignIn {
  const [waiting, setWaiting] = createSignal<WebMcpChatSignInWait | null>(null);
  /** The tab and the row name of each sign-in, by its address. */
  const tabs = new Map<string, { tab: PendingTab | null; name: string }>();
  const relay = (options.relay ?? webMcpRelay)((url, page) => {
    const entry = tabs.get(url);
    if (!entry) return;
    if (!page) {
      if (waiting()?.url === url) setWaiting(null);
      return;
    }
    const address = relay.address(url);
    if (address && entry.tab) {
      entry.tab.goTo(address);
      entry.tab = null;
    }
    setWaiting({ url, name: entry.name, page });
  });
  const openTab = options.openTab ?? openBlankTab;
  /** The sign-ins that the user cancelled: they end without the Marketplace. */
  const cancelled = new Set<string>();

  return {
    waiting,
    start: (serverId, mcpServerId) => {
      // No await comes before the tab opens: a browser blocks a tab that the click did not open.
      const tab = openTab();
      let config: McpServerConfig | undefined;
      const signIn = async (input: { config: McpServerConfig }): Promise<McpTestResult> => {
        config = input.config;
        tabs.set(config.url, { tab, name: config.name });
        // `null`: only the host reaches the page, which the Marketplace shows in the host's tab.
        const result = await relay.signIn(options.request(serverId), input.config);
        return result ?? { toolCount: 0, error: "host-only" };
      };
      return startChatMcpSignIn({
        calls: { listMcpServers: options.listMcpServers, signInMcpServer: signIn },
        serverId,
        mcpServerId,
        refresh: () => options.refresh(serverId),
        fallback: () => {
          if (config && cancelled.has(config.url)) return;
          options.fallback(mcpServerId);
        },
      }).then((outcome) => {
        const entry = config ? tabs.get(config.url) : undefined;
        // A tab that never reached the provider page is blank, so it closes.
        (entry?.tab ?? (config ? null : tab))?.close();
        if (config) {
          tabs.delete(config.url);
          cancelled.delete(config.url);
        }
        if (config && waiting()?.url === config.url) setWaiting(null);
        return outcome;
      });
    },
    open: () => {
      const current = waiting();
      if (current) relay.open(current.url);
    },
    paste: async (address) => {
      const current = waiting();
      if (!current) throw new Error(sourceText("error.mcp.relayEnded"));
      await relay.paste(current.url, address);
    },
    cancel: () => {
      const current = waiting();
      if (!current) return;
      cancelled.add(current.url);
      relay.cancel(current.url);
    },
  };
}
