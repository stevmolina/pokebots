// Electron side of `scripts/linux-point-and-chat-e2e.ts`. It runs the whole path of a picked part in the
// main process of the app: the Quick Chat window, its settings and shortcut, the screen picker with its
// overlays, the sender with its drafts, the real `AgentService` as this computer, and the real
// `RemoteServerManager` for the joined servers of `OPENBOT_E2E_SERVERS`. The pages and the preload are the
// built ones. This process plays only the main renderer: it publishes the agents and their chats.
//
// It reads one JSON command for each line of stdin and writes one answer line, `@@{...}`, to stdout.
// The end of stdin quits the app.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  AGENT_PROVIDERS,
  type AgentDockMessage,
  type ConversationMessage,
  IPC_ENDPOINTS,
  LOCAL_SERVER_ID,
} from "@pokebots/contracts/ipc";
import { Effect, Schema } from "effect";
import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, screen } from "electron";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { performDynamicIslandCriticalAction } from "../src/main/dynamic-island-actions";
import { registerIpcGroup } from "../src/main/ipc/define-ipc-group";
import { quickChatIpcHandlers } from "../src/main/ipc/quick-chat-handlers";
import { screenPickerIpcHandlers } from "../src/main/ipc/screen-picker-handlers";
import { aboveAppsWindowKind } from "../src/main/linux-wayland-output";
import { createQuickChatWindow, loadQuickChatRenderer } from "../src/main/main-window";
import { quickChatDrafts } from "../src/main/quick-chat-drafts";
import { QUICK_CHAT_PREFERENCE_FILE, QuickChatPreferenceStore } from "../src/main/quick-chat-preference";
import { QuickChatSender } from "../src/main/quick-chat-sender";
import { QuickChatSettingsService } from "../src/main/quick-chat-settings";
import { QuickChatShortcut } from "../src/main/quick-chat-shortcut";
import { QuickChatWindowController } from "../src/main/quick-chat-window";
import { decodeQueuedMessageReceipt } from "../src/main/remote-agent-decoding";
import { decodeVoid } from "../src/main/remote-host-decoding";
import { RemoteServerManager } from "../src/main/remote-server-manager";
import { createScreenPicker } from "../src/main/screen-picker/create-screen-picker";
import type { ScreenPickerController } from "../src/main/screen-picker/screen-picker-controller";
import { serveBuiltRenderer } from "./serve-built-renderer";

// A closed output must not stop the test app with an error dialog.
process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);

/** The time between two reads of a chat, which the main renderer gets as events. */
const CHAT_READ_MS = 200;

const decodeServers = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        url: Schema.String,
        token: Schema.String,
        agentId: Schema.String,
      }),
    ),
  ),
);
const joined = decodeServers(process.env.OPENBOT_E2E_SERVERS ?? "[]");

const CommandSchema = Schema.Union([
  Schema.Struct({ id: Schema.Number, op: Schema.Literals(["stats", "windows"]) }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("prefer"), pointOnOpen: Schema.Boolean }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("theme"), theme: Schema.Literals(["light", "dark"]) }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("server"), serverId: Schema.String }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("open"), point: Schema.Boolean }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("eval"),
    target: Schema.Literals(["bar", "overlay"]),
    js: Schema.String,
  }),
]);
type Command = typeof CommandSchema.Type;
const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(CommandSchema));

const rendererErrors: string[] = [];
const unhandled = new Set<string>();
let bar: BrowserWindow | null = null;
let agents: AgentService;
let remoteServers: RemoteServerManager;
let picker: ScreenPickerController;
let controller: QuickChatWindowController;
let settings: QuickChatSettingsService;
const localAgentIds: string[] = [];
let serverId: string = LOCAL_SERVER_ID;
let agentId = "";

// No top-level await: Electron does not get ready until the main module has run to its end.
void app
  .whenReady()
  .then(start)
  .catch((cause: unknown) => {
    process.stdout.write(`@@failed ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}\n`);
    app.exit(1);
  });
app.on("window-all-closed", () => undefined);

async function start(): Promise<void> {
  process.env.ELECTRON_RENDERER_URL = await serveBuiltRenderer();
  ipcMain.handle(IPC_ENDPOINTS.app.getAppLanguagePreference.channel, () => ({ language: "en" }));
  const mainWindow = new BrowserWindow({ show: false });
  await mainWindow.loadURL("data:text/html,<title>Main</title>");
  const database = await startAgents();
  await startRemoteServers();

  picker = createScreenPicker({
    windowKind: aboveAppsWindowKind(false),
    ownTargetWindows: () => [mainWindow],
    screenName: () => "Screen",
  });
  const sender = new QuickChatSender({
    takePicks: (pickIds) => picker.takePicks(pickIds),
    ...quickChatDrafts(() => ({ agents, remoteServers })),
    send: (message) =>
      performDynamicIslandCriticalAction(
        { type: "send-message", ...message },
        agents,
        remoteServers,
        { decodeVoid, decodeQueuedMessageReceipt },
        () => undefined,
      ),
  });
  const preference = new QuickChatPreferenceStore(
    join(app.getPath("userData"), QUICK_CHAT_PREFERENCE_FILE),
    process.platform,
  );
  controller = new QuickChatWindowController({
    windowKind: aboveAppsWindowKind(false),
    createWindow: (bounds) => {
      bar = createQuickChatWindow(bounds);
      return bar;
    },
    loadWindow: loadQuickChatRenderer,
    screen,
    getMainWindow: () => mainWindow,
    ensureMainWindow: () => Promise.resolve(mainWindow),
    presentMainWindow: () => undefined,
    picker,
    pointOnOpen: () => preference.get().pointOnOpen,
    prewarmDelayMs: 0,
    sendMessage: sender.send,
    onClose: () => sender.giveUp(),
  });
  settings = new QuickChatSettingsService({
    store: preference,
    window: controller,
    shortcut: new QuickChatShortcut(globalShortcut, () => controller.toggle()),
    picker,
  });
  await runCauseEffect(settings.load());
  settings.start();
  registerIpcGroup("screenPicker", screenPickerIpcHandlers({ screenPicker: picker }).screenPicker);
  registerIpcGroup(
    "quickChat",
    quickChatIpcHandlers({
      quickChat: {
        get mainRendererIds() {
          return controller.mainRendererIds;
        },
        get quickChatRendererIds() {
          return controller.quickChatRendererIds;
        },
        get presentation() {
          return controller.presentation;
        },
        get state() {
          return controller.state;
        },
        publish: (presentation) => controller.publish(presentation),
        performAction: (action) => {
          // The main renderer does this one: it makes the agent the last used one and publishes its chat.
          if (action.type === "select-agent") {
            agentId = action.agentId;
            void publish();
          }
          return controller.performAction(action);
        },
        setInteractive: (input) => controller.setInteractive(input),
        setInputRegion: (rects) => controller.setInputRegion(rects),
        open: (input) => controller.open(input),
      },
      quickChatSettings: settings,
      settingsRendererIds: () => controller.mainRendererIds,
    }).quickChat,
  );
  await publish();
  const timer = setInterval(() => void publish(), CHAT_READ_MS);

  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    const command = decodeCommand(line);
    run(command).catch((error: unknown) => {
      const text = error instanceof Error ? error.message : String(error);
      process.stdout.write(`@@${JSON.stringify({ id: command.id, ok: false, error: text })}
`);
    });
  });
  lines.on("close", () => {
    clearInterval(timer);
    settings.destroy();
    picker.destroy();
    void Promise.allSettled([runCauseEffect(remoteServers.stop()), Effect.runPromise(agents.stop())]).then(() => {
      database.close();
      app.quit();
    });
  });
  process.stdout.write("@@ready\n");
}

app.on("browser-window-created", (_event, window) => {
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") rendererErrors.push(details.message);
    const missing = /No handler registered for '([^']+)'/u.exec(details.message);
    if (missing?.[1]) unhandled.add(missing[1]);
  });
});

/** This computer: the agent service with its stores on the profile of the test, and a fake provider. */
async function startAgents(): Promise<PokebotsDatabase> {
  const userData = app.getPath("userData");
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, process.env.HOME ?? userData, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  await runCauseEffect(sidebarLayout.initialize());
  agents = new AgentService({
    store,
    mailbox,
    browser: noBrowser(),
    sidebarLayout,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    timezone: () => "UTC",
  });
  await runCauseEffect(agents.initialize());
  for (const { name, avatarColor } of [
    { name: "Ada", avatarColor: "#e0457b" },
    { name: "Linus", avatarColor: "#2f9e6e" },
  ] as const) {
    const { id } = await runCauseEffect(
      agents.createAgent({
        name,
        description: "",
        avatarSeed: `avatar-${name.toLowerCase()}`,
        avatarHue: null,
        initialMessage: "Say hello.",
      }),
    );
    await runCauseEffect(agents.updateAgent({ agentId: id, avatarColor }));
    localAgentIds.push(id);
  }
  agentId = localAgentIds[0] ?? "";
  return database;
}

async function startRemoteServers(): Promise<void> {
  const path = join(app.getPath("userData"), "remote-servers.json");
  writeFileSync(
    path,
    JSON.stringify({
      version: 3,
      activeServerId: LOCAL_SERVER_ID,
      servers: joined.map(({ id, name, url, token }) => ({
        id,
        name,
        apiUrl: url,
        fingerprint: "",
        username: "owner-user",
        encryptedToken: Buffer.from(token).toString("base64"),
        remoteDesktopAvailable: false,
        role: "owner",
      })),
      hiddenHostIds: [],
      mutedServerIds: [],
      serverNotifications: {},
      browserEgressServerIds: [],
      remoteComputerServerIds: [],
      remoteTerminalServerIds: [],
      sessionRunnerServerIds: [],
    }),
  );
  remoteServers = new RemoteServerManager(
    path,
    { encrypt: (value) => Buffer.from(value), decrypt: (value) => value.toString() },
    {
      createTeamAuthTicket: () => Effect.die(new Error("Not used by this check.")),
      getEmail: () => "owner@example.invalid",
    },
    { appVersion: "0.0.0-e2e", accountReady: Effect.never },
  );
  await runCauseEffect(remoteServers.initialize());
}

function dockMessage(message: ConversationMessage): AgentDockMessage[] {
  if (message.author !== "user" && message.author !== "assistant") return [];
  return [
    {
      id: message.id,
      author: message.author === "user" ? "you" : "agent",
      senderAgentId: null,
      senderMember: null,
      kind: "text",
      body: message.text,
      attachments: [],
    },
  ];
}

async function readChat() {
  if (serverId === LOCAL_SERVER_ID) return runCauseEffect(agents.readConversation(agentId));
  return runCauseEffect(remoteServers.readAgentConversationPage(agentId, { type: "latest" }, 50, serverId));
}

/** What the main renderer gives the bar: the agents of the server on screen, and the chat of one. */
async function publish(): Promise<void> {
  const [server, agent] = [serverId, agentId];
  const chat = await readChat().catch((cause: unknown) => {
    process.stderr.write(`No chat: ${String(cause)}\n`);
    return null;
  });
  if (server !== serverId || agent !== agentId) return;
  controller.publish({
    serverId,
    agents:
      serverId === LOCAL_SERVER_ID
        ? agents.listAgents().map((summary) => ({
            id: summary.id,
            name: summary.name,
            title: summary.title,
            description: "",
            avatarSeed: summary.avatarSeed,
            avatarHue: summary.avatarHue,
            avatarColor: summary.avatarColor ?? null,
            avatarUrl: null,
          }))
        : [
            {
              id: agentId,
              name: "Grace",
              title: "",
              description: "",
              avatarSeed: "grace",
              avatarHue: null,
              avatarColor: "#4f7cff",
              avatarUrl: null,
            },
          ],
    agentId,
    chat: chat && {
      seat: { kind: "agent", id: agentId },
      messages: chat.messages.flatMap(dockMessage),
      working: chat.activeTurnId !== null,
      wait: null,
      approval: null,
      prompt: null,
      takeover: null,
      usageLimit: null,
    },
  });
}

/** Answers one command of the driver. */
async function run(command: Command): Promise<void> {
  switch (command.op) {
    case "prefer":
      return answer(
        command.id,
        await runCauseEffect(
          settings.setPreference({ enabled: true, shortcut: "Control+Shift+K", pointOnOpen: command.pointOnOpen }),
        ),
      );
    case "theme":
      nativeTheme.themeSource = command.theme;
      return answer(command.id, null);
    case "server": {
      serverId = command.serverId;
      agentId = joined.find(({ id }) => id === serverId)?.agentId ?? localAgentIds[0] ?? "";
      await publish();
      return answer(command.id, null);
    }
    case "open":
      controller.open({ point: command.point });
      return answer(command.id, null);
    case "eval": {
      const window = command.target === "bar" ? bar : overlays().find((overlay) => overlay.isVisible());
      if (!window) throw new Error(`No ${command.target} window.`);
      return answer(command.id, await window.webContents.executeJavaScript(command.js, true));
    }
    case "windows":
      return answer(command.id, {
        bar: bar && {
          bounds: bar.getBounds(),
          visible: bar.isVisible(),
          focused: bar.isFocused(),
        },
        overlays: overlays().filter((overlay) => overlay.isVisible()).length,
      });
    case "stats": {
      const local = await runCauseEffect(agents.readConversation(localAgentIds[0] ?? ""));
      const second = await runCauseEffect(agents.readConversation(localAgentIds[1] ?? ""));
      return answer(command.id, {
        open: controller.state.open,
        agentId,
        picking: picker.picking,
        pickError: picker.pickError,
        picks: picker.picks,
        settings: settings.current(),
        messages: [...local.messages, ...second.messages].map(({ author, text, attachments }) => ({
          author,
          text,
          attachments: (attachments ?? []).map(({ name, mimeType, size }) => ({ name, mimeType, size })),
        })),
        working: local.activeTurnId !== null || second.activeTurnId !== null,
        rendererErrors,
        unhandled: [...unhandled],
      });
    }
  }
}

function answer(id: number, value: unknown): void {
  process.stdout.write(`@@${JSON.stringify({ id, ok: true, value: value ?? null })}\n`);
}

function overlays(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) => window !== bar && !window.isDestroyed() && window.webContents.getURL().includes("screen-picker"),
  );
}

function noBrowser(): AgentBrowserHost {
  const unused = () => Effect.die(new Error("Not used by this check."));
  return {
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
}
