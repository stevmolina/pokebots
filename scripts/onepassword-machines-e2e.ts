// 1Password on all the user's machines, end to end, with no 1Password account and no network.
//
// The Mac side is the real `OnePasswordConnectorService` over a fake `op` CLI that records each call
// and makes a new fake token for each `service-account create`, and the real
// `OnePasswordMachinesService` with its real store. Each joined server is a real host
// `OnePasswordConnectorService` with a fake 1Password SDK client, reached over loopback HTTP through
// the real `onepassword-connector-v1` route (`routeOnePasswordConnector`) and its wire codec.
//
// Checks:
// 1. The Mac connects through the CLI; the account is kept, so machine setups use the same account.
// 2. Automatic setup: each new target is set up once. The service account is "Pokebots on <server>"
//    with `--vault <id>:read_items`, its token reaches that host only, and the host stores it.
// 3. Members, offline servers and hosts without the capability are skipped, each with its reason.
// 4. A server that comes online is set up then; another server event does not make a second account.
// 5. Remove calls the host's disconnect, and the automatic run does not set the server up again,
//    also after it reconnects. Connect sets it up again on request.
// 6. No IPC result, machine list, event, store file or log line holds a token. The checks run in a
//    child process; this process reads its log lines.
// `bun scripts/onepassword-machines-e2e.ts`. Writes .openbot-build/onepassword-machines-e2e/report.json.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { OnePasswordMachines, ServerSummary, TeamMemberSummary, TeamRole } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { TeamCurrentCapability } from "@pokebots/contracts/team-protocol/current";
import {
  ONEPASSWORD_CONNECTOR_CAPABILITY,
  ONEPASSWORD_CONNECTOR_ROUTES,
} from "@pokebots/contracts/team-protocol/onepassword-connector-v1";
import { teamSideRouteCodec } from "@pokebots/contracts/team-protocol/side-routes";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type OnePasswordClient, OnePasswordConnectorService } from "../src/main/onepassword-connector-service";
import { OnePasswordConnectorStore } from "../src/main/onepassword-connector-store";
import { type OnePasswordMachinesServers, OnePasswordMachinesService } from "../src/main/onepassword-machines-service";
import { OnePasswordMachinesStore } from "../src/main/onepassword-machines-store";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import { HttpError } from "../src/main/team-api/http-error";
import type { TeamApiRequestContext } from "../src/main/team-api/request-context";
import { routeOnePasswordConnector } from "../src/main/team-api/route-onepassword-connector";

const OUT = resolve(import.meta.dirname, "../.openbot-build/onepassword-machines-e2e");
const WAIT_MS = 20_000;
const ACCOUNT = "acc-e2e-1";
const VAULT_ID = "vault-shared-e2e";

interface Report {
  passed: boolean;
  checks: string[];
  cliCalls?: string[][];
  hostRequests?: Array<{ serverId: string; path: string; carriedToken: boolean }>;
  error?: string;
}

const report: Report = { passed: false, checks: [] };
const pass = (check: string) => {
  report.checks.push(check);
  process.stdout.write(`ok - ${check}\n`);
};

// The checks run in a child process at the most detailed log level. This process reads every line
// that the child's loggers write, and fails when one holds a fake token.
const CHILD = "ONEPASSWORD_MACHINES_E2E_CHILD";
/** The shape of each token that the fake CLI makes. */
const TOKEN_PATTERN = /ops_e2e_\d+_[0-9a-f]{48}/;
if (process.env[CHILD] !== "1") {
  const child = spawn(process.execPath, [import.meta.filename], {
    env: { ...process.env, [CHILD]: "1", OPENBOT_LOG_LEVEL: "trace" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
    process.stdout.write(chunk);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
    process.stderr.write(chunk);
  });
  const code = await new Promise<number | null>((done) => child.on("close", done));
  const leaked = TOKEN_PATTERN.test(logs);
  // The child's report, with the log check added. Its other fields stay as the child wrote them.
  const saved = JSON.parse(await readFile(join(OUT, "report.json"), "utf8"));
  const childReport = isDynamicRecord(saved) ? saved : { error: "The child wrote no report." };
  const checks = Array.isArray(childReport.checks) ? childReport.checks : [];
  const passed = childReport.passed === true && code === 0 && !leaked;
  if (!leaked) checks.push(`no log line holds a token (${logs.split("\n").length} lines at trace level)`);
  const error = leaked ? { error: "A log line holds a token." } : {};
  await writeFile(
    join(OUT, "report.json"),
    `${JSON.stringify({ ...childReport, ...error, passed, checks }, null, 2)}\n`,
  );
  process.stdout.write(`${passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  process.exit(passed ? 0 : 1);
}

/** Stands in for the operating system's encryption: reversible, and never clear text. */
const cipher = {
  canPersist: true,
  encrypt: (value: string) => Buffer.from([...Buffer.from(value, "utf8")].map((byte) => byte ^ 0x5a)),
  decrypt: (value: Buffer) => Buffer.from([...value].map((byte) => byte ^ 0x5a)).toString("utf8"),
};

/** Every token that the fake CLI made. A real one is also accepted by the fake SDK below. */
const issuedTokens: string[] = [];
const cliCalls: string[][] = [];

const fakeCli = async (_executable: string, args: string[]): Promise<string> => {
  cliCalls.push(args);
  if (args[0] === "--version") return "2.39.0\n";
  if (args[0] === "account" && args[1] === "list")
    return JSON.stringify([{ account_uuid: ACCOUNT, email: "ada@example.com", url: "my.1password.com" }]);
  if (args[0] === "vault" && args[1] === "list")
    return JSON.stringify([{ id: VAULT_ID, name: "Shared with Pokebots" }]);
  if (args[0] === "service-account" && args[1] === "create") {
    const token = `ops_e2e_${issuedTokens.length}_${randomBytes(24).toString("hex")}`;
    issuedTokens.push(token);
    return `${token}\n`;
  }
  throw new Error(`unexpected op call: ${args.join(" ")}`);
};

/** The fake SDK: a token that the fake CLI made reads one vault with two logins. */
const fakeClient = async (token: string): Promise<OnePasswordClient> => {
  if (!issuedTokens.includes(token)) throw new Error("Invalid service account token");
  return {
    vaults: { list: async () => [{ id: VAULT_ID, title: "Shared with Pokebots" }] },
    items: {
      list: async () => [
        { id: "item-1", title: "GitHub", category: "Login", websites: [] },
        { id: "item-2", title: "Linear", category: "Login", websites: [] },
      ],
      get: async () => ({ fields: [], websites: [] }),
    },
  };
};

const root = await mkdtemp(join(tmpdir(), "openbot-onepassword-machines-e2e-"));
const services: Array<{ dispose: () => Effect.Effect<void> }> = [];
let http: Server | null = null;

function connectorService(name: string, hostName: string): OnePasswordConnectorService {
  const service = new OnePasswordConnectorService({
    store: new OnePasswordConnectorStore(join(root, `${name}-connector.json`), cipher),
    hostName,
    appVersion: "0.0.0-e2e",
    cliInstall: null,
    openExternal: async () => undefined,
    findCli: () => Effect.succeed(["/fake/op"]),
    runCli: fakeCli,
    createClient: fakeClient,
  });
  services.push(service);
  return service;
}

/** The joined servers, as the Mac knows them. Each host is a real connector service behind the route. */
interface FakeServer {
  summary: ServerSummary;
  capable: boolean;
  host: OnePasswordConnectorService;
}

function summary(id: string, name: string, role: TeamRole, state: ServerSummary["state"]): ServerSummary {
  return {
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    id,
    name,
    kind: "remote",
    state,
    apiUrl: null,
    remoteDesktopAvailable: false,
    logoUrl: null,
    role,
    active: false,
    compatibility: {
      localAppVersion: "0.0.0-e2e",
      hostAppVersion: "0.0.0-e2e",
      localProtocol: { minimum: 1, maximum: 10 },
      hostProtocol: { minimum: 1, maximum: 10 },
      negotiatedProtocol: 10,
      capabilities: [],
    },
  };
}

const servers = new Map<string, FakeServer>();
function addServer(id: string, name: string, role: TeamRole, state: ServerSummary["state"], capable = true) {
  servers.set(id, { summary: summary(id, name, role, state), capable, host: connectorService(id, name) });
}

const hostRequests: NonNullable<Report["hostRequests"]> = [];

/** One Team API request to a host: the real route and codec, with the member that the Mac signs in as. */
async function serveHost(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const serverId = String(request.headers["x-e2e-server"] ?? "");
  const server = servers.get(serverId);
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const send = (status: number, value: object | null) => {
    const codec = teamSideRouteCodec(url.pathname);
    const body = codec && status < 400 ? codec.response(url.pathname, status, value, {}) : value;
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
    return "handled" as const;
  };
  try {
    if (!server) throw new HttpError(404, "Not found.");
    const member: TeamMemberSummary = {
      id: "member-ada",
      username: "ada",
      email: null,
      name: "Ada",
      role: server.summary.role ?? "member",
      createdAt: new Date(0).toISOString(),
      disabled: false,
    };
    const context: TeamApiRequestContext = {
      request,
      response,
      method: request.method ?? "GET",
      url,
      protocol: 10,
      capabilities: new Set<string>(server.capable ? [ONEPASSWORD_CONNECTOR_CAPABILITY] : []),
      member,
      token: "session",
      sessionId: "session",
      sessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      agentLevel: () => "manage",
      json: send,
      empty: (status) => send(status, null),
    };
    if ((await routeOnePasswordConnector(context, server.host)) === "unmatched") send(404, { error: "Not found." });
  } catch (error) {
    if (error instanceof HttpError) send(error.status, { error: error.message });
    else send(500, { error: "Internal error." });
  }
}

const mac = connectorService("mac", "mac-e2e");

try {
  http = createServer((request, response) => void serveHost(request, response));
  await new Promise<void>((done) => http?.listen(0, "127.0.0.1", done));
  const address = http.address();
  assert.ok(address !== null && typeof address === "object");
  const port = address.port;

  /** The Mac's view of its joined servers, the shape `RemoteServerManager` gives. */
  const macServers: OnePasswordMachinesServers = {
    list: () => [...servers.values()].map((server) => ({ ...server.summary })),
    supportsCapability: (serverId: string, capability: TeamCurrentCapability) =>
      capability === ONEPASSWORD_CONNECTOR_CAPABILITY && (servers.get(serverId)?.capable ?? false),
    request: (serverId, path, decoder, init = {}) =>
      Effect.tryPromise({
        try: async () => {
          const body = JSON.stringify(init.body ?? {});
          hostRequests.push({ serverId, path, carriedToken: issuedTokens.some((token) => body.includes(token)) });
          const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
            method: init.method ?? "GET",
            headers: { "content-type": "application/json", "x-e2e-server": serverId },
            body,
          });
          const value = await answer.json();
          if (!answer.ok)
            throw new Error(isDynamicRecord(value) && typeof value.error === "string" ? value.error : "failed");
          return decoder(value);
        },
        catch: (cause) => new RemoteWorkflowError({ cause }),
      }),
  };

  // 1. This computer connects through the CLI.
  const macStatus = await runCauseEffect(mac.connect({ accountId: null }));
  assert.equal(macStatus.state, "connected");
  assert.ok(mac.connectedWithCli(), "The CLI account is kept, also when the CLI has only one.");
  assert.deepEqual(cliCalls.find((args) => args[0] === "service-account")?.slice(0, 5), [
    "service-account",
    "create",
    "Pokebots on mac-e2e",
    "--vault",
    `${VAULT_ID}:read_items`,
  ]);
  pass("this computer connects through the CLI and keeps the account it used");

  addServer("studio", "Studio", "owner", "online");
  addServer("office", "Office VPS", "admin", "offline");
  addServer("team", "Team box", "member", "online");
  addServer("old", "Old mini", "owner", "online", false);
  const machinesStorePath = join(root, "machines.json");
  const machinesService = new OnePasswordMachinesService({
    connector: mac,
    servers: macServers,
    store: new OnePasswordMachinesStore(machinesStorePath),
    debounceMs: 20,
  });
  services.push(machinesService);
  await runCauseEffect(machinesService.load());
  const events: OnePasswordMachines[] = [];
  machinesService.onChanged((machines) => events.push(machines));

  const settled = async (label: string) => {
    const deadline = Date.now() + WAIT_MS;
    while (machinesService.automaticPending()) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
      await new Promise((done) => setTimeout(done, 10));
    }
  };
  const machine = (list: OnePasswordMachines, serverId: string) => {
    const found = list.machines.find((item) => item.serverId === serverId);
    assert.ok(found, `${serverId} is listed`);
    return found;
  };
  const accountsMade = () => cliCalls.filter((args) => args[0] === "service-account").map((args) => args[2]);

  // 2 and 3. The automatic run sets up the one target, and lists the others with their reason.
  machinesService.reconcile();
  machinesService.reconcile();
  await settled("the first automatic run");
  let list = await runCauseEffect(machinesService.machines());
  assert.equal(machine(list, "studio").state, "connected");
  assert.equal(machine(list, "studio").loginCount, 2);
  assert.equal(machine(list, "studio").serviceAccountName, "Pokebots on Studio");
  assert.equal(machine(list, "office").state, "offline");
  assert.equal(machine(list, "team").state, "member");
  assert.equal(machine(list, "old").state, "needs-update");
  assert.deepEqual(accountsMade(), ["Pokebots on mac-e2e", "Pokebots on Studio"]);
  const studioCreate = cliCalls.filter((args) => args[0] === "service-account").at(-1) ?? [];
  assert.deepEqual(studioCreate, [
    "service-account",
    "create",
    "Pokebots on Studio",
    "--vault",
    `${VAULT_ID}:read_items`,
    "--account",
    ACCOUNT,
    "--raw",
  ]);
  const studioToken = issuedTokens.at(-1) ?? "";
  assert.equal(servers.get("studio")?.host.connected(), true, "The host stored the token.");
  assert.equal(servers.get("studio")?.host.status().loginCount, 2);
  const studioConnects = hostRequests.filter((entry) => entry.path === ONEPASSWORD_CONNECTOR_ROUTES.connect);
  assert.deepEqual(studioConnects, [
    { serverId: "studio", path: ONEPASSWORD_CONNECTOR_ROUTES.connect, carriedToken: true },
  ]);
  assert.ok(
    hostRequests.every((entry) => ["studio"].includes(entry.serverId)),
    "No request goes to a member, offline or old server.",
  );
  pass('automatic setup makes "Pokebots on Studio" with --vault <id>:read_items, and the token reaches that host only');
  pass("members, offline servers and hosts without onepassword-connector-v1 are skipped with their reason");

  // 4. The offline server comes online: it is set up then, once.
  const office = servers.get("office");
  assert.ok(office);
  office.summary = { ...office.summary, state: "online" };
  machinesService.reconcile();
  await settled("the office server");
  machinesService.reconcile();
  await settled("a second event");
  list = await runCauseEffect(machinesService.machines());
  assert.equal(machine(list, "office").state, "connected");
  assert.deepEqual(accountsMade(), ["Pokebots on mac-e2e", "Pokebots on Studio", "Pokebots on Office VPS"]);
  assert.equal(office.host.connected(), true);
  pass("a server that comes online is set up once; another event makes no second service account");

  // 5. Remove: the host forgets its token, and the automatic run leaves the server alone.
  list = await runCauseEffect(machinesService.removeMachine("studio"));
  assert.equal(machine(list, "studio").state, "removed");
  assert.equal(machine(list, "studio").serviceAccountName, "Pokebots on Studio");
  assert.equal(servers.get("studio")?.host.connected(), false, "The host forgot its token.");
  assert.ok(
    hostRequests.some((entry) => entry.serverId === "studio" && entry.path === ONEPASSWORD_CONNECTOR_ROUTES.disconnect),
  );
  const studio = servers.get("studio");
  assert.ok(studio);
  studio.summary = { ...studio.summary, state: "offline" };
  machinesService.reconcile();
  await settled("studio offline");
  studio.summary = { ...studio.summary, state: "online" };
  machinesService.reconcile();
  await settled("studio back online");
  list = await runCauseEffect(machinesService.machines());
  assert.equal(machine(list, "studio").state, "removed");
  assert.equal(accountsMade().length, 3, "The automatic run does not set up a removed machine again.");
  pass("remove calls the host's disconnect, and the automatic run does not set the server up again");

  // Connect all skips a removed machine; its own Connect sets it up again.
  list = await runCauseEffect(machinesService.connectAllMachines());
  assert.equal(machine(list, "studio").state, "removed");
  list = await runCauseEffect(machinesService.connectMachine("studio"));
  assert.equal(machine(list, "studio").state, "connected");
  assert.equal(accountsMade().length, 4);
  assert.notEqual(issuedTokens.at(-1), studioToken, "A new setup makes a new service account.");
  pass("connect all leaves a removed machine alone; its own Connect sets it up with a new service account");

  // A member's request is refused by the host's own gate.
  const team = servers.get("team");
  assert.ok(team);
  const refused = await fetch(`http://127.0.0.1:${port}${ONEPASSWORD_CONNECTOR_ROUTES.connect}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-e2e-server": "team" },
    body: JSON.stringify({ token: issuedTokens[0] }),
  });
  assert.equal(refused.status, 403);
  assert.equal(team.host.connected(), false);
  pass("a member's connect is refused by the host with 403");

  // The switch off: a new server is not set up.
  list = await runCauseEffect(machinesService.setAutomatic(false));
  assert.equal(list.automatic, false);
  addServer("new", "New VPS", "owner", "online");
  machinesService.reconcile();
  await settled("a new server with the switch off");
  list = await runCauseEffect(machinesService.machines());
  assert.equal(machine(list, "new").state, "not-set-up");
  assert.equal(accountsMade().length, 4);
  pass("with the automatic switch off, a new server shows Not set up and gets no service account");

  // 6. No token in a result, an event, the store file or a log line.
  const stored = await readFile(machinesStorePath, "utf8");
  const visible = [JSON.stringify(list), JSON.stringify(events), stored];
  for (const token of issuedTokens)
    for (const text of visible) assert.ok(!text.includes(token), "A token reached a result, an event or a file.");
  assert.ok(events.length > 3, "The list changes reach the event.");
  assert.ok(
    issuedTokens.every((token) => TOKEN_PATTERN.test(token)),
    "The log check finds each token shape.",
  );
  pass("no machine list, event or store file holds a token");

  report.cliCalls = cliCalls.map((args) => args.map((arg) => (issuedTokens.includes(arg.trim()) ? "[token]" : arg)));
  report.hostRequests = hostRequests;
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  for (const service of services) await Effect.runPromise(service.dispose()).catch(() => undefined);
  await new Promise<void>((done) => (http ? http.close(() => done()) : done()));
  await mkdir(OUT, { recursive: true });
  const text = JSON.stringify(report, null, 2);
  const leaks = issuedTokens.some((token) => text.includes(token));
  await writeFile(
    join(OUT, "report.json"),
    leaks ? `${JSON.stringify({ passed: false, checks: [], error: "The report held a token." })}\n` : `${text}\n`,
  );
  if (leaks) process.exitCode = 1;
  await rm(root, { recursive: true, force: true });
  if (report.error) process.stdout.write(`${report.error}\n`);
}
