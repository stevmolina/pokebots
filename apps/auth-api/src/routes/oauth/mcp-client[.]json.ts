import { createFileRoute } from "@tanstack/solid-router";
import { POKEBOTS_LOGO_URL, POKEBOTS_SITE_URL } from "../../lib/site-metadata";

const POKEBOTS_ORIGIN = "https://api.pokebots.xyz";
const RELEASED_ORIGIN = "https://openbot.run";
const DOCUMENT_PATH = "/oauth/mcp-client.json";

// Keep the released document on existing hosts. Publish the Pokebots identity on its account host.
function mcpClientMetadataResponse({ request }: { request: Request }): Response {
  const pokebots = new URL(request.url).origin === POKEBOTS_ORIGIN;
  return Response.json(
    {
      client_id: `${pokebots ? POKEBOTS_ORIGIN : RELEASED_ORIGIN}${DOCUMENT_PATH}`,
      client_name: "OpenBot",
      ...(pokebots ? { client_name: "Pokebots" } : {}),
      client_uri: pokebots ? POKEBOTS_SITE_URL : RELEASED_ORIGIN,
      logo_uri: pokebots ? POKEBOTS_LOGO_URL : `${RELEASED_ORIGIN}/icon-512x512.png`,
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
