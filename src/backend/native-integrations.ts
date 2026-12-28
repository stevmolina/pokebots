// Second Brain and Rooms as built-in MCP servers of every agent, signed in with the Pokebots account.
//
// The person signs in to Pokebots once. The account service gives a token for each audience, which
// lasts 5 minutes, and both servers accept it on `/mcp`. The host does not give that token to a
// provider: each agent gets a route of the loopback MCP proxy (`McpOAuthProxy`), and the proxy adds a
// fresh account token to each request. The names `second-brain` and `rooms` are the names of the
// marketplace apps, so prompts that name their tools stay true.

import type { McpServerConfig } from "@pokebots/contracts/ipc";
import type { Effect } from "effect";

export type NativeIntegration = "brain" | "rooms";

export const NATIVE_INTEGRATIONS: readonly NativeIntegration[] = ["brain", "rooms"];

/**
 * The account fragment keeps these rows apart from an OAuth row on the same address: the proxy and
 * the sign-in store key a row by its URL, and the fragment never leaves the computer.
 */
const NATIVE_ACCOUNT_FRAGMENT = "#account-pokebots";

const NATIVE_SERVERS = {
  brain: { id: "pokebots-second-brain", name: "second-brain", origin: "https://brain.mcpbox.dev" },
  rooms: { id: "pokebots-rooms", name: "rooms", origin: "https://rooms.mcpbox.dev" },
} as const satisfies Record<NativeIntegration, { id: string; name: string; origin: string }>;

/** Where the host gets a fresh Pokebots account token for a built-in server. */
export interface NativeIntegrationSource {
  /** Whether an account token can be asked for now: a signed-in person, or a server owner's grant. */
  available: (integration: NativeIntegration) => boolean;
  /** The account that `bearer` speaks for now, or `null`. */
  account?: (integration: NativeIntegration) => string | null;
  /** A current token, cached for less than its 5 minutes, or `null` when none can be had. */
  bearer: (integration: NativeIntegration) => Effect.Effect<string | null>;
  /** A new token after the server refused `rejected`, or `null`. */
  refresh: (integration: NativeIntegration, rejected: string) => Effect.Effect<string | null>;
  /** Records the outcome of one call to the server, for the integration status. */
  report?: (integration: NativeIntegration, outcome: { ok: true } | { ok: false; reason: string }) => void;
}

export function nativeIntegrationServer(integration: NativeIntegration): McpServerConfig {
  const server = NATIVE_SERVERS[integration];
  return {
    id: server.id,
    name: server.name,
    transport: "http",
    enabled: true,
    command: "",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: `${server.origin}/mcp${NATIVE_ACCOUNT_FRAGMENT}`,
    headers: [],
  };
}

/** The built-in integration of a row id, or `null` for any other row. */
export function nativeIntegrationOfId(id: string): NativeIntegration | null {
  for (const integration of NATIVE_INTEGRATIONS) if (NATIVE_SERVERS[integration].id === id) return integration;
  return null;
}

/** The built-in integration of a row URL, or `null`. Only the built-in rows have this URL. */
export function nativeIntegrationOfUrl(url: string): NativeIntegration | null {
  for (const integration of NATIVE_INTEGRATIONS)
    if (nativeIntegrationServer(integration).url === url) return integration;
  return null;
}

/**
 * The integration whose server a saved row reaches, or `null`. A marketplace app, a custom server or
 * another account on the same host gives the same tools, so the built-in row replaces it while the
 * built-in row is given. The saved row stays in the store.
 */
export function nativeIntegrationOfRow(config: McpServerConfig): NativeIntegration | null {
  if (config.transport !== "http") return null;
  try {
    const url = new URL(config.url);
    for (const integration of NATIVE_INTEGRATIONS)
      if (url.origin === NATIVE_SERVERS[integration].origin) return integration;
  } catch {
    return null;
  }
  return null;
}
