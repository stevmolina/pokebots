// Electron side of `scripts/linux-quick-chat-e2e.ts`. It runs the real Quick Chat of the app: the window
// controller, the settings and the global shortcut, the window of `main-window.ts`, the IPC handlers, the
// preload and the built page. This process plays the main renderer: it publishes the agents and the chat,
// and it streams an answer to each message. The picks are examples: the screen picker is not part of it.
//
// With `OPENBOT_E2E_SERVER=1` it plays another app: a window with a text field that counts its clicks, and
// that can take a global shortcut. That app also runs Quick Chat as a server does, so no bar may open.
//
// It reads one JSON command for each line of stdin and writes one answer line, `@@{...}`, to stdout.
// The end of stdin quits the app.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import type {
  AgentDockAgent,
  AgentDockChat,
  AgentDockInputRect,
  AgentDockMessage,
  QuickChatPick,
  QuickChatPickError,
  QuickChatPresentation,
} from "@pokebots/contracts/ipc";
import { IPC_ENDPOINTS } from "@pokebots/contracts/ipc";
import { Effect, Schema } from "effect";
import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, screen } from "electron";
import { registerIpcGroup } from "../src/main/ipc/define-ipc-group";
import { quickChatIpcHandlers } from "../src/main/ipc/quick-chat-handlers";
import { aboveAppsWindowKind } from "../src/main/linux-wayland-output";
import { createQuickChatWindow, loadQuickChatRenderer } from "../src/main/main-window";
import { QUICK_CHAT_PREFERENCE_FILE, QuickChatPreferenceStore } from "../src/main/quick-chat-preference";
import { QuickChatSettingsService } from "../src/main/quick-chat-settings";
import { QuickChatShortcut } from "../src/main/quick-chat-shortcut";
import { QuickChatFailed, type QuickChatSendAction, QuickChatWindowController } from "../src/main/quick-chat-window";
import type { ScreenPickerPort } from "../src/main/screen-picker/screen-picker-port";

// A closed output must not stop the test app with an error dialog.
process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);

const OTHER_APP = process.env.OPENBOT_E2E_SERVER === "1";
// The bundle is `out/linux-quick-chat-e2e/harness.cjs`: the window loads `out/preload/index.cjs`.
const RENDERER_ROOT = resolve(__dirname, "..", "renderer");
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
/** The time between two parts of a streamed answer. */
const STREAM_STEP_MS = 160;
const ANSWER =
  "The build broke in the last merge. The lockfile and `package.json` do not agree on one version, so the install step stops.\n\n" +
  "1. Run `bun install` on the branch.\n2. Commit the new lockfile.\n3. Start the checks again.\n\n" +
  "I can do all three now. Do you want me to open a pull request?";

function agent(id: string, name: string, title: string, color: AgentDockAgent["avatarColor"]): AgentDockAgent {
  return {
    id,
    name,
    title,
    description: "",
    avatarSeed: id,
    avatarHue: null,
    avatarColor: color,
    avatarUrl: null,
  };
}

const AGENTS = [
  agent("agent-1", "Ada", "Engineer", "#4f7cff"),
  agent("agent-2", "Grace", "Research", "#2f9e6e"),
  agent("agent-3", "Linus", "Release notes", "#d97a2b"),
  agent("agent-4", "Margaret", "Support", "#8a63d2"),
];

const chats = new Map<string, AgentDockChat>(
  AGENTS.map(({ id }) => [
    id,
    {
      seat: { kind: "agent", id },
      messages: [],
      working: false,
      wait: null,
      approval: null,
      prompt: null,
      takeover: null,
      usageLimit: null,
    },
  ]),
);
let agentId = "agent-1";
let failSends = false;

const sent: { agentId: string; text: string; pickIds: string[] }[] = [];
const actions: string[] = [];
const regions: { at: number; rects: AgentDockInputRect[] }[] = [];
const rendererErrors: string[] = [];
/** What the main renderer heard about the bar. */
const visibility: unknown[] = [];
let signedIn = true;
const unhandled = new Set<string>();

/** Serves the built renderer as the development server does, so the trusted-origin check applies. */
function serveRenderer(): Promise<string> {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    const file = resolve(RENDERER_ROOT, `.${path}`);
    if (!file.startsWith(RENDERER_ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(response);
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      done(`http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`);
    }),
  );
}

let mainWindow: BrowserWindow | null = null;
let controller: QuickChatWindowController;
let settings: QuickChatSettingsService;

function quickChatWindow(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows().find((window) => window !== mainWindow && !window.isDestroyed());
}

function publish(): void {
  if (!signedIn) {
    controller.publish(null);
    return;
  }
  const presentation: QuickChatPresentation = {
    serverId: "local",
    agents: AGENTS,
    agentId,
    chat: chats.get(agentId) ?? null,
  };
  controller.publish(presentation);
}

function changeChat(id: string, change: (chat: AgentDockChat) => Partial<AgentDockChat>): void {
  const current = chats.get(id);
  if (!current) return;
  chats.set(id, { ...current, ...change(current) });
  publish();
}

function message(id: string, author: AgentDockMessage["author"], senderAgentId: string | null, body: string) {
  return { id, author, senderAgentId, senderMember: null, kind: "text" as const, body, attachments: [] };
}

/** The host shows the message of the user, then the agent works, then its answer grows word by word. */
function answerMessage(action: QuickChatSendAction): void {
  const id = action.agentId;
  setTimeout(() => {
    changeChat(id, ({ messages }) => ({
      messages: [...messages, message(action.clientMessageId, "you", null, action.text)],
      working: true,
    }));
  }, 150);
  const words = ANSWER.split(" ");
  let shown = 0;
  setTimeout(() => {
    const timer = setInterval(() => {
      shown = Math.min(words.length, shown + 2);
      const answered = message(`${action.clientMessageId}-answer`, "agent", id, words.slice(0, shown).join(" "));
      changeChat(id, ({ messages }) => ({
        messages: [...messages.filter((item) => item.id !== answered.id), answered],
        working: shown < words.length,
      }));
      if (shown === words.length) clearInterval(timer);
    }, STREAM_STEP_MS);
  }, 1_200);
}

/** A picker with example picks, so the page shows its chips. It takes no picture of the screen. */
class ExamplePicker implements ScreenPickerPort {
  readonly support = "ready";
  picking = false;
  picks: QuickChatPick[] = [];
  pickError: QuickChatPickError | null = null;
  #listener: () => void = () => undefined;
  readonly permissions = () => ({ screen: true, accessibility: true });
  change(next: { picks?: QuickChatPick[]; pickError?: QuickChatPickError | null; picking?: boolean }): void {
    Object.assign(this, next);
    this.#listener();
  }
  readonly start = () => this.change({ picking: true });
  readonly stop = () => this.change({ picking: false });
  readonly remove = (id: string) => this.change({ picks: this.picks.filter((pick) => pick.id !== id) });
  readonly openPermission = () => undefined;
  readonly connect = () => undefined;
  readonly clearError = () => this.change({ pickError: null });
  readonly onChange = (listener: () => void) => {
    this.#listener = listener;
    return () => undefined;
  };
}
const picker = new ExamplePicker();

function examplePreview(from: string, to: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='80' height='52'><defs><linearGradient id='g' x2='1' y2='1'><stop stop-color='${from}'/><stop offset='1' stop-color='${to}'/></linearGradient></defs><rect width='80' height='52' fill='url(#g)'/><rect x='8' y='10' width='44' height='5' rx='2' fill='white' opacity='.8'/><rect x='8' y='22' width='60' height='4' rx='2' fill='white' opacity='.5'/><rect x='8' y='32' width='52' height='4' rx='2' fill='white' opacity='.5'/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

const PICKS: QuickChatPick[] = [
  {
    id: "pick-1",
    kind: "item",
    appName: "Notes",
    title: "Release checklist",
    iconUrl: null,
    previewUrl: examplePreview("#5e81ac", "#88c0d0"),
    pending: false,
    includes: { windowTitle: true, page: false, selectedText: true },
  },
  {
    id: "pick-2",
    kind: "region",
    appName: "Terminal",
    title: null,
    iconUrl: null,
    previewUrl: null,
    pending: true,
    includes: { windowTitle: false, page: false, selectedText: false },
  },
];

const CommandSchema = Schema.Union([
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("window") }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literals(["stats", "close-window", "sign-in"]) }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("sign-out") }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("prefer"),
    enabled: Schema.Boolean,
    shortcut: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("take-shortcut"), shortcut: Schema.String }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("theme"), theme: Schema.Literals(["light", "dark"]) }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("fail-sends"), on: Schema.Boolean }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("picks"),
    show: Schema.Literals(["none", "examples", "permission-screen"]),
  }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("eval"),
    target: Schema.Literals(["bar", "main"]),
    js: Schema.String,
  }),
]);
type Command = typeof CommandSchema.Type;
const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(CommandSchema));

/** Answers one command of the driver. */
async function run(command: Command): Promise<void> {
  switch (command.op) {
    case "window": {
      const window = quickChatWindow();
      return answer(
        command.id,
        window && {
          bounds: window.getBounds(),
          xid: window.getNativeWindowHandle().readUInt32LE(0),
          visible: window.isVisible(),
          focused: window.isFocused(),
        },
      );
    }
    case "eval": {
      const window = command.target === "bar" ? quickChatWindow() : mainWindow;
      if (!window) throw new Error(`No ${command.target} window.`);
      return answer(command.id, await window.webContents.executeJavaScript(command.js, true));
    }
    case "prefer":
      return answer(
        command.id,
        await Effect.runPromise(
          settings.setPreference({ enabled: command.enabled, shortcut: command.shortcut, pointOnOpen: false }),
        ),
      );
    case "take-shortcut":
      return answer(
        command.id,
        globalShortcut.register(command.shortcut, () => undefined),
      );
    case "theme":
      nativeTheme.themeSource = command.theme;
      return answer(command.id, null);
    case "fail-sends":
      failSends = command.on;
      return answer(command.id, null);
    case "picks":
      picker.change({
        picks: command.show === "examples" ? PICKS : [],
        pickError: command.show === "permission-screen" ? "permission-screen" : null,
      });
      return answer(command.id, null);
    case "close-window":
      // What Alt+F4 does.
      quickChatWindow()?.close();
      return answer(command.id, null);
    case "sign-out":
      signedIn = false;
      publish();
      return answer(command.id, null);
    case "sign-in":
      signedIn = true;
      publish();
      return answer(command.id, null);
    case "stats":
      return answer(command.id, {
        visibility,
        published: controller.presentation !== null,
        open: controller.state.open,
        openCount: controller.state.openCount,
        agentId,
        sent,
        actions,
        regions,
        rendererErrors,
        unhandled: [...unhandled],
        settings: settings.current(),
      });
  }
}

function answer(id: number, value: unknown): void {
  process.stdout.write(`@@${JSON.stringify({ id, ok: true, value: value ?? null })}\n`);
}

// No top-level await: Electron does not get ready until the main module has run to its end.
void app
  .whenReady()
  .then(start)
  .catch((cause: unknown) => {
    process.stdout.write(`@@failed ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}\n`);
    app.exit(1);
  });

async function start(): Promise<void> {
  process.env.ELECTRON_RENDERER_URL = await serveRenderer();
  // The page also reads the language: the answer that a fresh profile gets. Other calls fail, and the
  // report lists them.
  ipcMain.handle(IPC_ENDPOINTS.app.getAppLanguagePreference.channel, () => ({ language: "en" }));
  await openMainWindow();
  const contents = mainWindow?.webContents;
  if (contents) {
    const deliver = contents.send.bind(contents);
    contents.send = (channel, ...args: unknown[]) => {
      if (channel === IPC_ENDPOINTS.quickChat.shown.channel && args[0] !== visibility.at(-1)) visibility.push(args[0]);
      deliver(channel, ...args);
    };
  }

  controller = new QuickChatWindowController({
    windowKind: aboveAppsWindowKind(OTHER_APP),
    createWindow: (bounds) => {
      const window = createQuickChatWindow(bounds);
      window.webContents.on("console-message", (details) => {
        if (details.level === "error") rendererErrors.push(details.message);
        const missing = /No handler registered for '([^']+)'/u.exec(details.message);
        if (missing?.[1]) unhandled.add(missing[1]);
      });
      return window;
    },
    loadWindow: loadQuickChatRenderer,
    screen,
    getMainWindow: () => mainWindow,
    ensureMainWindow: () =>
      mainWindow ? Promise.resolve(mainWindow) : Promise.reject(new Error("There is no main window.")),
    presentMainWindow: () => undefined,
    picker,
    pointOnOpen: () => false,
    prewarmDelayMs: 0,
    sendMessage: (action) =>
      Effect.suspend(() => {
        if (failSends) return new QuickChatFailed({ cause: new Error("The agent is not available.") });
        sent.push({ agentId: action.agentId, text: action.text, pickIds: [...action.pickIds] });
        answerMessage(action);
        return Effect.void;
      }),
  });
  settings = new QuickChatSettingsService({
    store: new QuickChatPreferenceStore(join(app.getPath("userData"), QUICK_CHAT_PREFERENCE_FILE), process.platform),
    window: controller,
    shortcut: new QuickChatShortcut(globalShortcut, () => controller.toggle()),
    picker,
  });
  await Effect.runPromise(settings.load());
  settings.start();
  const handlers = quickChatIpcHandlers({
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
        actions.push(action.type);
        // The main renderer does this one: it makes the agent the last used one and publishes its chat.
        if (action.type === "select-agent") {
          agentId = action.agentId;
          setTimeout(publish, 60);
        }
        return controller.performAction(action);
      },
      setInteractive: (input) => controller.setInteractive(input),
      setInputRegion: (rects) => {
        regions.push({ at: Date.now(), rects });
        controller.setInputRegion(rects);
      },
      open: (input) => controller.open(input),
    },
    quickChatSettings: settings,
    settingsRendererIds: () => controller.mainRendererIds,
  });
  registerIpcGroup("quickChat", handlers.quickChat);
  publish();

  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    const command = decodeCommand(line);
    run(command).catch((error: unknown) => {
      const text = error instanceof Error ? error.message : String(error);
      process.stdout.write(`@@${JSON.stringify({ id: command.id, ok: false, error: text })}\n`);
    });
  });
  lines.on("close", () => {
    settings.destroy();
    app.quit();
  });
  process.stdout.write("@@ready\n");
}

/** The main window of Pokebots stays hidden. The window of the other app fills the screen. */
async function openMainWindow(): Promise<void> {
  mainWindow = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, show: false });
  if (!OTHER_APP) {
    await mainWindow.loadURL("data:text/html,<title>Main</title>");
    return;
  }
  await mainWindow.loadURL(
    `data:text/html,${encodeURIComponent(
      "<style>:root{color-scheme:light dark}body{margin:0;height:100vh;overflow:hidden;font:15px/1.6 sans-serif;color:light-dark(#2e3440,#d8dee9);background:light-dark(#f4f5f7,#1f232b)}" +
        "main{max-width:900px;margin:60px auto}h1{font-size:30px}textarea{box-sizing:border-box;width:100%;height:90px;font:inherit;padding:10px;color:inherit;background:light-dark(#fff,#2b303b);border:1px solid light-dark(#c9ced8,#454c5c)}</style>" +
        `<body><main><h1>Release notes</h1><textarea></textarea>${"<p>The next release has a faster start, a smaller download and a new way to ask an agent for help. Read the full list before you update the server, and make sure that each member has the new version.</p>".repeat(8)}</main>` +
        "<script>window.clicks=[];addEventListener('mousedown',e=>clicks.push([e.screenX,e.screenY]))</script></body>",
    )}`,
  );
  mainWindow.show();
}
