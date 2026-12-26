// The other app of `scripts/mac-screen-picker-smoke.ts`: one window with a page of known colors and texts.
// It is a process of its own, so the picker finds it through Accessibility as it finds any other app.
//
// It answers the same JSON lines as `scripts/screen-picker-electron.ts`.
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { Schema } from "effect";
import { app, BrowserWindow, screen } from "electron";

const CommandSchema = Schema.Struct({ id: Schema.Number, op: Schema.Literal("eval"), js: Schema.String });
const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(CommandSchema));

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Smoke page – ñ</title><style>
  body { margin: 0; background: #2266cc; font: 16px system-ui; color: #000 }
  body > * { position: absolute; margin: 0; box-sizing: border-box; border: 0; border-radius: 0; outline: 0 }
  #button { left: 40px; top: 220px; width: 160px; height: 60px; background: #118844 }
  #field { left: 40px; top: 310px; width: 320px; height: 80px; background: #fff; resize: none }
  #password { left: 40px; top: 420px; width: 320px; height: 36px; background: #fff }
  #paragraph { left: 420px; top: 220px; width: 300px; background: #fff }
</style></head><body>
  <button id="button" aria-label="Green button"></button>
  <textarea id="field">Not selected. Chosen words. Not selected.</textarea>
  <input id="password" type="password" value="smoke-secret">
  <p id="paragraph">The page has <span id="chosen">a selected part</span> in it.</p>
  <script>window.clicks = 0; addEventListener("mousedown", () => { clicks += 1; });</script>
</body></html>`;

void app
  .whenReady()
  .then(start)
  .catch((cause: unknown) => {
    process.stdout.write(`@@failed ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}\n`);
    app.exit(1);
  });

async function start(): Promise<void> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  const { workArea } = screen.getPrimaryDisplay();
  // Under the bar of the other process, so a region there shows this window and nothing of the user.
  const window = new BrowserWindow({
    x: Math.round(workArea.x + workArea.width / 2) - 400,
    y: workArea.y,
    width: 800,
    height: 540,
    show: false,
    title: "Smoke window",
  });
  window.on("page-title-updated", (event) => event.preventDefault());
  // Above the normal windows of the user, with no change of the active app.
  window.setAlwaysOnTop(true, "floating");
  await window.loadURL(`http://127.0.0.1:${port}/page?from=smoke`);
  window.showInactive();

  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    const { id, js } = decodeCommand(line);
    window.webContents.executeJavaScript(js, true).then(
      (page: unknown) => {
        const value = { page, frame: window.getBounds(), content: window.getContentBounds() };
        process.stdout.write(`@@${JSON.stringify({ id, ok: true, value })}\n`);
      },
      (error: unknown) => {
        process.stdout.write(`@@${JSON.stringify({ id, ok: false, error: String(error) })}\n`);
      },
    );
  });
  lines.on("close", () => app.quit());
  process.stdout.write("@@ready\n");
}
