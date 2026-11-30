// Runs the real `muse` provider driver and the signed-in Muse CLI with one http MCP server that asks
// for a sign-in: it answers 401 with an OAuth challenge, as Composio's server does when nobody signed
// in. Muse treated each session server as required, so every turn of the chat failed with "Required
// MCP server ... failed during startup: it requires an OAuth sign-in". Now the chat must answer, a new
// session resumed in another process must answer too, and Pokebots must report the server once, by its
// saved name, with the sign-in sentence that the other providers show. Sends two short model turns.
// `bun run test:muse-mcp-optional-sign-in [--muse=<path>]`.
// Writes .openbot-build/muse-mcp-optional-sign-in-e2e/report.json.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { McpServerConfig } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import type { AgentClient } from "../src/backend/agent-client";
import { resolveMuseCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { McpOAuth, type McpOAuthRecord } from "../src/backend/mcp-oauth-provider";
import type { McpServerDrop } from "../src/backend/mcp-provider-shapes";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { runTurn, startThread, stopClients, type TurnResult } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/muse-mcp-optional-sign-in-e2e");
const NL = String.fromCharCode(10);
// Not a name in the developer's own Muse settings: Muse refuses a session server with such a name.
const NAME = "e2e_sign_in_server";
const DROP_TIMEOUT_MS = 20_000;
const museArg = process.argv.slice(2).find((arg) => arg.startsWith("--muse="));

interface Step {
  name: string;
  turn: TurnResult | null;
}

interface Report {
  passed: boolean;
  museVersion?: string;
  steps: Step[];
  drops: McpServerDrop[];
  /** The requests that reached `/mcp`: Muse tried the server it was given. */
  mcpRequests: number;
  /** The metadata reads: Pokebots asked whether the server offers a sign-in. */
  metadataRequests: number;
  error?: string;
}

const report: Report = { passed: false, steps: [], drops: [], mcpRequests: 0, metadataRequests: 0 };
const root = await realpath(await mkdtemp(join(tmpdir(), "openbot-muse-mcp-optional-sign-in-")));
const clients: AgentClient[] = [];

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

/** An MCP server that refuses each request without a token and publishes where to sign in. */
const mcp = createServer((request: IncomingMessage, response: ServerResponse) => {
  request.resume();
  const address = mcp.address();
  const base = `http://127.0.0.1:${address && typeof address !== "string" ? address.port : 0}`;
  const path = new URL(request.url ?? "/", base).pathname;
  if (request.method === "GET" && path === "/.well-known/oauth-protected-resource/mcp") {
    report.metadataRequests += 1;
    return json(response, 200, { resource: `${base}/mcp`, authorization_servers: [`${base}/`] });
  }
  if (request.method === "GET" && path === "/.well-known/oauth-authorization-server") {
    report.metadataRequests += 1;
    return json(response, 200, {
      issuer: `${base}/`,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      registration_endpoint: `${base}/register`,
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
    });
  }
  if (!path.startsWith("/mcp")) return json(response, 404, { error: "not found" });
  report.mcpRequests += 1;
  response.writeHead(401, {
    "content-type": "application/json",
    "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
  });
  response.end(JSON.stringify({ error: "invalid_token" }));
});

try {
  await new Promise<void>((listening) => mcp.listen(0, "127.0.0.1", listening));
  const address = mcp.address();
  if (!address || typeof address === "string") throw new Error("The MCP server has no port.");
  // Muse accepts only canonical workspace roots, and the macOS temp folder is a symlink.
  const workspace = join(root, "workspace");
  await mkdir(workspace, { recursive: true });
  const server: McpServerConfig = {
    id: "e2e-sign-in",
    name: NAME,
    transport: "http",
    enabled: true,
    command: "",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: `http://127.0.0.1:${address.port}/mcp`,
    headers: [],
  };
  // No sign-in on file, as on the server where the chat failed.
  const records = new Map<string, McpOAuthRecord>();
  const oauth = new McpOAuth({
    storage: {
      read: (resource) => records.get(resource) ?? null,
      write: (resource, record) => Effect.sync(() => void records.set(resource, record)),
      clear: (resource) => Effect.sync(() => void records.delete(resource)),
    },
    openExternal: async () => {
      throw new Error("The hand-off must not open a sign-in page.");
    },
    redirectUrl: "http://127.0.0.1:28417/mcp-auth",
  });
  let dropped: () => void = () => undefined;
  const firstDrop = new Promise<void>((done) => {
    dropped = done;
  });
  const cli = await runCauseEffect(
    resolveMuseCli(museArg ? { systemCandidates: [museArg.slice("--muse=".length)] } : undefined),
  );
  report.museVersion = cli.version;
  const driver = requireProviderDriver("muse");
  const client = (): AgentClient => {
    const created = driver.createClient(cli, 60_000, {
      apiKey: () => process.env.META_API_KEY ?? null,
      customProviders: () => [],
      mcpServers: () => [server],
      reportMcpDrops: (_provider, drops) => {
        report.drops.push(...drops);
        // Each spawn reports its hand-off, also when nothing was dropped.
        if (drops.length > 0) dropped();
      },
      mcpSignInOffer: (config) => oauth.signInOffer(config.url),
    });
    clients.push(created);
    created.start();
    return created;
  };

  const first = client();
  const thread = await startThread(first, { cwd: workspace });
  const answered = await runTurn(first, thread, { text: "Reply with the single word OK." });
  report.steps.push({ name: "new-session", turn: answered });
  assert.equal(
    answered.status,
    "completed",
    `The chat answers with the server that asks for a sign-in: ${answered.error}`,
  );
  assert.equal(answered.error, null, "The turn has no error.");
  await Promise.race([
    firstDrop,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Pokebots did not report the server.")), DROP_TIMEOUT_MS),
    ),
  ]);
  assert.ok(report.mcpRequests > 0, "Muse was given the server and tried it.");
  assert.ok(report.metadataRequests > 0, "Pokebots read the sign-in metadata.");
  const expected = sourceText("error.backend.mcpServerSignInForProvider", { provider: "Muse", name: NAME });
  assert.deepEqual(
    report.drops.map((drop) => [drop.name, drop.reason, drop.detail]),
    [[NAME, "failed_in_provider", expected]],
    "The server is reported once, by its saved name, as a sign-in.",
  );
  await stopClients([first]);

  // Each Muse session owns its process, so a resume after a restart sends the servers again.
  const second = client();
  const resumed = await runCauseEffect(
    second.request("thread/resume", { threadId: thread, cwd: workspace }, (value) => value),
  );
  assert.ok(resumed, "The session resumes.");
  const again = await runTurn(second, thread, { text: "Reply with the single word OK." });
  report.steps.push({ name: "resumed-session", turn: again });
  assert.equal(again.status, "completed", `The resumed chat answers: ${again.error}`);
  // Each spawn reports the server again; `McpGateway.reportDrops` shows the same report once.
  assert.ok(
    report.drops.every((drop) => drop.name === NAME && drop.detail === expected),
    "The resumed session reports the same server with the same sentence.",
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  mcp.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}${NL}`);
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${join(OUT, "report.json")}${NL}`);
}
