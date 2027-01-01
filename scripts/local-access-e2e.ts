// Checks the local access listener ("Let Bot OS on this computer manage my bots") over real HTTP.
// A real `LocalAccessServer` runs in front of a real `TeamApiServer` with the real `TeamStore`,
// `AgentService`, `AgentImportService`, skill service and instruction files, on a temporary profile. The
// checks cover the request gate, the allowlist, the token on every other door of the Team API, the
// member list, the account changes, the files, the logs and the IPC answers. No provider CLI starts, and
// nothing leaves the computer.
// Run: `bun scripts/local-access-e2e.ts`. Writes .openbot-build/local-access-e2e/report.json.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { Server as HttpServer, request as httpRequest } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type CentralAuthUser, IPC_ENDPOINTS, isLocalAccessStatus } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_V9,
  TEAM_PROTOCOL_VERSION_HEADER,
  teamCapabilitiesForProtocol,
} from "@pokebots/contracts/team-protocol";
import { decodeTeamProtocolSupportExpanded } from "@pokebots/contracts/team-protocol/current";
import { plugin } from "bun";
import { Effect } from "effect";
import { strToU8, zipSync } from "fflate";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const OUT = resolve(import.meta.dirname, "../.openbot-build/local-access-e2e");
const APP_VERSION = "0.0.0-e2e";
/** A skill from GitHub: its list needs no request to the catalog. */
const SKILL_ID = "github:example/skills/e2e-skill@0000000";
const MARKER = "local-access-v1";

const root = await mkdtemp(join(tmpdir(), "pokebots-local-access-"));
const home = join(root, "home");
const userData = join(root, "user-data");
// Before the service modules load: the stores read the home folder.
process.env.HOME = home;
// The IPC check uses the address of the packaged renderer.
delete process.env.ELECTRON_RENDERER_URL;
mkdirSync(home, { recursive: true });

type IpcHandler = (event: { senderFrame: { url: string } }, payload?: unknown) => unknown;
const ipcHandlers = new Map<string, IpcHandler>();
plugin({
  name: "local-access-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => APP_VERSION, isPackaged: false, on: () => undefined },
        BrowserWindow: Object.assign(class extends Inert {}, { getAllWindows: () => [] }),
        MessageChannelMain: class extends Inert {},
        Notification: Object.assign(class extends Inert {}, { isSupported: () => false }),
        clipboard: {},
        desktopCapturer: {},
        dialog: {},
        ipcMain: {
          handle: (channel: string, handler: IpcHandler) => ipcHandlers.set(channel, handler),
          removeHandler: () => undefined,
          on: () => undefined,
        },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: { getAllDisplays: () => [] },
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});

// Everything that the loggers print, for the check that no token is in a log line.
let printed = "";
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  Object.assign(stream, {
    write: (chunk: string | Uint8Array) => {
      printed += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      return write(chunk);
    },
  });
}

const { SIGNED_OUT_CHANNEL_MEMBER_ID } = await import("@pokebots/contracts/ipc");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");
const { createAgentInstructionsFiles } = await import("../src/main/agent-instructions-files");
const { AgentImportService } = await import("../src/main/agent-import-service");
const { localAccessIpcHandlers } = await import("../src/main/ipc/local-access-handlers");
const { createLocalAccessPreferenceStore } = await import("../src/main/local-access");
const { LocalAccessServer } = await import("../src/main/local-access-server");
const { LocalSkillLibrary } = await import("../src/main/local-skill-library");
const { SkillMarketplaceService } = await import("../src/main/skill-marketplace-service");
const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");

interface Check {
  name: string;
  passed: boolean;
  detail?: unknown;
}
const checks: Check[] = [];
function check(name: string, passed: boolean, detail?: unknown): void {
  checks.push({ name, passed, ...(passed ? {} : { detail }) });
  process.stdout.write(`${passed ? "ok  " : "FAIL"} ${name}${passed ? "" : ` ${JSON.stringify(detail)}`}\n`);
}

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

const teamHeaders = {
  [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V9),
  [TEAM_APP_VERSION_HEADER]: APP_VERSION,
  [TEAM_CAPABILITIES_HEADER]: teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9).join(","),
};

interface Answer {
  status: number;
  body: unknown;
  text: string;
  headers: Record<string, string | string[] | undefined>;
}
interface Call {
  method?: string;
  path?: string;
  token?: string | null;
  body?: unknown;
  bytes?: Uint8Array;
  headers?: Record<string, string>;
  host?: string;
}

/** One request with `node:http`, which sends the path and the headers as they are given. */
function send(port: number, input: Call): Promise<Answer> {
  return new Promise((resolveAnswer, reject) => {
    const bytes = input.bytes ?? (input.body === undefined ? undefined : Buffer.from(JSON.stringify(input.body)));
    const request = httpRequest(
      {
        host: input.host ?? "127.0.0.1",
        port,
        method: input.method ?? "GET",
        path: input.path ?? "/v1/identity",
        agent: false,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...teamHeaders,
          ...(input.token ? { Authorization: `Bearer ${input.token}` } : {}),
          ...(bytes ? { "Content-Type": "application/json", "Content-Length": String(bytes.byteLength) } : {}),
          ...input.headers,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body: unknown = null;
          try {
            body = JSON.parse(text);
          } catch {
            // A file or an empty answer.
          }
          resolveAnswer({ status: response.statusCode ?? 0, body, text, headers: response.headers });
        });
      },
    );
    request.on("error", reject);
    request.end(bytes);
  });
}

/** The first line of the answer to raw request lines, or "" when the socket only closes. */
function sendRaw(port: number, lines: string[]): Promise<string> {
  return new Promise((resolveLine) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(`${lines.join("\r\n")}\r\n\r\n`));
    let text = "";
    socket.on("data", (chunk) => {
      text += chunk.toString("utf8");
      if (text.includes("\r\n")) socket.destroy();
    });
    socket.on("error", () => undefined);
    socket.on("close", () => resolveLine(text.split("\r\n", 1)[0] ?? ""));
  });
}

const refusedLine = (line: string) => line === "" || /^HTTP\/1\.1 4\d\d/u.test(line);
const text = (value: unknown, key: string) =>
  isDynamicRecord(value) && typeof value[key] === "string" ? value[key] : "";
const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const summary = ({ status, text: body }: Answer) => ({ status, body: body.slice(0, 300) });

const database = new PokebotsDatabase(userData);
const agentStore = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
let api: InstanceType<typeof TeamApiServer> | null = null;
let access: InstanceType<typeof LocalAccessServer> | null = null;

try {
  await runCauseEffect(sidebar.initialize());
  // The stores only: `AgentService.initialize` would start the provider CLIs, which no check needs.
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(team.initialize());
  const agents = new AgentService({
    store: agentStore,
    mailbox,
    browser: agentBrowser,
    sidebarLayout: sidebar,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    timezone: () => "UTC",
  });
  const agent = await runCauseEffect(
    agentStore.createAgent({
      name: "Local fixture",
      description: "Synthetic agent for the local access check",
      avatarSeed: "local-access",
      avatarHue: null,
    }),
  );
  const skills = new SkillMarketplaceService(
    {
      requestAuthorized: () => Effect.die("Not used."),
      downloadAuthorized: () => Effect.die("Not used."),
      resolveApiUrl: () => "",
    },
    () => agents.listAgents(),
    () => Effect.void,
    new LocalSkillLibrary(join(userData, "local-skills"), () => agents.listAgents()),
  );
  const remote: { agentsOnlyFor?: (memberId: string) => readonly string[] } = {};
  const server = new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: teamBrowser,
    sidebarLayout: sidebar,
    appVersion: APP_VERSION,
    skills,
    admin: { skills, instructions: createAgentInstructionsFiles(agents) },
    agentImport: new AgentImportService(
      agents,
      {
        library: () => skills.requireLocalLibrary(),
        installLocal: (input) => skills.installLocal(input),
      },
      () => ({ id: "local", name: "Local" }),
      () => "UTC",
      join(root, "agent-import-uploads"),
    ),
    remoteComputers: {
      attach: (link) => {
        remote.agentsOnlyFor = link.agentsOnlyFor;
      },
      detach: () => undefined,
      sessionDisconnected: () => undefined,
      setState: () => Effect.void,
      reply: () => false,
    },
  });
  api = server;

  // ---- The switch, its files and its start ----
  const folder = join(userData, "local-access");
  const tokenFile = join(folder, "token");
  const urlFile = join(folder, "url");
  const preferenceFile = join(userData, "pokebots-local-access-v1.json");
  let reached = 0;
  const makeAccess = async (options: { root?: string; available?: boolean; preferenceFile?: string } = {}) => {
    const preference = createLocalAccessPreferenceStore(options.preferenceFile ?? preferenceFile);
    await runCauseEffect(preference.load());
    return new LocalAccessServer({
      root: options.root ?? folder,
      preference,
      available: options.available ?? true,
      serverName: "Pokebots E2E",
      handle: (request, response) => {
        reached += 1;
        return server.handleLocalAccess(request, response);
      },
    });
  };
  // Files that a crash left, also from the middle of a write, and a file that is not ours.
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o755);
  writeFileSync(tokenFile, "stale-token");
  writeFileSync(urlFile, "http://127.0.0.1:9");
  writeFileSync(join(folder, "token.00000000-0000-4000-8000-000000000000.tmp"), "stale-token");
  writeFileSync(join(folder, "notes.txt"), "not ours");
  let local = await makeAccess();
  access = local;
  await Effect.runPromise(local.clean());
  check("the files of a crash go at the start, and other files stay", readdirSync(folder).join() === "notes.txt", {
    files: readdirSync(folder),
  });
  await Effect.runPromise(local.activate());
  check("the switch is off by default and nothing listens", local.status().state === "off" && !existsSync(urlFile), {
    status: local.status(),
  });

  // The switch goes on through the IPC handler, as the renderer does it.
  const register = localAccessIpcHandlers({ localAccess: local }).localAccess;
  register.get(IPC_ENDPOINTS.localAccess.get.channel);
  register.setEnabled(IPC_ENDPOINTS.localAccess.setEnabled.channel);
  const invoke = async (channel: string, payload: unknown, url: string) => {
    const handler = ipcHandlers.get(channel);
    assert.ok(handler, `No handler for ${channel}.`);
    return await handler({ senderFrame: { url } }, payload);
  };
  const ipcAnswers: unknown[] = [];
  const trustedUrl = "openbot-app://app/index.html";
  ipcAnswers.push(await invoke(IPC_ENDPOINTS.localAccess.setEnabled.channel, true, trustedUrl));
  ipcAnswers.push(await invoke(IPC_ENDPOINTS.localAccess.get.channel, undefined, trustedUrl));
  const token = readFileSync(tokenFile, "utf8");
  const url = readFileSync(urlFile, "utf8");
  const port = Number(new URL(url).port);
  check("the switch starts the listener and writes both files", local.status().state === "on" && token.length === 43, {
    status: local.status(),
  });
  check("the url file has exactly the address", url === `http://127.0.0.1:${port}`, url);
  const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
  check(
    "the folder is 0700, also when it was there before, and the files are 0600",
    mode(folder) === "700" && mode(tokenFile) === "600" && mode(urlFile) === "600",
    [mode(folder), mode(tokenFile), mode(urlFile)],
  );
  const foreignIpc = await invoke(IPC_ENDPOINTS.localAccess.setEnabled.channel, false, "https://example.com/").then(
    () => "answered",
    () => "refused",
  );
  const badPayload = await invoke(IPC_ENDPOINTS.localAccess.setEnabled.channel, "false", trustedUrl).then(
    () => "answered",
    () => "refused",
  );
  check(
    "IPC refuses an untrusted sender and a payload that is not a boolean",
    foreignIpc === "refused" && badPayload === "refused" && local.status().state === "on",
    [foreignIpc, badPayload],
  );
  check(
    "the IPC answers hold only the switch and its state",
    ipcAnswers.every(isLocalAccessStatus) &&
      !JSON.stringify(ipcAnswers).includes(token) &&
      !JSON.stringify(ipcAnswers).includes(String(port)) &&
      !isLocalAccessStatus({ available: true, enabled: true, state: "on", token }),
    ipcAnswers,
  );

  // ---- Signed out: the store is not configured and the Team API is not started ----
  check("the team store is not configured", !team.configured && server.port === null);
  const identity = await send(port, { token });
  const serverId = text(identity.body, "serverId");
  check(
    "identity answers the local server, with no public key",
    identity.status === 200 &&
      /^local-[0-9a-f-]{36}$/u.test(serverId) &&
      JSON.stringify(identity.body) === JSON.stringify({ serverId, serverName: "Pokebots E2E", local: true }),
    summary(identity),
  );
  for (const protocol of [1, 7, 8, 9, 10]) {
    const answer = await send(port, {
      token,
      path: "/v1/compatibility",
      headers: { [TEAM_PROTOCOL_VERSION_HEADER]: String(protocol) },
    });
    const names = answer.status === 200 ? decodeTeamProtocolSupportExpanded(answer.body).capabilities : [];
    check(
      `compatibility of protocol ${protocol} is readable by a released client and has the marker`,
      names.includes(MARKER),
      { status: answer.status, count: names.length },
    );
    if (protocol === 9)
      check(
        "the protocol 9 answer still has every capability that the allowed routes need",
        [
          "routines-once-v1",
          "agent-import-v1",
          "agent-instructions-v1",
          "skills-admin-v1",
          "workspace-directory-v1",
        ].every((name) => names.includes(name)),
        names.length,
      );
  }

  const a = `/v1/agents/${agent.id}`;
  const refusedPatches = [
    '{"title":"x"}',
    '{"provider":"claude"}',
    '{"name":"x","model":"gpt-6-luna"}',
    '{"avatarSeed":"x"}',
    '{"notifications":false}',
    '{"constructor":1}',
    '{"name":"x","__proto__":{"role":"owner"}}',
    '["name"]',
    '{"name":',
    "",
  ];
  /** Every allowed route, once, with a real effect. Runs signed out, signed in and after a restart. */
  async function useAllowedRoutes(label: string, port: number, token: string): Promise<void> {
    const call = (method: string, path: string, body?: unknown) =>
      send(port, { method, path, token, ...(body === undefined ? {} : { body }) });
    const ok = (name: string, answer: Answer, extra = true) =>
      check(`${label}: ${name}`, answer.status >= 200 && answer.status < 300 && extra, summary(answer));
    const listed = await call("GET", "/v1/agents");
    ok(
      "lists the agents",
      listed,
      items(listed.body).some((item) => text(item, "id") === agent.id),
    );
    const renamed = await call("PATCH", a, { name: `Name ${label}`, description: `Text ${label}` });
    ok("changes the name and the description", renamed, text(renamed.body, "name") === `Name ${label}`);
    for (const body of refusedPatches) {
      const refused = await send(port, { method: "PATCH", path: a, token, bytes: Buffer.from(body) });
      check(`${label}: PATCH with the body '${body}' is 400`, refused.status === 400, summary(refused));
    }
    const large = await send(port, { method: "PATCH", path: a, token, bytes: Buffer.alloc(1024 * 1024 + 1, 32) });
    check(`${label}: PATCH with a body over 1 MiB is 413`, large.status === 413, summary(large));
    const stored = agents.listAgents().find((item) => item.id === agent.id);
    check(
      `${label}: a refused PATCH changed nothing`,
      stored?.name === `Name ${label}` && stored.title === agent.title,
      {
        name: stored?.name,
        title: stored?.title,
      },
    );

    const memory = await call("POST", `${a}/memories`, { text: `Memory ${label}` });
    ok("adds a memory", memory);
    const memoryPath = `${a}/memories/${text(memory.body, "id")}`;
    ok("changes a memory", await call("PATCH", memoryPath, { text: `Changed ${label}` }));
    const memories = await call("GET", `${a}/memories`);
    ok("lists the memories", memories, memories.text.includes(`Changed ${label}`));
    ok("removes a memory", await call("DELETE", memoryPath));

    const routineInput = {
      name: `Routine ${label}`,
      instruction: "Say hello.",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    };
    const routine = await call("POST", `${a}/routines`, routineInput);
    ok("adds a routine", routine);
    const routinePath = `${a}/routines/${text(routine.body, "id")}`;
    ok("changes a routine", await call("PATCH", routinePath, { ...routineInput, name: `Later ${label}` }));
    const routines = await call("GET", `${a}/routines`);
    ok("lists the routines", routines, routines.text.includes(`Later ${label}`));
    ok("removes a routine", await call("DELETE", routinePath));
    const owner = { kind: "agent", id: agent.id };
    const onceInput = { ...routineInput, owner, schedule: { kind: "once", date: "2099-01-01", time: "09:00" } };
    const once = await call("POST", "/v1/routines-once/create", onceInput);
    ok("adds a one-time routine", once);
    const onceId = isDynamicRecord(once.body) ? text(once.body.routine, "id") : "";
    const onceUpdate = { ...onceInput, id: onceId, name: `Once ${label}` };
    ok("changes a one-time routine", await call("POST", "/v1/routines-once/update", onceUpdate));
    const onceList = await call("POST", "/v1/routines-once/list", { owner });
    ok("lists the one-time routines", onceList, onceList.text.includes(`Once ${label}`));
    const channelOwner = await call("POST", "/v1/routines-once/list", { owner: { kind: "channel", id: "channel-1" } });
    check(`${label}: the routines of a channel are refused`, channelOwner.status === 400, summary(channelOwner));

    ok("reads the conversation", await call("GET", `${a}/conversation-page?limit=10`));
    const saved = await call("POST", "/v1/admin/agents/instructions", { agentId: agent.id });
    ok("reads the instructions", saved);
    ok(
      "saves the instructions",
      await call("POST", "/v1/admin/agents/instructions/save", {
        agentId: agent.id,
        text: `# ${label}\n`,
        expected: text(saved.body, "text"),
      }),
    );
    const directory = await call("POST", "/v1/workspace-directory", { agentId: agent.id, path: "." });
    ok("lists the workspace", directory);
    writeFileSync(join(stored?.workspacePath ?? home, "note.txt"), label);
    const file = await call("GET", `/v1/workspace-files?botId=${agent.id}&path=note.txt`);
    ok("reads a workspace file", file, file.text === label);
    const workspace = stored?.workspacePath ?? home;
    const skillFile = "---\nname: e2e-skill\ndescription: A skill for the check.\n---\nSay hello.\n";
    const skillFolders = [".agents", ".claude"].map((folder) => join(workspace, folder, "skills", "e2e-skill"));
    for (const skillFolder of skillFolders) {
      mkdirSync(skillFolder, { recursive: true });
      writeFileSync(join(skillFolder, "SKILL.md"), skillFile);
    }
    mkdirSync(join(workspace, ".openbot"), { recursive: true });
    const digest = createHash("sha256").update(skillFile).digest("hex");
    const lockEntry = {
      skillId: SKILL_ID,
      slug: "e2e-skill",
      name: "E2E skill",
      version: 1,
      bundleSha256: digest,
      receiptId: "e2e-receipt",
      files: { "SKILL.md": digest },
    };
    writeFileSync(
      join(workspace, ".openbot", "skills-lock.json"),
      JSON.stringify({ version: 1, skills: { [SKILL_ID]: lockEntry } }),
    );
    const listedSkills = await call("POST", "/v1/admin/skills/list", { agentId: agent.id });
    ok("lists the skills", listedSkills, listedSkills.text.includes("E2E skill"));
    const uninstall = await call("POST", "/v1/admin/skills/uninstall", {
      agentId: agent.id,
      skillId: SKILL_ID,
      removeModified: false,
    });
    ok("removes a skill from the disk", uninstall, !skillFolders.some((path) => existsSync(path)));
    const exported = zipSync({
      "export/openbot-import.json": strToU8(
        JSON.stringify({
          format: "openbot-agent-import",
          version: 1,
          source: { app: "bot-os", exportedAt: "2026-11-09T10:00:00Z" },
          agents: [
            {
              key: "one",
              name: `Import ${label}`,
              title: "",
              description: "Imported.",
              avatar: null,
              skills: [],
              routines: [],
              memories: ["A memory."],
              files: null,
            },
          ],
        }),
      ),
    });
    const staged = await send(port, { method: "POST", path: "/v1/agent-import/stage", token, bytes: exported });
    ok("stages an agent import", staged);
    const applied = await call("POST", "/v1/agent-import/apply", {
      token: text(staged.body, "token"),
      keys: ["one"],
      channelKeys: [],
      timezone: "UTC",
    });
    ok(
      "applies an agent import",
      applied,
      agents.listAgents().some((item) => item.name === `Import ${label}`),
    );
  }
  await useAllowedRoutes("signed out", port, token);

  // ---- Less than an admin: files stay in the workspace, and an import changes nothing that is shared ----
  const agentAccess = agents.listAgents().find((item) => item.id === agent.id)?.access;
  const workspace = agent.workspacePath;
  const outsideFolder = join(root, "outside");
  const outsideFile = join(outsideFolder, "secret.txt");
  mkdirSync(outsideFolder);
  writeFileSync(outsideFile, "outside");
  symlinkSync(outsideFile, join(workspace, "link.txt"));
  symlinkSync(outsideFolder, join(workspace, "link-folder"));
  check("the agent of the file checks has full access", agentAccess !== "workspace", agentAccess);
  const readFile = (path: string) =>
    send(port, { token, path: `/v1/workspace-files?botId=${agent.id}&path=${encodeURIComponent(path)}` });
  for (const path of [
    outsideFile,
    tokenFile,
    "/etc/hostname",
    `file://${outsideFile}`,
    "../../../../../../../etc/hostname",
    "link.txt",
    "link-folder/secret.txt",
    "~/.profile",
  ]) {
    const answer = await readFile(path);
    check(`the file ${path.replace(root, "<root>")} outside the workspace is refused`, answer.status === 404, {
      ...summary(answer),
    });
  }
  check("a file in the workspace is still readable", (await readFile(join(workspace, "note.txt"))).status === 200);
  const listFolder = (path: string) =>
    send(port, { method: "POST", path: "/v1/workspace-directory", token, body: { agentId: agent.id, path } });
  for (const path of ["/etc", "..", "link-folder", folder, outsideFolder, "~"]) {
    const answer = await listFolder(path);
    check(`the folder ${path.replace(root, "<root>")} outside the workspace is refused`, answer.status === 404, {
      ...summary(answer),
    });
  }
  const listing = await listFolder(".");
  check(
    "the list of the workspace leaves out the links that go outside",
    listing.status === 200 && listing.text.includes("note.txt") && !listing.text.includes('"link'),
    summary(listing),
  );

  const exportOf = (skill: string, withChannel: boolean) =>
    zipSync({
      "export/openbot-import.json": strToU8(
        JSON.stringify({
          format: "openbot-agent-import",
          version: 1,
          source: { app: "bot-os", exportedAt: "2026-11-09T10:00:00Z" },
          agents: [
            {
              key: "one",
              name: "Import with a skill",
              title: "",
              description: "Imported.",
              avatar: null,
              skills: ["agents/one/skills/shared-skill"],
              routines: [],
              memories: [],
              files: null,
            },
          ],
          ...(withChannel
            ? {
                channels: [
                  {
                    key: "room",
                    name: "Imported channel",
                    members: ["one"],
                    routines: [
                      {
                        name: "Active routine",
                        instruction: "Say hello.",
                        active: true,
                        timezone: "UTC",
                        schedule: { kind: "daily", time: "09:00" },
                      },
                    ],
                    memories: [],
                  },
                ],
              }
            : {}),
        }),
      ),
      "export/agents/one/skills/shared-skill/SKILL.md": strToU8(
        `---\nname: shared-skill\ndescription: A shared skill.\n---\n${skill}\n`,
      ),
    });
  const stageImport = async (bytes: Uint8Array) =>
    text((await send(port, { method: "POST", path: "/v1/agent-import/stage", token, bytes })).body, "token");
  const applyImport = (staged: string, channelKeys: unknown) =>
    send(port, {
      method: "POST",
      path: "/v1/agent-import/apply",
      token,
      body: { token: staged, keys: ["one"], channelKeys, timezone: "UTC" },
    });
  const agentCount = agents.listAgents().length;
  const channelCount = agents.channels.store.list(SIGNED_OUT_CHANNEL_MEMBER_ID).length;
  const withChannel = await stageImport(exportOf("First text.", true));
  for (const channelKeys of [["room"], ["missing"], "room", null, { length: 0 }]) {
    const answer = await applyImport(withChannel, channelKeys);
    check(`an import with channelKeys ${JSON.stringify(channelKeys)} is 400`, answer.status === 400, summary(answer));
  }
  check("a refused import made no agent", agents.listAgents().length === agentCount);
  const library = () => runCauseEffect(skills.requireLocalLibrary().list());
  const firstImport = await applyImport(withChannel, []);
  const firstLibrary = (await library()).map((skill) => `${skill.slug}:${skill.version}`);
  check(
    "an import of the agents only makes no channel, and saves its new skill",
    firstImport.status === 200 &&
      agents.channels.store.list(SIGNED_OUT_CHANNEL_MEMBER_ID).length === channelCount &&
      firstLibrary.join() === "shared-skill:1",
    [summary(firstImport), firstLibrary],
  );
  const secondImport = await applyImport(await stageImport(exportOf("Changed text.", false)), []);
  const librarySkills = await library();
  check(
    "an import does not change a skill that the library already has, and says so",
    secondImport.status === 200 &&
      agents.listAgents().length === agentCount + 2 &&
      librarySkills.map((skill) => `${skill.slug}:${skill.version}`).join() === "shared-skill:1" &&
      !JSON.stringify(librarySkills).includes("Changed text.") &&
      isDynamicRecord(secondImport.body) &&
      items(secondImport.body.warnings).length > 0,
    [summary(secondImport), librarySkills.map((skill) => skill.version)],
  );

  // ---- The request gate ----
  const status = async (input: Call) => (await send(port, input)).status;
  const before = reached;
  const wrong = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
  const badTokens: [string, Record<string, string>][] = [
    ["no Authorization header", {}],
    ["a wrong token of the right length", { Authorization: `Bearer ${wrong}` }],
    ["a short token", { Authorization: `Bearer ${token.slice(0, 20)}` }],
    ["the token with one more character", { Authorization: `Bearer ${token}A` }],
    ["an empty token", { Authorization: "Bearer " }],
    ["the token with another scheme", { Authorization: `Basic ${token}` }],
    ["the bare token", { Authorization: token }],
    ["a stale token", { Authorization: "Bearer stale-token" }],
  ];
  for (const [name, headers] of badTokens)
    for (const path of ["/v1/agents", "/v1/identity", "/v1/compatibility", "/v1/team/members"]) {
      const answer = await status({ path, headers });
      check(`${name} is refused on ${path}`, answer === 401, answer);
    }
  check("a token in the query is refused", (await status({ path: `/v1/agents?token=${token}` })) === 401);
  for (const origin of ["null", "http://127.0.0.1", `http://127.0.0.1:${port}`, "https://example.com", ""]) {
    const answer = await send(port, { token, path: "/v1/agents", headers: { Origin: origin } });
    check(`the Origin "${origin}" is refused with a right token, and gets no CORS header`, answer.status === 403, {
      ...summary(answer),
    });
    if (Object.keys(answer.headers).some((name) => name.startsWith("access-control")))
      check("no CORS header", false, answer.headers);
  }
  const preflight = await send(port, {
    method: "OPTIONS",
    path: "/v1/agents",
    headers: { Origin: "https://example.com", "Access-Control-Request-Method": "GET" },
  });
  check("a CORS preflight is refused", preflight.status === 403, summary(preflight));
  for (const host of [
    `localhost:${port}`,
    "127.0.0.1",
    `127.0.0.1:${port + 1}`,
    `127.0.0.2:${port}`,
    `[::1]:${port}`,
    "attacker.example",
    `attacker.example:${port}`,
    `127.0.0.1.attacker.example:${port}`,
  ]) {
    const answer = await status({ token, path: "/v1/agents", headers: { Host: host } });
    check(`the Host "${host}" is refused with a right token`, answer === 403, answer);
  }
  const authorization = `Authorization: Bearer ${token}`;
  const noHost = await sendRaw(port, ["GET /v1/agents HTTP/1.1", authorization]);
  const noHostOld = await sendRaw(port, ["GET /v1/agents HTTP/1.0", authorization]);
  check("a missing Host is refused", refusedLine(noHost) && /^(?:|HTTP\/1\.\d 4\d\d.*)$/u.test(noHostOld), [
    noHost,
    noHostOld,
  ]);
  for (const path of ["/v1/events", "/v1/agents", "/", "/v1/remote-desktop"]) {
    const line = await sendRaw(port, [
      `GET ${path} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`,
      authorization,
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
    ]);
    check(`a WebSocket upgrade on ${path} is refused with a right token`, refusedLine(line), line);
  }

  // ---- The allowlist ----
  const refusedRoutes: [string, string][] = [
    ["GET", "/"],
    ["GET", "/v1/me"],
    ["GET", "/v1/events"],
    ["GET", "/v1/team/members"],
    ["PATCH", "/v1/team/members/owner"],
    ["GET", "/v1/team/invites"],
    ["POST", "/v1/team/invites"],
    ["GET", "/v1/team/sessions"],
    ["GET", "/v1/team/presence"],
    ["POST", "/v1/join"],
    ["POST", "/v1/join/account"],
    ["POST", "/v1/invitations/preview"],
    ["POST", "/v1/auth/login"],
    ["POST", "/v1/auth/account"],
    ["POST", "/v1/auth/password"],
    ["POST", "/v1/vault/list"],
    ["POST", "/v1/admin/mcp-servers/list"],
    ["GET", "/v1/mcp-servers"],
    ["POST", "/v1/browser/open"],
    ["GET", "/v1/browser/tabs"],
    ["GET", "/v1/shared-files"],
    ["POST", "/v1/attachments"],
    ["GET", "/v1/remote-screen/"],
    ["POST", "/v1/agents"],
    ["DELETE", a],
    ["GET", a],
    ["PUT", a],
    ["HEAD", "/v1/agents"],
    ["POST", `${a}/messages`],
    ["POST", `${a}/duplicate`],
    ["GET", `${a}/conversation`],
    ["POST", `${a}/conversation/read`],
    ["POST", `${a}/routines/one/test`],
    ["GET", `${a}/routines/one/runs`],
    ["GET", `${a}/memories/one`],
    ["POST", "/v1/agent-import/discard"],
    ["POST", "/v1/admin/skills/install"],
    ["POST", "/v1/admin/skills/set-enabled"],
    ["GET", "/v1/admin/skills/list"],
    ["POST", "/v1/runner/pair"],
  ];
  const variants: [string, string][] = [
    ["GET", "/v1/team%2Fmembers"],
    ["GET", "/v1/%74eam/members"],
    ["GET", "/v1/agents/../team/members"],
    ["GET", "/v1/agents/%2e%2e/team/members"],
    ["GET", "/v1/agents/%2E%2E/%2E%2E/v1/me"],
    ["GET", "/v1/agents\\..\\team\\members"],
    ["GET", "/v1/%61gents"],
    ["GET", "/v1/agents/"],
    ["GET", "//v1/agents"],
    ["GET", "/v1//agents"],
    ["GET", "/V1/agents"],
    ["GET", "/v1/agents;x=1"],
    ["GET", "/v1/agents%00"],
    ["GET", "/v1/agents%3Fx"],
    ["GET", "/\\evil/v1/agents"],
    ["GET", "/v1/x/../agents"],
    ["GET", "/v1/./agents"],
    ["GET", "/v1/agents#x"],
    ["GET", "/v1/agents?x#y"],
    ["DELETE", `${a}/memories/%2e%2e`],
    ["DELETE", `${a}/memories/..`],
    ["DELETE", `${a}/memories/x%2f..%2f..`],
    ["PATCH", `/v1/agents/${encodeURIComponent(`${agent.id}/memories/x`)}`],
    ["PATCH", `/v1/agents/%${agent.id.charCodeAt(0).toString(16)}${agent.id.slice(1)}`],
    ["PATCH", `${a}%2Fduplicate`],
    ["POST", `${a}/routines/..%2fmessages`],
    ["POST", "/v1/routines-once/../auth/login"],
    ["GET", `http://127.0.0.1:${port}/v1/agents`],
    ["GET", "http://attacker.example/v1/agents"],
    ["GET", "//attacker.example/v1/agents"],
    ["GET", "//["],
  ];
  for (const [method, path] of [...refusedRoutes, ...variants]) {
    const answer = await send(port, { method, path, token, ...(method === "GET" ? {} : { body: {} }) }).catch(
      (error: unknown) => ({ status: 0, body: null, text: String(error), headers: {} }),
    );
    // 0 and 400: the client or the HTTP parser refused the target before the listener saw it.
    check(`${method} ${path} is refused`, [404, 400, 0].includes(answer.status), summary(answer));
  }
  check("no refused request reached the Team API", reached === before, { before, reached });

  // ---- A remote address. The listener binds loopback, so the bind is opened for this one start ----
  const outside = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && !entry.internal && entry.family === "IPv4")?.address;
  if (outside) {
    const listen = HttpServer.prototype.listen;
    const other = await makeAccess({
      root: join(root, "open-bind"),
      preferenceFile: join(root, "open-bind.json"),
    });
    const openListen = function (this: HttpServer, port: number, _address: string, done: () => void) {
      return listen.call(this, { port, host: "0.0.0.0" }, done);
    };
    Object.assign(HttpServer.prototype, { listen: openListen });
    await Effect.runPromise(other.activate());
    await runCauseEffect(other.setEnabled(true)).finally(() => {
      Object.assign(HttpServer.prototype, { listen });
    });
    const openToken = readFileSync(join(root, "open-bind", "token"), "utf8");
    const openPort = Number(new URL(readFileSync(join(root, "open-bind", "url"), "utf8")).port);
    const inside = await send(openPort, { token: openToken });
    const remote = await send(openPort, { token: openToken, host: outside });
    check("a remote address is refused with a right token and Host", inside.status === 200 && remote.status === 403, [
      summary(inside),
      summary(remote),
    ]);
    const otherId = text(inside.body, "serverId");
    check("another profile has another server id", otherId !== serverId && otherId.startsWith("local-"), otherId);
    await Effect.runPromise(other.stop());
  } else check("this machine has an address that is not loopback", false, "The remote address check needs one.");

  // ---- The token on every other door of the Team API, before and after an account ----
  const account = (id: string): CentralAuthUser => ({
    id,
    email: `${id}@example.com`,
    name: id,
    avatarUrl: null,
  });
  await runCauseEffect(team.activateAccount(account("first")));
  await runCauseEffect(team.configureWithAccount("E2E Host", account("first")));
  const teamPort = await Effect.runPromise(server.start());
  async function otherDoors(label: string): Promise<void> {
    const loopback = await send(teamPort, {
      token,
      path: "/v1/agents",
      headers: { Host: `127.0.0.1:${teamPort}` },
    });
    check(`${label}: the token is refused on the Team API port`, loopback.status === 401, summary(loopback));
    const internal = await server.dispatchInternalRequest({
      method: "GET",
      path: "/v1/agents",
      headers: { ...teamHeaders, Authorization: `Bearer ${token}` },
    });
    check(`${label}: the token is refused by dispatchInternalRequest`, internal.status === 401, internal.status);
    const upgrade = await sendRaw(teamPort, [
      "GET /v1/events HTTP/1.1",
      `Host: 127.0.0.1:${teamPort}`,
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
      `Sec-WebSocket-Protocol: ${TEAM_PROTOCOL_V1_WEBSOCKET}, openbot-token.${token}`,
      `Authorization: Bearer ${token}`,
    ]);
    check(`${label}: the token opens no WebSocket on the Team API`, refusedLine(upgrade), upgrade);
    check(
      `${label}: the team store knows neither the token nor the principal`,
      team.authenticate(token) === null &&
        team.authenticateSession(token) === null &&
        team.authenticate("") === null &&
        team.authenticate("local-access") === null &&
        team.getMember("local-access") === null,
    );
  }
  await otherDoors("signed in");
  const ordinary = await send(teamPort, { path: "/v1/compatibility", headers: { Host: `127.0.0.1:${teamPort}` } });
  check("the Team API does not offer the marker", ordinary.status === 200 && !ordinary.text.includes(MARKER));

  // ---- Members, seats and the account directory ----
  const firstId = team.getIdentity()?.serverId ?? "";
  const ownerId = team.getOwnerMemberId() ?? "";
  const memberState = () => ({
    ids: team.listMembers().map((member) => `${member.id}:${member.role}:${member.disabled}`),
    alone: remote.agentsOnlyFor?.(ownerId).length ?? 0,
    storedFile: readFileSync(join(userData, "openbot-team-server-v2.json"), "utf8").includes("local-access"),
  });
  const ownerSession = await runCauseEffect(team.loginWithAccount(account("first")));
  const asOwner = await send(teamPort, {
    path: `/v1/workspace-files?botId=${agent.id}&path=${encodeURIComponent(outsideFile)}`,
    token: ownerSession.sessionToken,
    headers: { Host: `127.0.0.1:${teamPort}` },
  });
  check("the owner still reads a file outside the workspace on the Team API", asOwner.text === "outside", {
    ...summary(asOwner),
  });
  const membersOn = memberState();
  await useAllowedRoutes("signed in", port, token);
  const afterUse = memberState();
  const total = agents.listAgents().length;
  check(
    "the member list has only the owner, the owner stays the only member, and the team store does not name the principal",
    membersOn.ids.length === 1 &&
      afterUse.ids.join() === membersOn.ids.join() &&
      afterUse.alone === total &&
      !afterUse.storedFile,
    { membersOn, afterUse, total },
  );
  const directoryMember = (membershipId: string, role: "owner" | "member") => ({
    membershipId,
    email: role === "owner" ? "first@example.com" : "second@example.com",
    name: role,
    avatarUrl: null,
    role,
    status: "active" as const,
    createdAt: Date.now(),
  });
  await runCauseEffect(
    team.syncRemoteDirectory(firstId, [directoryMember(ownerId, "owner"), directoryMember("local-access", "member")]),
  );
  check("the account directory sync still runs and closes nothing for the listener", (await status({ token })) === 200);

  // A real member and a remote session with the reserved id: they keep their own role.
  const imposter = team.openRemoteSession({
    sessionId: "imposter-session",
    membershipId: "local-access",
    userId: "second",
    role: "member",
  });
  const asImposter = (method: string, path: string, body?: unknown) =>
    send(teamPort, {
      method,
      path,
      token: imposter.sessionToken,
      headers: { Host: `127.0.0.1:${teamPort}` },
      ...(body === undefined ? {} : { body }),
    });
  const imposterAdmin = [
    await asImposter("POST", "/v1/admin/agents/instructions", { agentId: agent.id }),
    await asImposter("POST", "/v1/admin/skills/list", { agentId: agent.id }),
    await asImposter("GET", "/v1/team/invites"),
  ];
  check(
    "a member with the id of the principal gets no admin route",
    imposterAdmin.every((answer) => answer.status === 403),
    imposterAdmin.map(summary),
  );
  const imposterLocal = await send(port, { token: imposter.sessionToken, path: "/v1/agents" });
  check("a real Team API session is refused on the listener", imposterLocal.status === 401, summary(imposterLocal));
  const withImposter = await send(port, {
    token,
    path: "/v1/admin/agents/instructions",
    method: "POST",
    body: { agentId: agent.id },
  });
  check("the principal stays an admin beside that member", withImposter.status === 200, summary(withImposter));
  await runCauseEffect(team.syncRemoteDirectory(firstId, [directoryMember(ownerId, "owner")]));
  check(
    "the sync disables that member, the owner is alone again, and the principal still works",
    (remote.agentsOnlyFor?.(ownerId).length ?? 0) === agents.listAgents().length &&
      (await status({ token, path: "/v1/agents" })) === 200,
    memberState(),
  );

  // ---- Sign-out and another account, with no restart of the listener ----
  await Effect.runPromise(server.stop());
  await runCauseEffect(team.deactivate());
  const signedOut = await send(port, { token });
  check(
    "sign-out keeps the listener, the token and the server id",
    text(signedOut.body, "serverId") === serverId && (await status({ token, path: "/v1/agents" })) === 200,
    summary(signedOut),
  );
  await runCauseEffect(team.activateAccount(account("second")));
  await runCauseEffect(team.configureWithAccount("Second Host", account("second")));
  await Effect.runPromise(server.start());
  {
    const nextPort = server.port ?? 0;
    const answer = await send(nextPort, { token, path: "/v1/agents", headers: { Host: `127.0.0.1:${nextPort}` } });
    const own = await send(port, { token });
    check(
      "after a change of account the token still opens the listener only, with the same server id",
      answer.status === 401 &&
        text(own.body, "serverId") === serverId &&
        (await status({ token, path: "/v1/agents" })) === 200,
      [summary(answer), summary(own)],
    );
  }

  // ---- Off, on again, a restart and the quit ----
  const portClosed = (closed: number) =>
    send(closed, { token }).then(
      () => false,
      () => true,
    );
  await invoke(IPC_ENDPOINTS.localAccess.setEnabled.channel, false, trustedUrl);
  check(
    "off removes both files and closes the port",
    readdirSync(folder).join() === "notes.txt" && (await portClosed(port)) && local.status().state === "off",
    readdirSync(folder),
  );
  await runCauseEffect(local.setEnabled(true));
  const read = () => ({
    token: readFileSync(tokenFile, "utf8"),
    port: Number(new URL(readFileSync(urlFile, "utf8")).port),
  });
  const second = read();
  const old = await send(second.port, { token });
  const fresh = await send(second.port, { token: second.token });
  check(
    "on again gives a new token, refuses the old one and keeps the server id",
    second.token !== token && old.status === 401 && text(fresh.body, "serverId") === serverId,
    [summary(old), summary(fresh)],
  );
  await Effect.runPromise(local.stop());
  check("the quit removes both files", readdirSync(folder).join() === "notes.txt" && (await portClosed(second.port)));
  await runCauseEffect(local.setEnabled(true));
  check("nothing starts after the quit", !existsSync(urlFile));

  writeFileSync(tokenFile, second.token);
  writeFileSync(urlFile, `http://127.0.0.1:${second.port}`);
  local = await makeAccess();
  access = local;
  await Effect.runPromise(local.clean());
  check(
    "after a crash the next start removes the files, and says that it is starting",
    !existsSync(tokenFile) && local.status().state === "starting",
    local.status(),
  );
  await Effect.runPromise(local.activate());
  const third = read();
  const restarted = await send(third.port, { token: third.token });
  const stale = await send(third.port, { token: second.token });
  check(
    "a restart starts the saved switch with a new token and the same server id",
    restarted.status === 200 && text(restarted.body, "serverId") === serverId && stale.status === 401,
    [summary(restarted), summary(stale)],
  );
  await useAllowedRoutes("after a restart", third.port, third.token);
  // Many changes at once end in the last state, with files that agree.
  await Promise.all([false, true, false, true, false, true].map((on) => runCauseEffect(local.setEnabled(on))));
  const last = read();
  check("quick changes end with files that match the listener", (await send(last.port, last)).status === 200);
  await Effect.runPromise(local.stop());

  // ---- Links that somebody put there, a folder that cannot be made, and a server ----
  const trap = join(root, "trap");
  mkdirSync(trap);
  writeFileSync(join(trap, "token"), "somebody's file");
  const linked = join(root, "linked");
  symlinkSync(trap, linked);
  const atLink = await makeAccess({ root: linked, preferenceFile: join(root, "linked.json") });
  await Effect.runPromise(atLink.clean());
  await Effect.runPromise(atLink.activate());
  const linkedStatus = await runCauseEffect(atLink.setEnabled(true));
  check(
    "a link in the place of the folder is not followed: nothing starts, and the state says so",
    linkedStatus.state === "failed" &&
      linkedStatus.enabled &&
      readdirSync(trap).join() === "token" &&
      readFileSync(join(trap, "token"), "utf8") === "somebody's file",
    { linkedStatus, files: readdirSync(trap) },
  );
  rmSync(linked);
  mkdirSync(linked, { mode: 0o700 });
  symlinkSync(join(trap, "token"), join(linked, "token"));
  symlinkSync(join(trap, "url"), join(linked, "url"));
  const retried = await runCauseEffect(atLink.setEnabled(true));
  check(
    "setting the switch again tries again, and links in the place of the files are replaced, not followed",
    retried.state === "on" &&
      lstatSync(join(linked, "token")).isFile() &&
      readFileSync(join(trap, "token"), "utf8") === "somebody's file" &&
      !existsSync(join(trap, "url")),
    retried,
  );
  await Effect.runPromise(atLink.stop());
  const onServer = await makeAccess({ available: false, root: join(root, "server"), preferenceFile });
  await Effect.runPromise(onServer.activate());
  const serverStatus = await runCauseEffect(onServer.setEnabled(true));
  check(
    "a server does not offer the switch and never listens, also with a saved switch",
    !serverStatus.available && serverStatus.state === "off" && !existsSync(join(root, "server")),
    serverStatus,
  );
  const damaged = join(root, "damaged.json");
  writeFileSync(damaged, JSON.stringify({ version: 1, enabled: true, serverId: "local-access" }));
  const fromDamaged = await makeAccess({ root: join(root, "damaged"), preferenceFile: damaged });
  check("a damaged setting reads as off", !fromDamaged.status().enabled, fromDamaged.status());

  const tokens = [token, second.token, third.token, last.token];
  check(
    "no token is in the log lines",
    tokens.every((value) => !printed.includes(value)) && printed.includes("The local access server listens"),
  );
  const saved = readFileSync(preferenceFile, "utf8");
  check(
    "no token is in the saved setting",
    tokens.every((value) => !saved.includes(value)),
    Object.keys(JSON.parse(saved)),
  );
} finally {
  if (access) await Effect.runPromise(access.stop());
  if (api) await Effect.runPromise(api.stop()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  const failed = checks.filter((item) => !item.passed);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, "report.json"),
    `${JSON.stringify(
      {
        passed: checks.length > 0 && failed.length === 0,
        unverified: [
          "The Electron runtime: the check runs the same classes under Bun.",
          "The WebRTC gateway. It calls dispatchInternalRequest, which this check calls directly.",
          "The file modes on Windows, where the folder has the access list of the profile.",
        ],
        checks,
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(`\n${checks.length - failed.length} of ${checks.length} checks passed.\n`);
  if (failed.length > 0) process.exitCode = 1;
}
process.exit(process.exitCode ?? 0);
