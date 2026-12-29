/**
 * The checks of a request to a loopback MCP port. The app's proxy and the front of `pokebots-runner`
 * use the same ones, so a request that the front passes on is one that the proxy would take.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";

/** A page in a browser can reach a loopback port, but DNS rebinding cannot give it this `Host`. */
export function allowedLoopbackHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

export function hasBearer(header: string | undefined, bearer: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const candidate = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(bearer);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

/** The bearer of one route of the sign-in proxy: a keyed digest, so no table of bearers is kept. */
export function mcpOAuthRouteBearer(secret: string, path: string): string {
  return createHmac("sha256", secret).update(path).digest("base64url");
}

/** The route of an address of the sign-in proxy. The query is its `attempt`: it has the same bearer. */
export function mcpOAuthRequestPath(url: string): { route: string; agentKey: string | null; path: string } | null {
  const [, route, agentKey] = /^\/mcp\/([0-9a-f]{32})(?:\/([0-9a-f]{32}))?(?:\?[^#]*)?$/u.exec(url) ?? [];
  if (!route) return null;
  return { route, agentKey: agentKey ?? null, path: agentKey ? `${route}/${agentKey}` : route };
}

export type JsonRpcId = string | number | null;

/** The ids of the JSON-RPC requests in a body, and whether it was a batch. Notifications have no id. */
export function jsonRpcRequests(body: Buffer | null): { batch: boolean; requests: JsonRpcId[] } {
  let parsed: unknown = null;
  try {
    parsed = body && body.length > 0 ? JSON.parse(body.toString("utf8")) : null;
  } catch {
    parsed = null;
  }
  const messages = Array.isArray(parsed) ? parsed : [parsed];
  return {
    batch: Array.isArray(parsed),
    requests: messages.flatMap((item) =>
      isDynamicRecord(item) &&
      isString(item.method) &&
      (isString(item.id) || typeof item.id === "number" || item.id === null)
        ? [item.id]
        : [],
    ),
  };
}
