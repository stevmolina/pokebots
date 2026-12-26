// Runs the real screen picker on a Linux X11 desktop, over windows of other processes (xclock and xlogo
// in one color each), and drives it with the real pointer and keyboard:
// 1. The pointer on a window outlines the window with its title bar, on an overlay that has no focus.
// 2. A click picks the window: its name, its title, and a picture of only that window, also when another
//    window covers a part of it.
// 3. A drag picks a region at the pixels of the display. The bar and the outlines are not in the picture.
// 4. A click on the bar goes to the bar. A pick can be removed.
// 5. Esc and a right click stop the picker, and a click then goes to the apps again.
// 6. A click on the desktop dismisses the bar. The sixth pick stops the picker.
// 7. A server has no picker and no window.
//
// Build the app first (`bun run build`), then run on Linux: bun scripts/linux-screen-picker-e2e.ts
// It needs xclock and xlogo (x11-apps). OPENBOT_E2E_SCALE=2 plays a HiDPI display.
// `scripts/linux-above-apps-e2e.ts` starts the desktop and records the video (see there).
// It writes .openbot-build/linux-screen-picker-e2e/<desktop>/report.json, screenshots and video.mp4.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { QUICK_CHAT_LIMITS } from "@pokebots/contracts/ipc";
import { Schema } from "effect";
import {
  buildHarness,
  closeSession,
  MOTION_DONE,
  NO_WINDOW_WAIT_MS,
  openSession,
  type Rect,
  RectSchema,
  run,
  SCALE,
  screenshot,
  startDesktopAndRecorder,
  startHarness,
  TWO_FRAMES,
  until,
} from "./linux-above-apps-e2e";

const PickSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  appName: Schema.String,
  title: Schema.NullOr(Schema.String),
  previewUrl: Schema.NullOr(Schema.String),
  pending: Schema.Boolean,
});
const StateSchema = Schema.Struct({
  picking: Schema.Boolean,
  support: Schema.String,
  picks: Schema.Array(PickSchema),
  pickError: Schema.NullOr(Schema.String),
  dismissals: Schema.Number,
  rendererErrors: Schema.Array(Schema.String),
  shownAfterMs: Schema.NullOr(Schema.Number),
});
const OverlaysSchema = Schema.Array(
  Schema.Struct({ bounds: RectSchema, visible: Schema.Boolean, focusable: Schema.Boolean, xid: Schema.Number }),
);
const TakenSchema = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    width: Schema.Number,
    height: Schema.Number,
    context: Schema.Struct({
      appName: Schema.String,
      windowTitle: Schema.NullOr(Schema.String),
      pageTitle: Schema.NullOr(Schema.String),
      pageUrl: Schema.NullOr(Schema.String),
      selectedText: Schema.NullOr(Schema.String),
    }),
    colors: Schema.Array(Schema.Struct({ color: Schema.String, share: Schema.Number })),
    png: Schema.String,
  }),
);
const DrawnSchema = Schema.Struct({
  hover: Schema.NullOr(RectSchema),
  label: Schema.NullOr(Schema.String),
  picks: Schema.Array(RectSchema),
});
type Taken = (typeof TakenSchema.Type)[number];
const decodeState = Schema.decodeUnknownSync(StateSchema);
const decodeOverlays = Schema.decodeUnknownSync(OverlaysSchema);
const decodeTaken = Schema.decodeUnknownSync(TakenSchema);
const decodeDrawn = Schema.decodeUnknownSync(DrawnSchema);
const decodeBar = Schema.decodeUnknownSync(
  Schema.Struct({ bounds: RectSchema, clicks: Schema.Number, xid: Schema.Number }),
);
const ignore = () => undefined;

type Command =
  | { op: "start" | "stop" | "clear" | "state" | "overlays" | "bar" }
  | { op: "remove"; pickId: string }
  | { op: "take"; pickIds: string[] }
  | { op: "eval"; js: string };

/** What the overlay page draws, in its CSS px. The page covers the display from 0,0. */
const DRAWN = `(() => {
  const box = (element) => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
  const hover = document.querySelector(".screen-picker-hover");
  return {
    hover: hover && box(hover),
    label: hover?.querySelector(".screen-picker-label")?.textContent ?? null,
    picks: [...document.querySelectorAll(".screen-picker-picked")].map(box),
  };
})()`;

const BLUE = "#2266cc";
const GREEN = "#118844";
const GREEN_TITLE = "Green board – ñ";
const RED = "#ff0000";
const PINK = "#e0457b";

const steps: { step: string; detail?: unknown }[] = [];
const session = await openSession("linux-screen-picker-e2e");
let passed = false;
let error: string | undefined;

try {
  const bundle = buildHarness("screen-picker-electron.ts", "linux-screen-picker-e2e");
  const desktop = await startDesktopAndRecorder(session);
  // One color for the paper and the hands, so each pixel of the window has it.
  const blue = await openApp("xclock", "Blue notes", BLUE, { x: 120, y: 260, width: 520, height: 360 });
  const green = await openApp("xlogo", "Green board", GREEN, { x: 900, y: 300, width: 480, height: 400 });

  // xlogo writes only the old Latin-1 name. Apps of today write this UTF-8 name.
  run(session, "xprop", ["-id", green.id, "-f", "_NET_WM_NAME", "8u", "-set", "_NET_WM_NAME", GREEN_TITLE]);

  const app = startHarness<Command>(session, bundle);
  await app.ready;
  const state = () => app.send({ op: "state" }, decodeState);
  const drawn = () => app.send({ op: "eval", js: DRAWN }, decodeDrawn);
  const take = async (id: string) => {
    const [pick] = await app.send({ op: "take", pickIds: [id] }, decodeTaken);
    assert.ok(pick, "the pick has a picture");
    await writeFile(join(session.out, `${id}.png`), Buffer.from(pick.png, "base64"));
    return pick;
  };
  const visibleOverlays = async () =>
    (await app.send({ op: "overlays" }, decodeOverlays)).filter(({ visible }) => visible);
  const settle = async () => {
    await app.send({ op: "eval", js: TWO_FRAMES }, ignore);
    await until(() => app.send({ op: "eval", js: MOTION_DONE }, Boolean), "the end of the motion");
  };
  const barOnTop = async () => {
    const { xid } = await app.send({ op: "bar" }, decodeBar);
    const overlays = await visibleOverlays();
    await until(() => {
      const order = stacking();
      return overlays.every((overlay) => order.indexOf(overlay.xid) < order.indexOf(xid));
    }, "the bar above the overlays");
  };
  const start = async () => {
    await app.send({ op: "start" }, ignore);
    await until(async () => (await visibleOverlays()).length > 0, "the overlay");
    await barOnTop();
  };
  const hoverOn = async (rect: Rect) => {
    await until(async () => near((await drawn()).hover, rect), `the outline ${JSON.stringify(rect)}`).catch(
      async (cause: unknown) => {
        throw new Error(`${String(cause)}: ${JSON.stringify(await drawn())}`);
      },
    );
    await settle();
  };
  const finished = (count: number) =>
    until(async () => {
      const { picks, pickError } = await state();
      assert.notEqual(pickError, "failed", "the picture was made");
      return picks.length === count && picks.every(({ pending }) => !pending) && picks;
    }, `${count} finished picks`);
  const last = async (count: number) => {
    const pick = (await finished(count)).at(-1);
    assert.ok(pick);
    return pick;
  };

  // 1. Hover.
  const center = middle(blue.frame);
  desktop.move(center.x, center.y);
  await start();
  // The outline shows with no move of the pointer.
  await hoverOn(blue.frame);
  assert.equal((await drawn()).label, "XClock");
  const [overlay] = await visibleOverlays();
  assert.ok(overlay);
  assert.equal(overlay.focusable, false, "the overlay takes no focus");
  screenshot(session, "01-hover");
  const greenMiddle = middle(green.frame);
  desktop.move(greenMiddle.x, greenMiddle.y);
  await hoverOn(green.frame);
  assert.equal((await drawn()).label, "XLogo");
  steps.push({
    step: "hover",
    detail: {
      overlay: overlay.bounds,
      blue: blue.frame,
      green: green.frame,
      firstStartMs: (await state()).shownAfterMs,
    },
  });

  // 2. A click picks the window.
  const clickedAt = performance.now();
  desktop.click();
  const greenPick = await last(1);
  const captureMs = performance.now() - clickedAt;
  screenshot(session, "02-picked");
  // The window manager raises the overlay at the click.
  await barOnTop();
  assert.equal(greenPick.appName, "XLogo");
  assert.equal(greenPick.title, GREEN_TITLE);
  assert.match(greenPick.previewUrl ?? "", /^data:image\/png;base64,/u);
  const greenTaken = await take(greenPick.id);
  assert.deepEqual([greenTaken.width, greenTaken.height], [green.content.width * SCALE, green.content.height * SCALE]);
  assertOnly(greenTaken, GREEN);
  assert.ok(near((await drawn()).picks[0] ?? null, green.frame), "the pick keeps its outline");
  steps.push({ step: "pick", detail: { captureMs, ...summary(greenTaken) } });

  // A window that another one covers. The picture has only the picked one.
  await app.send({ op: "stop" }, ignore);
  const cover = await openApp("xlogo", "Cover", GREEN, { x: 420, y: 420, width: 420, height: 260 });
  const uncovered = { x: blue.frame.x + 60, y: blue.frame.y + 60 };
  desktop.move(uncovered.x, uncovered.y);
  await start();
  await hoverOn(blue.frame);
  desktop.click();
  const covered = await take((await last(2)).id);
  assertOnly(covered, BLUE);
  assert.equal(covered.context.windowTitle, "Blue notes");
  // The pointer over the cover finds the cover, which is in front.
  const coverMiddle = middle(cover.frame);
  desktop.move(coverMiddle.x, coverMiddle.y);
  await hoverOn(cover.frame);
  screenshot(session, "03-covered");
  steps.push({ step: "covered window", detail: summary(covered) });

  // 3. A region over the bar and the green window: the bar and the outlines are not in the picture.
  const { bounds: bar } = await app.send({ op: "bar" }, decodeBar);
  const from = { x: Math.round(bar.x - 40), y: 10 };
  const to = { x: Math.round(bar.x + bar.width + 120), y: Math.round(green.frame.y + 90) };
  desktop.move(from.x, from.y);
  desktop.button(true);
  for (const part of [0.2, 0.5, 0.8, 1]) {
    desktop.move(Math.round(from.x + (to.x - from.x) * part), Math.round(from.y + (to.y - from.y) * part));
    await sleep(60);
  }
  await settle();
  screenshot(session, "04-dragging");
  desktop.button(false);
  const region = await take((await last(3)).id);
  assert.deepEqual([region.width, region.height], [(to.x - from.x) * SCALE, (to.y - from.y) * SCALE]);
  assert.equal(region.context.selectedText, null);
  for (const color of [RED, PINK]) {
    assert.ok(!region.colors.some((entry) => entry.color === color), `the region has no pixel of ${color}`);
  }
  assert.ok(
    region.colors.some((entry) => entry.color === GREEN),
    "the region shows the green window",
  );
  await until(() => pixelAt(middle(bar)) === RED, "the bar shows again");
  await barOnTop();
  steps.push({ step: "region", detail: { from, to, ...summary(region) } });

  // A region inside one window belongs to that window.
  // In pixels, so that the cover is not in it at any scale.
  const inBlue = (x: number, y: number) => desktop.move(blue.frame.x + x / SCALE, blue.frame.y + y / SCALE);
  inBlue(40, 40);
  desktop.button(true);
  inBlue(100, 100);
  inBlue(240, 140);
  desktop.button(false);
  const inside = await take((await last(4)).id);
  assert.deepEqual([inside.width, inside.height], [200, 100]);
  assert.equal(inside.context.appName, "XClock");
  assertOnly(inside, BLUE);
  steps.push({ step: "region in a window", detail: summary(inside) });

  // 4. The bar gets its own clicks, and a chip goes away.
  const barMiddle = middle(bar);
  desktop.move(barMiddle.x, barMiddle.y);
  await until(async () => (await drawn()).hover === null, "no outline under the bar");
  desktop.click();
  await until(async () => (await app.send({ op: "bar" }, decodeBar)).clicks === 1, "the click on the bar");
  assert.equal((await state()).picks.length, 4);
  screenshot(session, "05-picks");
  await app.send({ op: "remove", pickId: inside.id }, ignore);
  assert.equal((await state()).picks.length, 3);
  steps.push({ step: "bar and remove" });

  // 5. Esc and the right button stop it.
  desktop.key("Escape");
  await until(async () => !(await state()).picking && (await visibleOverlays()).length === 0, "the stop with Esc");
  assert.equal((await state()).dismissals, 0, "Esc keeps the bar");
  assert.equal((await state()).picks.length, 3, "Esc keeps the picks");
  const edge = { x: Math.round(from.x + 1), y: Math.round((from.y + to.y) / 2) };
  const shownFor = performance.now();
  await until(() => !isPink(pixelAt(edge)), "the outlines off the screen");
  steps.push({ step: "stop with Esc", detail: { outlinesGoneMs: performance.now() - shownFor } });
  screenshot(session, "06-stopped");
  await start();
  const againMs = (await state()).shownAfterMs;
  desktop.move(uncovered.x, uncovered.y);
  await hoverOn(blue.frame);
  assert.equal((await drawn()).picks.length, 0, "an outline of an earlier start is gone");
  run(session, "xdotool", ["click", "3"]);
  await until(async () => !(await state()).picking, "the stop with the right button");
  steps.push({ step: "cancel", detail: { secondStartMs: againMs } });

  // 6. The desktop, then the limit.
  await start();
  desktop.move(60, 900 / SCALE);
  await until(async () => (await drawn()).hover === null, "no outline on the desktop");
  desktop.click();
  await until(async () => (await state()).dismissals === 1, "the dismissal");
  assert.equal((await state()).picking, false);
  await start();
  desktop.move(uncovered.x, uncovered.y);
  await hoverOn(blue.frame);
  for (let count = 4; count <= QUICK_CHAT_LIMITS.picks; count += 1) {
    desktop.click();
    await until(async () => (await state()).picks.length === count, `pick ${count}`);
  }
  await finished(QUICK_CHAT_LIMITS.picks);
  assert.equal((await state()).picking, false);
  assert.equal((await state()).pickError, "limit");
  await app.send({ op: "start" }, ignore);
  assert.equal((await state()).picking, false, "a full message starts no picker");
  await app.send({ op: "clear" }, ignore);
  assert.deepEqual((await state()).picks, []);
  steps.push({ step: "dismiss and limit" });

  assert.deepEqual((await state()).rendererErrors, []);
  await app.quit();

  // 7. A server.
  const server = startHarness<Command>(session, bundle, "server");
  await server.ready;
  await server.send({ op: "start" }, ignore);
  await sleep(NO_WINDOW_WAIT_MS);
  assert.equal((await server.send({ op: "state" }, decodeState)).support, "unsupported");
  assert.deepEqual(await server.send({ op: "overlays" }, decodeOverlays), []);
  await server.quit();
  steps.push({ step: "server" });
  passed = true;
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
  screenshot(session, "failure");
} finally {
  await writeFile(join(session.out, "report.json"), JSON.stringify({ passed, scale: SCALE, error, steps }, null, 2));
  await closeSession(session);
}
process.stdout.write(passed ? `PASS: ${session.out}\n` : `FAIL: ${error}\n`);
process.exit(passed ? 0 : 1);

interface OtherApp {
  id: string;
  /** In DIP: the window without and with the title bar of the window manager. */
  content: Rect;
  frame: Rect;
}

/** Starts an X11 program with one color, and reads its place from the X server and not from the picker. */
async function openApp(program: "xclock" | "xlogo", title: string, color: string, place: Rect): Promise<OtherApp> {
  const colors = [
    "-bg",
    color,
    "-fg",
    color,
    ...(program === "xclock" ? ["-norender", "-hd", color, "-hl", color] : []),
  ];
  const geometry = `${place.width}x${place.height}+${place.x}+${place.y}`;
  const child = spawn(program, [...colors, "-title", title, "-geometry", geometry], {
    env: session.environment,
    stdio: "ignore",
  });
  session.children.push(child);
  const find = () =>
    // It fails while the desktop has no window yet.
    spawnSync("wmctrl", ["-lp"], { env: session.environment, encoding: "utf8" })
      .stdout.split("\n")
      .find((line) => line.endsWith(title))
      ?.split(" ")[0];
  const id = await until(find, `the window "${title}"`);
  const frameOf = () => /= (\d+), (\d+), (\d+), (\d+)/u.exec(run(session, "xprop", ["-id", id, "_NET_FRAME_EXTENTS"]));
  const [, left = 0, right = 0, top = 0, bottom = 0] = (await until(() => frameOf() ?? undefined, "the frame")).map(
    Number,
  );
  const info = run(session, "xwininfo", ["-id", id]);
  const read = (name: string) => Number(new RegExp(`${name}:\\s+(-?\\d+)`, "u").exec(info)?.[1]);
  const content = {
    x: read("Absolute upper-left X"),
    y: read("Absolute upper-left Y"),
    width: read("Width"),
    height: read("Height"),
  };
  return {
    id,
    content: inDip(content),
    frame: inDip({
      x: content.x - left,
      y: content.y - top,
      width: content.width + left + right,
      height: content.height + top + bottom,
    }),
  };
}

function inDip(rect: Rect): Rect {
  return { x: rect.x / SCALE, y: rect.y / SCALE, width: rect.width / SCALE, height: rect.height / SCALE };
}

/** Electron rounds to whole DIP. */
function near(actual: Rect | null, expected: Rect): boolean {
  if (!actual) return false;
  return (["x", "y", "width", "height"] as const).every((key) => Math.abs(actual[key] - expected[key]) <= 1);
}

function middle(rect: Rect): { x: number; y: number } {
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
}

/** Each pixel has the color of the window, so no other window and no outline is in the picture. */
function assertOnly(pick: Taken, color: string): void {
  assert.deepEqual(pick.colors, [{ color, share: 1 }]);
}

function summary({ png, colors, ...pick }: Taken) {
  return { ...pick, pngBytes: Buffer.from(png, "base64").length, colors: colors.slice(0, 5) };
}

/** The outline has some transparency. */
function isPink(color: string): boolean {
  const [red = 0, green = 0] = [color.slice(1, 3), color.slice(3, 5)].map((part) => Number.parseInt(part, 16));
  return red > 120 && green < 120;
}

/** The X11 windows from the back to the front. */
function stacking(): number[] {
  return (run(session, "xprop", ["-root", "_NET_CLIENT_LIST_STACKING"]).match(/0x[0-9a-f]+/gu) ?? []).map(Number);
}

/** The color that the user sees at a point in DIP. */
function pixelAt({ x, y }: { x: number; y: number }): string {
  const crop = `1x1+${Math.round(x * SCALE)}+${Math.round(y * SCALE)}`;
  const text = run(session, "import", ["-window", "root", "-crop", crop, "-depth", "8", "txt:-"]);
  return /#[0-9A-F]{6}/u.exec(text)?.[0].toLowerCase() ?? "";
}
