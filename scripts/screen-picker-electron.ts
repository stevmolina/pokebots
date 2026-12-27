// Electron side of `scripts/linux-screen-picker-e2e.ts` and `scripts/mac-screen-picker-smoke.ts`. It runs
// the real screen picker of the app: the controller, the finder, the overlays of `main-window.ts`, the IPC handlers, the preload and the built
// overlay page. This process plays Quick Chat: its small red window is the bar above the overlays.
//
// `OPENBOT_SMOKE_POINTER` is for the Mac smoke. `synthetic`: the `pointer` command gives the input straight
// to the overlay page, and the picker reads that point and not the one of the user's mouse. No click can
// then come to another app. `real`: the command moves the mouse of the user.
//
// It reads one JSON command for each line of stdin and writes one answer line, `@@{...}`, to stdout.
// The end of stdin quits the app.
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { IPC_ENDPOINTS } from "@pokebots/contracts/ipc";
import { Effect, Schema } from "effect";
import { app, BrowserWindow, ipcMain, nativeImage, screen } from "electron";
import type Koffi from "koffi";
import { registerIpcGroup } from "../src/main/ipc/define-ipc-group";
import { screenPickerIpcHandlers } from "../src/main/ipc/screen-picker-handlers";
import { aboveAppsWindowKind } from "../src/main/linux-wayland-output";
import { createAgentDockWindow } from "../src/main/main-window";
import { createScreenPicker } from "../src/main/screen-picker/create-screen-picker";
import { serveBuiltRenderer } from "./serve-built-renderer";

// A closed output must not stop the test app with an error dialog.
process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);

const COLOR = "#e0457b";
const rendererErrors: string[] = [];
let dismissals = 0;
let changes = 0;
let startedAt = 0;
/** From `start` to the first overlay on the screen. */
let shownAfterMs: number | null = null;
/** The point of the `synthetic` pointer. */
let pointer: { x: number; y: number } | null = null;
let bar: BrowserWindow | null = null;
let picker: ReturnType<typeof createScreenPicker>;

const PointSchema = Schema.Struct({ x: Schema.Number, y: Schema.Number });
const CommandSchema = Schema.Union([
  Schema.Struct({ id: Schema.Number, op: Schema.Literals(["start", "stop", "clear", "state", "overlays", "bar"]) }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("remove"), pickId: Schema.String }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("take"), pickIds: Schema.Array(Schema.String) }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("pointer"),
    type: Schema.Literals(["move", "down", "up"]),
    button: Schema.Literals(["left", "right"]),
    x: Schema.Number,
    y: Schema.Number,
  }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("eval"), js: Schema.String, at: Schema.optional(PointSchema) }),
]);
type Command = typeof CommandSchema.Type;
const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(CommandSchema));

function overlays(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => window !== bar && !window.isDestroyed());
}

function overlayAt({ x, y }: { x: number; y: number }): BrowserWindow | undefined {
  return overlays().find((window) => {
    const bounds = window.getBounds();
    return (
      window.isVisible() &&
      x >= bounds.x &&
      x < bounds.x + bounds.width &&
      y >= bounds.y &&
      y < bounds.y + bounds.height
    );
  });
}

/** The colors of a picture by their share, most first. */
function colorsOf(png: Uint8Array): { color: string; share: number }[] {
  const pixels = nativeImage.createFromBuffer(Buffer.from(png)).toBitmap();
  const counts = new Map<string, number>();
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const [blue = 0, green = 0, red = 0] = pixels.subarray(index, index + 3);
    const color = `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  const total = pixels.length / 4;
  return [...counts]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 12)
    .map(([color, count]) => ({ color, share: count / total }));
}

/** Answers one command of the driver. */
async function run(command: Command): Promise<void> {
  const { id } = command;
  switch (command.op) {
    case "start":
      startedAt = performance.now();
      shownAfterMs = null;
      picker.start(COLOR);
      return answer(id, null);
    case "stop":
      picker.stop();
      return answer(id, null);
    case "clear":
      picker.clear();
      return answer(id, null);
    case "remove":
      picker.remove(command.pickId);
      return answer(id, null);
    case "state":
      return answer(id, {
        picking: picker.picking,
        support: picker.support,
        permissions: picker.permissions(),
        picks: picker.picks,
        pickError: picker.pickError,
        dismissals,
        changes,
        rendererErrors,
        shownAfterMs,
      });
    case "take":
      return answer(
        id,
        (await Effect.runPromise(picker.takePicks(command.pickIds))).map(({ png, ...pick }) => ({
          ...pick,
          colors: colorsOf(png),
          png: Buffer.from(png).toString("base64"),
        })),
      );
    case "overlays":
      return answer(
        id,
        overlays().map((window) => ({
          bounds: window.getBounds(),
          visible: window.isVisible(),
          focusable: window.isFocusable(),
          xid: window.getNativeWindowHandle().readUInt32LE(0),
        })),
      );
    case "bar":
      return answer(
        id,
        bar && {
          bounds: bar.getBounds(),
          xid: bar.getNativeWindowHandle().readUInt32LE(0),
          clicks: await bar.webContents.executeJavaScript("clicks", true),
        },
      );
    case "pointer":
      await point(command);
      return answer(id, null);
    case "eval": {
      const overlay = command.at ? overlayAt(command.at) : overlays()[0];
      if (!overlay) throw new Error("No overlay.");
      return answer(id, await overlay.webContents.executeJavaScript(command.js, true));
    }
  }
}

const POINTER_EVENTS = { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" } as const;
let pressed: "left" | "right" | null = null;
let postMouse: ReturnType<typeof macMouse> | null = null;

/** Refuses a point that no overlay covers, because a real click there would come to another app. */
async function point({ type, button, x, y }: Extract<Command, { op: "pointer" }>): Promise<void> {
  const real = process.env.OPENBOT_SMOKE_POINTER === "real";
  const overlay = overlayAt({ x, y });
  // A press can close the overlays. The mouse of the user must not keep a button down after it.
  if (!overlay && !(real && type === "up" && pressed)) throw new Error("No overlay covers the point.");
  if (type === "down") pressed = button;
  if (real || !overlay) {
    postMouse ??= macMouse();
    postMouse(type, pressed, { x, y });
  } else {
    pointer = { x, y };
    const bounds = overlay.getBounds();
    const { debugger: devTools } = overlay.webContents;
    if (!devTools.isAttached()) devTools.attach();
    // `sendInputEvent` does nothing in a window with no focus.
    await devTools.sendCommand("Input.dispatchMouseEvent", {
      type: POINTER_EVENTS[type],
      x: x - bounds.x,
      y: y - bounds.y,
      button: pressed ?? "none",
      buttons: type === "up" || !pressed ? 0 : pressed === "left" ? 1 : 2,
      clickCount: type === "move" ? 0 : 1,
    });
  }
  if (type === "up") pressed = null;
}

/** Quartz events: CGEventType is 1 and 2 for the left button, 3 and 4 for the right one, 5 for a move. */
function macMouse() {
  const koffi: typeof Koffi = createRequire(__filename)("koffi");
  const graphics = koffi.load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices");
  const location = koffi.struct({ x: "double", y: "double" });
  const create = graphics.func("CGEventCreateMouseEvent", "void *", ["void *", "uint32_t", location, "uint32_t"]);
  const post = graphics.func("void CGEventPost(uint32_t tap, void *event)");
  const release = graphics.func("void CFRelease(void *value)");
  return (type: "move" | "down" | "up", button: "left" | "right" | null, at: { x: number; y: number }) => {
    const right = button === "right";
    const dragged = right ? 7 : 6;
    const kind = type === "move" ? (button ? dragged : 5) : (type === "down" ? 1 : 2) + (right ? 2 : 0);
    const event = create(null, kind, at, right ? 1 : 0);
    if (!event) throw new Error("macOS made no mouse event.");
    post(0, event);
    release(event);
  };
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

// The overlays go away while the picker is idle, and the bar can be the only window.
app.on("window-all-closed", () => undefined);
app.on("browser-window-created", (_event, window) => {
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") rendererErrors.push(details.message);
  });
  window.on("show", () => {
    if (window !== bar) shownAfterMs ??= performance.now() - startedAt;
  });
});

async function start(): Promise<void> {
  process.env.ELECTRON_RENDERER_URL = await serveBuiltRenderer();
  ipcMain.handle(IPC_ENDPOINTS.app.getAppLanguagePreference.channel, () => ({ language: "en" }));
  if (process.env.OPENBOT_SMOKE_POINTER === "synthetic") {
    screen.getCursorScreenPoint = () => pointer ?? { x: 0, y: 0 };
  }
  const server = process.env.OPENBOT_E2E_SERVER === "1";
  picker = createScreenPicker({
    windowKind: aboveAppsWindowKind(server),
    ownTargetWindows: () => [],
    screenName: () => "Screen",
  });
  picker.onChange(() => {
    changes += 1;
  });
  registerIpcGroup("screenPicker", screenPickerIpcHandlers({ screenPicker: picker }).screenPicker);
  if (!server) await openBar();

  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    const command = decodeCommand(line);
    run(command).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stdout.write(`@@${JSON.stringify({ id: command.id, ok: false, error: message })}
`);
    });
  });
  lines.on("close", () => {
    picker.destroy();
    app.quit();
  });
  process.stdout.write("@@ready\n");
}

/** Red, in the middle near the top, and with a clear margin, as the Quick Chat window has. */
async function openBar(): Promise<void> {
  const { width } = screen.getPrimaryDisplay().bounds;
  const bounds = { x: Math.round(width / 2) - 200, y: 40, width: 400, height: 100 };
  const window = createAgentDockWindow(bounds);
  bar = window;
  await window.loadURL(
    `data:text/html,${encodeURIComponent(
      "<body style='margin:20px;height:60px;border-radius:20px;background:#ff0000'><script>window.clicks=0;addEventListener('mousedown',()=>{clicks+=1})</script></body>",
    )}`,
  );
  const shape = { x: 20, y: 20, width: 360, height: 60 };
  window.setAlwaysOnTop(true, "normal");
  if (process.platform === "linux") window.setShape([shape]);
  window.showInactive();
  picker.connect({
    aboveWindows: () => [{ window, rects: [{ ...shape, x: bounds.x + shape.x, y: bounds.y + shape.y }] }],
    onDismiss: () => {
      dismissals += 1;
    },
  });
}
