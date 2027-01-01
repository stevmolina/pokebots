import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { AgentClient } from "../agent-client";
import type { DynamicToolResult } from "../protocol";
import { RemoteSessionClient } from "./remote-session-client";

// What a trusted runner session (`owner-server`) may reach through the home. Claude, Codex, Grok and Muse
// read their MCP tools themselves on a local run; on a runner those servers were stripped, so
// the home serves discovery and calls instead, the way Antigravity's `tool_call` path already
// does. Every other provider keeps today's refusal. Pure, so tests read it without a router.

/** The providers whose runner sessions the home lends MCP tools to, when it trusts the runner. */
const HOME_MCP_PROVIDERS: ReadonlySet<string> = new Set(["claude", "codex", "muse", "grok"]);

/**
 * The agent whose MCP tools `client` may use through the home, or null. Null when the session
 * does not run on a runner, its provider keeps its own tools, the agent is unknown, or the home
 * does not trust this runner for this agent. A callback that throws denies, never allows.
 */
export function homeMcpAgentId(
  client: Pick<AgentClient, "provider">,
  agentId: string | null | undefined,
): string | null {
  if (agentId === null || agentId === undefined) return null;
  if (!(client instanceof RemoteSessionClient)) return null;
  if (!HOME_MCP_PROVIDERS.has(client.provider)) return null;
  try {
    return client.canUseHomeMcp(agentId) ? agentId : null;
  } catch {
    return null;
  }
}

/** The note that sends a trusted runner session from its own search to the home catalog. */
export const HOME_MCP_NOTE =
  "The tools of your MCP servers run on the home server: they are in this catalog, not in your own tool search. Find them with the tool_search here, load their schemas with tool_describe, and run one with pokebots.tool_call.";

/** The call note of a describe answer that holds only home MCP tools. */
export const HOME_MCP_CALL = "Run each with pokebots.tool_call {name, arguments}.";

/** One MCP tool as a trusted runner session discovers it: no configuration or credential. */
export interface HomeMcpTool {
  /** The saved server, as the agent's instructions name it. */
  server: string;
  /** The tool on that server. */
  tool: string;
  /** The name the session calls: `<server>.<tool>`. */
  name: string;
  description: string;
  inputSchema: unknown;
}

function mcpWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Splits the tools of one `tool_search` into the strong matches, which come back with their
 * schemas, and the weak ones, which come back with names only. Exact names and tools whose
 * every word the query names are strong; tools that share a word are weak. At most `limit`
 * tools come back, strong ones first.
 */
export function matchHomeMcpTools(
  queries: readonly string[],
  tools: readonly HomeMcpTool[],
  limit: number,
): { strong: HomeMcpTool[]; weak: HomeMcpTool[] } {
  const capped = Math.min(Math.max(Math.floor(limit) || 5, 1), 10);
  const terms = new Set(queries.flatMap(mcpWords));
  const strong: HomeMcpTool[] = [];
  const weak: HomeMcpTool[] = [];
  const exactHits = tools.filter((tool) => queries.some((query) => query === tool.name || query === tool.tool));
  if (exactHits.length > 0) return { strong: exactHits.slice(0, capped), weak: [] };
  for (const tool of tools) {
    if (mcpWords(tool.tool).every((word) => terms.has(word))) strong.push(tool);
    else if (
      terms.size > 0 &&
      mcpWords(`${tool.server} ${tool.tool} ${tool.description}`).some((word) => terms.has(word))
    )
      weak.push(tool);
  }
  const keptStrong = strong.slice(0, capped);
  return { strong: keptStrong, weak: weak.slice(0, capped - keptStrong.length) };
}

/**
 * The queries and the limit of a `tool_search` envelope, or null when the envelope has none.
 * Lenient where the catalog is strict: a bad envelope already fails there, and discovery then
 * adds nothing.
 */
export function parseHomeMcpSearch(arguments_: unknown): { queries: string[]; limit: number } | null {
  if (!isDynamicRecord(arguments_)) return null;
  const args = arguments_;
  const queries = [
    ...(Array.isArray(args.queries) ? args.queries : []),
    ...(typeof args.query === "string" ? [args.query] : []),
  ].filter((query): query is string => typeof query === "string" && query.trim().length > 0);
  if (queries.length === 0) return null;
  const limit = typeof args.limit === "number" ? args.limit : 5;
  return { queries, limit };
}

/**
 * A tool result with the MCP secret values masked in its text, as the failure paths already do.
 * Images pass through: they hold no secret text.
 */
export function redactHomeMcpResult(redact: (text: string) => string, result: DynamicToolResult): DynamicToolResult {
  return {
    ...result,
    contentItems: result.contentItems.map((item) =>
      item.type === "inputText" ? { ...item, text: redact(item.text) } : item,
    ),
  };
}

type SchemaValue = string | number | boolean | null | SchemaValue[] | { [key: string]: SchemaValue };

function redactHomeMcpValue(redact: (text: string) => string, value: unknown): SchemaValue {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map((entry) => redactHomeMcpValue(redact, entry));
  if (isDynamicRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redactHomeMcpValue(redact, entry)]));
  }
  return typeof value === "number" || typeof value === "boolean" ? value : null;
}

/**
 * One catalog tool with secret text masked in its description and its schema, before the home
 * sends it to a runner. Keys stay on the home while the runner still reads what the tool does.
 */
function redactHomeMcpTool(redact: (text: string) => string, tool: HomeMcpTool): HomeMcpTool {
  return {
    ...tool,
    description: redact(tool.description),
    inputSchema: redactHomeMcpValue(redact, tool.inputSchema),
  };
}

/** Every catalog tool masked, before the home sends the list to a runner. */
export function redactHomeMcpTools(redact: (text: string) => string, tools: readonly HomeMcpTool[]): HomeMcpTool[] {
  return tools.map((tool) => redactHomeMcpTool(redact, tool));
}

/** How many MCP servers the home reads at once when a runner asks for schemas. */
export const HOME_MCP_SCHEMA_CONCURRENCY = 4;
