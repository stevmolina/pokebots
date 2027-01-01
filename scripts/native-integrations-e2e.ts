// Drives Second Brain and Rooms as built-in MCP servers on the Pokebots account, with a local stub
// of brain.mcpbox.dev and rooms.mcpbox.dev. No external credentials and no network.
//
// Checks: a signed-out host hands the saved rows as before; a signed-in host hands `second-brain`
// and `rooms` to every agent through the loopback MCP proxy and leaves out the saved rows on the
// same hosts; the provider never holds the account token; the proxy adds a fresh account token to
// each request, asks the account service once while the token is cached, and gets a new token after
// the server refuses one; a failure is kept in the integration status; the status passes the
// `integration-status-v1` wire codec; the start-of-chat brain context reads the account's brain with
// no Second Brain row; and the `computer_*` tools leave the tool catalog while Agent Computer has no
// key and no account.
// Run: bun scripts/native-integrations-e2e.ts. Writes .openbot-build/native-integrations-e2e/report.json.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CentralAuthState, McpServerConfig } from "@pokebots/contracts/ipc";
import {
  decodeIntegrationStatusResponse,
  INTEGRATION_STATUS_CODECS,
  INTEGRATION_STATUS_ROUTES,
} from "@pokebots/contracts/team-protocol/integration-status-v1";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Redacted } from "effect";
import { McpGateway } from "../src/backend/agent/mcp-gateway";
import { showAgentComputerTools, visibleToolDefinitions } from "../src/backend/agent/tool-catalog";
import { BrainService } from "../src/backend/brain-service";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { McpServerStore } from "../src/backend/mcp-server-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { NO_PROVIDER_CREDENTIALS } from "../src/backend/provider-drivers";
import { NativeIntegrationAccess, type NativeIntegrationAccessOptions } from "../src/main/native-integration-access";

/** The SDK's transports with optional handlers, as the `Transport` that `connect` takes. */
function asTransport(inner: {
  start(): Promise<void>;
  send: Transport["send"];
  close(): Promise<void>;
  onclose?: (() => void) | undefined;
  onerror?: ((error: Error) => void) | undefined;
  onmessage?: Transport["onmessage"] | undefined;
  setProtocolVersion?: ((version: string) => void) | undefined;
}): Transport {
  const transport: Transport = {
    start: () => {
      inner.onclose = () => transport.onclose?.();
      inner.onerror = (error) => transport.onerror?.(error);
      inner.onmessage = (message, extra) => transport.onmessage?.(message, extra);
      return inner.start();
    },
    send: (message, options) => inner.send(message, options),
    close: () => inner.close(),
    setProtocolVersion: (version) => inner.setProtocolVersion?.(version),
  };
  return transport;
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/native-integrations-e2e");
const checks: Array<{ name: string; ok: true; detail?: unknown }> = [];
const check = (name: string, detail?: unknown) => {
  checks.push({ name, ok: true, ...(detail === undefined ? {} : { detail }) });
  process.stdout.write(`ok - ${name}\n`);
};

// --- The stub of brain.mcpbox.dev and rooms.mcpbox.dev: `/brain/mcp` and `/rooms/mcp`. ---
const valid = new Set<string>();
const hits: Array<{ path: string; authorization: string | undefined }> = [];
const stub = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://stub");
  hits.push({ path: url.pathname, authorization: request.headers.authorization });
  const service = /^\/(brain|rooms)\/mcp$/u.exec(url.pathname)?.[1];
  if (!service) {
    response.writeHead(404).end();
    return;
  }
  const bearer = request.headers.authorization?.replace(/^Bearer /u, "") ?? "";
  if (!valid.has(bearer)) {
    response.writeHead(401, { "www-authenticate": 'Bearer error="invalid_token"' }).end();
    return;
  }
  // Stateless, as brain-mcp serves `/mcp`: a server and a transport per request.
  const server = new Server({ name: `${service}-stub`, version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: service === "brain" ? "search" : "wait", inputSchema: { type: "object" } }],
  }));
  server.setRequestHandler(CallToolRequestSchema, async (call) => ({
    content: [{ type: "text", text: `${service}:${call.params.name}` }],
  }));
  const transport = new StreamableHTTPServerTransport({});
  response.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(asTransport(transport));
  await transport.handleRequest(request, response);
});
await new Promise<void>((done) => stub.listen(0, "127.0.0.1", done));
const stubAddress = stub.address();
assert.ok(stubAddress && typeof stubAddress === "object");
const stubBase = `http://127.0.0.1:${stubAddress.port}`;

// The proxy calls the global `fetch`: the two production hosts go to the stub.
const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === "https://brain.mcpbox.dev" || url.origin === "https://rooms.mcpbox.dev") {
      const service = url.hostname.split(".")[0];
      return realFetch(`${stubBase}/${service}${url.pathname}${url.search}`, init);
    }
    return realFetch(input, init);
  },
  { preconnect: realFetch.preconnect },
);

// --- A fake account service: one token per request, numbered per audience. ---
let state: CentralAuthState = { status: "signed_out" };
const signedIn: CentralAuthState = {
  status: "signed_in",
  user: { id: "user_e2e", email: "e2e@example.com", name: "E2E", avatarUrl: null },
};
const issued: Record<string, number> = {};
let accountFails = false;
const auth: NativeIntegrationAccessOptions["auth"] = {
  getState: () => state,
  integrationAccountsAvailable: () => true,
  requestIntegrationBearer: (_userId: string, { audience }: { audience: string }) =>
    Effect.suspend(() => {
      if (accountFails) return Effect.fail(new Error("account service down"));
      issued[audience] = (issued[audience] ?? 0) + 1;
      const token = `acct-${audience}-${issued[audience]}`;
      valid.add(token);
      return Effect.succeed(Redacted.make(token));
    }),
};
const access = new NativeIntegrationAccess({
  auth,
  joined: () => null,
  owner: () => null,
});

const root = await mkdtemp(join(tmpdir(), "openbot-native-integrations-"));
const database = new PokebotsDatabase(root);
const clients: Client[] = [];
let gateway: McpGateway | null = null;
try {
  await runCauseEffect(database.initialize());
  const servers = new McpServerStore(database);
  const row = (name: string, url: string): McpServerConfig =>
    servers.save({
      id: "",
      name,
      transport: "http",
      enabled: true,
      command: "",
      args: [],
      env: [],
      envPassthrough: [],
      workingDirectory: "",
      url,
      headers: [],
    });
  // What Steven's app holds today: the marketplace app and a hand-added Rooms server.
  const marketplaceBrain = row("second-brain", "https://brain.mcpbox.dev/mcp");
  const customRooms = row("Room", "https://rooms.mcpbox.dev/mcp");
  const other = row("notes", `${stubBase}/notes/mcp`);
  const refreshes: string[] = [];
  gateway = new McpGateway({
    servers,
    credentials: { ...NO_PROVIDER_CREDENTIALS, appVersion: "9.9.9-e2e" },
    computerUseMcpServer: () => null,
    nativeIntegrations: access,
    agents: () => [{ id: "agent-one", name: "Agent One" }],
    logger: createPokebotsLogger("agent-service", () => undefined),
    hooks: {
      emitError: () => undefined,
      refreshAllAgentRuntimes: () => Effect.sync(() => void refreshes.push("refresh")),
    },
  });
  const ids = () =>
    gateway
      ?.enabled()
      .map((config) => config.id)
      .sort() ?? [];

  // 1. Signed out: the saved rows, unchanged.
  assert.deepEqual(ids(), [marketplaceBrain.id, customRooms.id, other.id].sort());
  assert.equal(access.status().integrations.find((entry) => entry.integration === "brain")?.state, "signedOut");
  check("signed out: the saved rows are handed as before", ids());

  // 2. Signed in: the built-in rows replace the rows on the same hosts; other rows stay.
  state = signedIn;
  assert.deepEqual(ids(), ["pokebots-rooms", "pokebots-second-brain", other.id].sort());
  const given = gateway.enabled();
  const nativeBrain = given.find((config) => config.id === "pokebots-second-brain");
  const nativeRooms = given.find((config) => config.id === "pokebots-rooms");
  assert.ok(nativeBrain && nativeRooms);
  assert.equal(nativeBrain.name, "second-brain");
  assert.equal(nativeRooms.name, "rooms");
  assert.deepEqual(gateway.proxiedServerIds(given), ["pokebots-rooms", "pokebots-second-brain"]);
  check("signed in: second-brain and rooms are built in, duplicates left out", ids());

  // 3. A provider reaches the brain through the proxy, with a loopback bearer only.
  const endpoint = await runCauseEffect(gateway.endpoint(nativeBrain, "agent-one"));
  assert.ok(!("error" in endpoint) && endpoint.proxied && endpoint.authorization);
  assert.match(endpoint.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp\//u);
  assert.ok(!endpoint.authorization.startsWith("acct-"));
  const connect = async (url: string, bearer: string) => {
    const client = new Client({ name: "e2e-provider", version: "1.0.0" });
    clients.push(client);
    await client.connect(
      asTransport(
        new StreamableHTTPClientTransport(new URL(url), {
          requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
        }),
      ),
    );
    return client;
  };
  const brainClient = await connect(endpoint.url, endpoint.authorization);
  const tools = await brainClient.listTools();
  assert.deepEqual(
    tools.tools.map((tool) => tool.name),
    ["search"],
  );
  const result = await brainClient.callTool({ name: "search", arguments: {} });
  assert.deepEqual(result.content, [{ type: "text", text: "brain:search" }]);
  const brainHits = hits.filter((hit) => hit.path === "/brain/mcp");
  assert.ok(brainHits.length >= 3);
  assert.ok(brainHits.every((hit) => hit.authorization === "Bearer acct-brain-1"));
  assert.equal(issued.brain, 1);
  check("the proxy adds the account token; one exchange while it is cached", {
    upstreamRequests: brainHits.length,
    exchanges: issued.brain,
  });

  // 4. The server refuses the token (it expired): the proxy gets a new one and the call works.
  valid.delete("acct-brain-1");
  const again = await brainClient.callTool({ name: "search", arguments: {} });
  assert.deepEqual(again.content, [{ type: "text", text: "brain:search" }]);
  assert.equal(issued.brain, 2);
  assert.equal(hits.at(-1)?.authorization, "Bearer acct-brain-2");
  assert.equal(access.status().integrations.find((entry) => entry.integration === "brain")?.state, "connected");
  check("a refused token is renewed once and the call goes through", { exchanges: issued.brain });

  // 5. Rooms works the same way.
  const roomsEndpoint = await runCauseEffect(gateway.endpoint(nativeRooms, "agent-one"));
  assert.ok(!("error" in roomsEndpoint));
  const roomsClient = await connect(roomsEndpoint.url, roomsEndpoint.authorization ?? "");
  assert.deepEqual((await roomsClient.callTool({ name: "wait", arguments: {} })).content, [
    { type: "text", text: "rooms:wait" },
  ]);
  assert.equal(hits.at(-1)?.authorization, "Bearer acct-rooms-1");
  check("rooms reaches its server with its own account token");

  // 6. The account service fails while the server refuses: the failure is kept in the status.
  valid.delete("acct-brain-2");
  accountFails = true;
  const failed = await brainClient.callTool({ name: "search", arguments: {} }).catch((error: unknown) => error);
  const brainStatus = access.status().integrations.find((entry) => entry.integration === "brain");
  assert.equal(brainStatus?.state, "error");
  assert.equal(brainStatus?.reason, "token");
  assert.ok(typeof brainStatus?.failedAt === "number");
  accountFails = false;
  check("a failed token exchange is kept as an error in the status", {
    status: brainStatus,
    callFailed: failed instanceof Error || (typeof failed === "object" && failed !== null),
  });

  // 7. The status passes the frozen wire codec of `integration-status-v1`.
  const codec = INTEGRATION_STATUS_CODECS.get(INTEGRATION_STATUS_ROUTES.status);
  assert.ok(codec);
  const status = access.status();
  const wire = decodeIntegrationStatusResponse(codec.response(200, status));
  assert.deepEqual(wire, status);
  assert.deepEqual(codec.request({}), {});
  check("the status passes the integration-status-v1 codec", wire);

  // 8. Brain context at the start of a chat reads the account's brain, with no Second Brain row.
  let contextAuthorization: string | null = null;
  const brain = new BrainService({
    oauth: { accessToken: () => Effect.succeed(null), refreshAccessToken: () => Effect.succeed(null) },
    connections: () => [],
    fetch: async (url, init) => {
      contextAuthorization = new Headers(init.headers).get("authorization");
      assert.equal(url.pathname, "/api/v1/context");
      return Response.json({ text: "We deploy on Fridays only (decisions.md, 2026-12-01)." });
    },
  });
  const outcomes: string[] = [];
  const context = await runCauseEffect(
    brain.startContext(
      {
        account: {
          token: () => access.bearer("brain"),
          refresh: (rejected) => access.refresh("brain", rejected),
        },
        connection: null,
        report: (outcome) => outcomes.push(outcome),
      },
      { question: "When do we deploy?" },
    ),
  );
  assert.deepEqual(context, { kind: "text", text: "We deploy on Fridays only (decisions.md, 2026-12-01)." });
  assert.match(contextAuthorization ?? "", /^Bearer acct-brain-\d+$/u);
  assert.deepEqual(outcomes, ["ok"]);
  check("start-of-chat brain context uses the account token", { outcomes });

  // 9. Sign out: the saved rows come back and nothing is deleted.
  state = { status: "signed_out" };
  assert.deepEqual(ids(), [marketplaceBrain.id, customRooms.id, other.id].sort());
  assert.equal(servers.list().length, 3);
  assert.equal(access.status().integrations.find((entry) => entry.integration === "rooms")?.state, "signedOut");
  check("signed out again: the saved rows come back, none deleted");

  // 10. The `computer_*` tools leave the catalog while Agent Computer cannot start.
  showAgentComputerTools(() => false);
  const hidden = JSON.stringify(visibleToolDefinitions("codex"));
  showAgentComputerTools(() => true);
  const shown = JSON.stringify(visibleToolDefinitions("codex"));
  assert.ok(!hidden.includes("computer_start") && shown.includes("computer_"));
  check("computer_* tools are hidden with no key and no account");

  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify({ ok: true, checks }, null, 2)}\n`);
  process.stdout.write(`report: ${join(OUT, "report.json")}\n`);
} finally {
  for (const client of clients) await client.close().catch(() => undefined);
  if (gateway) await runCauseEffect(gateway.close()).catch(() => undefined);
  stub.closeAllConnections();
  await new Promise<void>((done) => stub.close(() => done()));
  database.close?.();
  await rm(root, { recursive: true, force: true });
  globalThis.fetch = realFetch;
}
