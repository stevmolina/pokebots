import { createFileRoute } from "@tanstack/solid-router";
import { OPENBOT_LOGO_URL, OPENBOT_SITE_URL } from "../../lib/site-metadata";

/**
 * The app's OAuth client metadata document (CIMD, SEP-991). An MCP authorization server with no
 * client registration, such as ElevenLabs, reads it when the app sends this URL as its
 * `client_id`. `McpOAuthOptions.clientMetadataUrl` in `src/backend/mcp-oauth-provider.ts` sends the
 * account service's own address, and the document names the address it was read from, so each
 * deployment answers for its own identity and no two share one. The app keeps the released identity
 * when no account service of its own is configured. The redirect address is the loopback listener
 * of `src/main/mcp-oauth-redirect-server.ts`. Do not add the `openbot://` fallback: ElevenLabs
 * refuses the whole document when one address is not https or loopback http
 * ("Redirect URIs must use https, or http on a loopback address.", #5748).
 */
function mcpClientMetadataResponse({ request }: { request: Request }): Response {
  return Response.json(
    {
      client_id: `${new URL(request.url).origin}/oauth/mcp-client.json`,
      client_name: "Pokebots",
      client_uri: OPENBOT_SITE_URL,
      logo_uri: OPENBOT_LOGO_URL,
      redirect_uris: ["http://127.0.0.1:28417/mcp-auth"],
      application_type: "native",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { headers: { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } },
  );
}

export const Route = createFileRoute("/oauth/mcp-client.json")({
  server: { handlers: { GET: mcpClientMetadataResponse } },
});
