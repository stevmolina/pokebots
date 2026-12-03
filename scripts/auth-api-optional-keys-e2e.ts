// Runs the real self-hosted account service twice.
// 1. A Slack route key whose key ID is not in REMOTE_TICKET_PUBLIC_JWKS (the 2026-12-03 outage). Host tickets
//    must still sign, /health/ready must say ready, and the log must hold one Slack error line.
// 2. A wrong required ticket key. The service must exit at start with "Startup self-check failed".
//
// It needs the self-hosted build: SELF_HOSTED=1 bun run --cwd apps/auth-api build
// Run: bun scripts/auth-api-optional-keys-e2e.ts
// It writes .openbot-build/auth-api-optional-keys-e2e.json and exits non-zero on a failed check.
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { REMOTE_TICKET_AUDIENCE } from "@pokebots/contracts/signal-protocol/ticket";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JSONWebKeySet, jwtVerify } from "jose";

const ROOT = resolve(import.meta.dirname, "..");
const API = join(ROOT, "apps/auth-api");
const SERVER = join(API, "src/self-hosted/server.ts");
if (!existsSync(join(API, "dist/server/worker-entry.js"))) {
  throw new Error("Build the account service first: SELF_HOSTED=1 bun run --cwd apps/auth-api build");
}

const TICKET_KID = "ticket-e2e-1";
const SLACK_KID = "slack-e2e-1";
const HOST_ID = "host-optional-keys";
const MACHINE_TOKEN = "machine-token-optional-keys";
const checks: { name: string; passed: boolean; detail?: unknown }[] = [];
function check(name: string, passed: boolean, detail?: unknown) {
  checks.push({ name, passed, ...(detail === undefined ? {} : { detail }) });
  if (!passed) throw new Error(`Check failed: ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
}

async function keyPair(kid: string) {
  const pair = await generateKeyPair("ES256", { extractable: true });
  return {
    privateJwk: { ...(await exportJWK(pair.privateKey)), kid },
    publicJwk: { ...(await exportJWK(pair.publicKey)), kid, alg: "ES256", use: "sig" },
  };
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
  const { port } = probe;
  await probe.stop(true);
  if (port === undefined) throw new Error("No free port.");
  return port;
}

/**
 * A data directory with one host that has a machine token, so the real ticket route can sign for it. It
 * applies the migrations and records them in `d1_migrations` as the service does, so the start skips them.
 */
async function seededDataDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "auth-optional-keys-e2e-"));
  const database = new DatabaseSync(join(dir, "pokebots.sqlite"));
  try {
    database.exec(
      "CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)",
    );
    const migrationsDir = join(API, "migrations");
    for (const file of readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      database.exec(readFileSync(join(migrationsDir, file), "utf8"));
      database.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(file);
    }
    const tokenHash = createHash("sha256").update(MACHINE_TOKEN).digest("base64url");
    database
      .prepare(
        "INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES ('owner', 'email:owner', 'owner@example.test', 1, 1)",
      )
      .run();
    database
      .prepare(
        "INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, created_at, updated_at) VALUES (?, 'owner', 'Host', ?, 1, 1)",
      )
      .run(HOST_ID, tokenHash);
    database
      .prepare(
        "INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (?, ?, 'owner', 'owner', 'active', 1, 1)",
      )
      .run(`${HOST_ID}:host`, HOST_ID);
  } finally {
    database.close();
  }
  return dir;
}

function startService(env: Record<string, string>, port: number, dataDir: string) {
  let log = "";
  const child = Bun.spawn([process.execPath, SERVER], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: String(port),
      SELF_HOSTED_DATA_DIR: dataDir,
      SELF_HOSTED_ORIGINS: `http://127.0.0.1:${port}`,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  for (const stream of [child.stdout, child.stderr]) {
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) log += decoder.decode(chunk);
    })();
  }
  return { child, log: () => log };
}

async function waitReady(origin: string, child: { exitCode: number | null }): Promise<Response> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`The service exited early with code ${child.exitCode}.`);
    try {
      const response = await fetch(`${origin}/health/ready`);
      if (response.status === 200) return response;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(100);
  }
  throw new Error("The service did not become ready in 60 seconds.");
}

const ticketPair = await keyPair(TICKET_KID);
const slackPair = await keyPair(SLACK_KID);
const publicJwks: JSONWebKeySet = { keys: [ticketPair.publicJwk] }; // The Slack key is left out on purpose.
const ticketEnv = {
  REMOTE_TICKET_PRIVATE_JWK: JSON.stringify(ticketPair.privateJwk),
  REMOTE_TICKET_PUBLIC_JWKS: JSON.stringify(publicJwks),
  REMOTE_TICKET_KEY_ID: TICKET_KID,
};

// Run 1: a wrong optional Slack key must not stop ticket signing.
{
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const service = startService(
    { ...ticketEnv, SLACK_ROUTE_PRIVATE_JWK: JSON.stringify(slackPair.privateJwk), SLACK_ROUTE_KEY_ID: SLACK_KID },
    port,
    await seededDataDir(),
  );
  try {
    const ready = await waitReady(origin, service.child);
    const body = await ready.json();
    check(
      "/health/ready is 200 and names the ticket key",
      body.ready === true && body.ticketKeyId === TICKET_KID,
      body,
    );
    for (let index = 0; index < 3; index += 1) {
      assert.equal((await fetch(`${origin}/health/ready`)).status, 200);
    }

    const jwks = await (await fetch(`${origin}/.well-known/jwks.json`)).json();
    check(
      "/.well-known/jwks.json lists the active ticket key and no private member",
      jwks.keys.some((key: { kid: string }) => key.kid === TICKET_KID) &&
        jwks.keys.every((key: { d?: string }) => key.d === undefined),
      jwks.keys.map((key: { kid: string }) => key.kid),
    );

    let signed = 0;
    for (let index = 0; index < 3; index += 1) {
      const response = await fetch(`${origin}/v2/remote/hosts/${HOST_ID}/ticket`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ machineToken: MACHINE_TOKEN }),
      });
      const ticket = await response.json();
      if (response.status !== 200) check("host ticket request succeeds", false, { status: response.status, ticket });
      const { payload, protectedHeader } = await jwtVerify(ticket.ticket, createLocalJWKSet(publicJwks), {
        audience: REMOTE_TICKET_AUDIENCE,
      });
      assert.equal(protectedHeader.kid, TICKET_KID);
      assert.equal(payload.hostId, HOST_ID);
      signed += 1;
    }
    check("three real host tickets sign over HTTP and verify against the published JWKS", signed === 3);

    const slackStatuses: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const response = await fetch(`${origin}/v2/remote/hosts/${HOST_ID}/slack-route`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ machineToken: MACHINE_TOKEN }),
      });
      slackStatuses.push(`${response.status} ${(await response.json()).error?.code ?? ""}`);
    }
    check(
      "the Slack route answers a clear not-configured error, not a crash",
      slackStatuses.every((status) => status === "503 slack_not_configured"),
      slackStatuses,
    );

    await Bun.sleep(200);
    const log = service.log();
    const slackLines = log.split("\n").filter((line) => line.includes("Slack route signing is disabled"));
    check(
      "the log has exactly one Slack-disabled error line after many requests",
      slackLines.length === 1 && slackLines[0]?.includes(SLACK_KID) === true,
      slackLines,
    );
    check(
      "no key material is in the log",
      !log.includes(slackPair.privateJwk.d ?? "no-d") && !log.includes(ticketPair.privateJwk.d ?? "no-d"),
    );
    check("the startup self-check passed", log.includes("Ticket signing self-check passed"));
  } finally {
    service.child.kill();
    await service.child.exited;
  }
}

// Run 2: a wrong REQUIRED ticket key stops the service at start.
{
  const port = await freePort();
  const started = Date.now();
  const service = startService({ ...ticketEnv, REMOTE_TICKET_KEY_ID: "not-in-the-jwks" }, port, await seededDataDir());
  const timeout = setTimeout(() => service.child.kill(), 30_000);
  const code = await service.child.exited;
  clearTimeout(timeout);
  await Bun.sleep(100);
  const seconds = (Date.now() - started) / 1_000;
  check(
    "a wrong required ticket key exits non-zero with 'Startup self-check failed'",
    code === 1 && service.log().includes("Startup self-check failed"),
    {
      code,
      seconds,
      log: service
        .log()
        .split("\n")
        .filter((line) => line.includes("Startup self-check failed")),
    },
  );
  check("it exits within 20 seconds", seconds < 20, { seconds });
}

await mkdir(join(ROOT, ".openbot-build"), { recursive: true });
const report = join(ROOT, ".openbot-build/auth-api-optional-keys-e2e.json");
await writeFile(report, `${JSON.stringify({ passed: checks.every((entry) => entry.passed), checks }, null, 2)}\n`);
// Machine-readable: test result and evidence path.
process.stdout.write(`Passed ${checks.length} checks. Artifact: ${report}\n`);
