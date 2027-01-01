// A joined server of `scripts/linux-point-and-chat-e2e.ts`, in a process of its own: the real
// `TeamApiServer` with the real team, agent and mailbox stores on a temporary profile, and a fake provider
// (`scripts/point-and-chat-codex.ts`).
//
// A gate stands in front of the host. It counts the uploads, the deletes and the sends that the host took,
// and it can break the next one:
// - `upload`: an error, and the host gets nothing.
// - `answer`: the host takes the message, and the connection ends before its answer.
// `OPENBOT_E2E_PROTOCOL` makes the gate report an older highest protocol, so the client speaks that one.
//
// Usage: bun scripts/point-and-chat-host.ts <folder>. It reads one JSON command for each line of stdin.
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { AGENT_PROVIDERS } from "@pokebots/contracts/ipc";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@pokebots/contracts/team-protocol";
import { teamCapabilitiesForProtocol } from "@pokebots/contracts/team-protocol/current";
import { TEAM_PROTOCOL_V9 } from "@pokebots/contracts/team-protocol/v9";
import { plugin } from "bun";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const HOST_VERSION = "0.0.0-e2e";
const OWNER = { username: "owner-user", password: "owner-password-123" };
const [folder] = process.argv.slice(2);
if (!folder) throw new Error("Usage: bun scripts/point-and-chat-host.ts <folder>");
const olderProtocol = process.env.OPENBOT_E2E_PROTOCOL ? Number(process.env.OPENBOT_E2E_PROTOCOL) : null;

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");

// The main process imports Electron for its windows and IPC. A host opens no window here.
plugin({
  name: "point-and-chat-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => HOST_VERSION, isPackaged: false, on: () => undefined },
        BrowserWindow: Object.assign(class extends Inert {}, { getAllWindows: () => [] }),
        MessageChannelMain: class extends Inert {},
        Notification: Object.assign(class extends Inert {}, { isSupported: () => false }),
        clipboard: {},
        dialog: {},
        ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: {},
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});
const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");

const unused = () => Effect.die(new Error("Not used by this check."));
const agentBrowser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};
const teamBrowser: TeamApiBrowser = {
  listTabs: () => [],
  getControlState: () => ({ sessions: [] }),
  open: unused,
  activate: unused,
  navigate: unused,
  reload: unused,
  stop: unused,
  setColorScheme: unused,
  takeUserControl: unused,
  startTeach: unused,
  stopTeach: () => [],
  releaseUserControl: () => {},
  releaseUserControlHeldBy: () => {},
  releaseUserControlRefused: () => {},
  close: unused,
  capturePreview: unused,
  setVisible: unused,
  getDisplayState: () => ({ tabs: [], activeTabId: null }),
  loadUrl: unused,
  isPrivate: () => false,
  startView: unused,
  dispatchViewInput: unused,
  copyViewSelection: unused,
  importSignIn: unused,
};

const home = process.env.HOME ?? folder;
const userData = join(folder, "user-data");
const database = new PokebotsDatabase(userData);
const agentStore = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
await runCauseEffect(sidebar.initialize());
await runCauseEffect(team.initialize());
await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
const agents = new AgentService({
  store: agentStore,
  mailbox,
  browser: agentBrowser,
  sidebarLayout: sidebar,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
});
await runCauseEffect(agents.initialize());
const agent = await runCauseEffect(
  agents.createAgent({
    name: "Grace",
    description: "Looks at the screen.",
    avatarSeed: "grace",
    avatarHue: null,
    initialMessage: "Say hello.",
  }),
);
const server = new TeamApiServer({
  store: team,
  agents,
  mailbox,
  browser: teamBrowser,
  sidebarLayout: sidebar,
  appVersion: HOST_VERSION,
  hiddenAgents: agents,
});
const hostPort = await Effect.runPromise(server.start());

type Break = "upload" | "answer";
const taken = { uploads: 0, discards: 0, sends: 0 };
const protocols = new Set<string>();
let next: Break | null = null;
let broken = 0;

function kindOf(request: IncomingMessage): keyof typeof taken | null {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (request.method === "POST" && path === TEAM_API_ROUTES.attachments) return "uploads";
  if (request.method === "DELETE" && path.startsWith(`${TEAM_API_ROUTES.attachments}/`)) return "discards";
  return request.method === "POST" && path === TEAM_API_ROUTES.agent.messages(agent.id) ? "sends" : null;
}

/** The compatibility report of a host whose highest protocol is the older one. */
function older(body: Buffer): Buffer {
  const report = JSON.parse(body.toString("utf8"));
  report.protocol = { minimum: Math.min(report.protocol.minimum, olderProtocol ?? 0), maximum: olderProtocol };
  report.capabilities = teamCapabilitiesForProtocol(olderProtocol);
  return Buffer.from(JSON.stringify(report));
}

const gate = createServer((request: IncomingMessage, response: ServerResponse) => {
  const kind = kindOf(request);
  const protocol = request.headers[TEAM_PROTOCOL_VERSION_HEADER.toLowerCase()];
  if (kind && typeof protocol === "string") protocols.add(protocol);
  if (kind === "uploads" && next === "upload") {
    next = null;
    broken += 1;
    request.resume();
    request.on("end", () =>
      response
        .writeHead(503, { "content-type": "application/json" })
        .end(JSON.stringify({ error: "The server is busy." })),
    );
    return;
  }
  const dropAnswer = kind === "sends" && next === "answer";
  if (dropAnswer) next = null;
  const forwarded = httpRequest(
    { host: "127.0.0.1", port: hostPort, method: request.method, path: request.url, headers: request.headers },
    (answered) => {
      const parts: Buffer[] = [];
      answered.on("data", (part: Buffer) => parts.push(part));
      answered.on("end", () => {
        const status = answered.statusCode ?? 502;
        if (kind && status < 300) taken[kind] += 1;
        if (dropAnswer) {
          broken += 1;
          response.destroy();
          return;
        }
        let body = Buffer.concat(parts);
        const headers = { ...answered.headers };
        if (olderProtocol && request.url === TEAM_API_ROUTES.compatibility && status === 200) {
          body = Buffer.from(older(body));
          headers["content-length"] = String(body.length);
        }
        response.writeHead(status, headers).end(body);
      });
    },
  );
  forwarded.on("error", () => response.destroy());
  request.pipe(forwarded);
});
// The event socket goes straight to the host.
gate.on("upgrade", (request, socket, head) => {
  const upstream = connect(hostPort, "127.0.0.1", () => {
    const headers = Object.entries(request.headers).map(([name, value]) => `${name}: ${String(value)}`);
    upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${headers.join("\r\n")}\r\n\r\n`);
    upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});
await new Promise<void>((done) => gate.listen(0, "127.0.0.1", done));
const address = gate.address();
const port = typeof address === "object" && address ? address.port : 0;

const signIn = await fetch(`http://127.0.0.1:${hostPort}${TEAM_API_ROUTES.auth.login}`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V9),
    [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
    [TEAM_CAPABILITIES_HEADER]: teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9).join(","),
  },
  body: JSON.stringify(OWNER),
});
const session = await signIn.json();
if (typeof session?.sessionToken !== "string") throw new Error(`Sign-in returned ${signIn.status}.`);

const answer = (id: number, value: unknown) =>
  process.stdout.write(`@@${JSON.stringify({ id, ok: true, value: value ?? null })}\n`);

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const command: { id: number; op: string; what?: Break } = JSON.parse(line);
  if (command.op === "break") {
    next = command.what ?? null;
    answer(command.id, null);
    return;
  }
  void runCauseEffect(agents.readConversation(agent.id)).then((conversation) =>
    answer(command.id, {
      ...taken,
      broken,
      protocols: [...protocols],
      messages: conversation.messages.map(({ author, text, attachments }) => ({
        author,
        text,
        attachments: (attachments ?? []).map(({ name, mimeType, size }) => ({ name, mimeType, size })),
      })),
    }),
  );
});
lines.on("close", () => {
  void (async () => {
    gate.closeAllConnections();
    gate.close();
    await Effect.runPromise(server.stop()).catch(() => undefined);
    await runCauseEffect(agents.stop()).catch(() => undefined);
    database.close();
    process.exit(0);
  })();
});
process.stdout.write(
  `@@${JSON.stringify({ id: 0, ok: true, value: { url: `http://127.0.0.1:${port}/`, token: session.sessionToken, agentId: agent.id } })}\n`,
);
