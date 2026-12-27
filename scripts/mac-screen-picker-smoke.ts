// Runs the real screen picker on a Mac over a window of a second process that this script opens:
// 1. The pointer on a button outlines the button (Accessibility), and on the empty page the window.
// 2. A click picks the button: the app, the title, the page with its address, and a picture of the button.
//    The click does not come to the window under the overlay.
// 3. The selected text of a text field and of a page comes with a pick. The text of a password does not.
// 4. A region over the bar shows the window under the bar, with no bar and no outline.
// 5. The right button stops the picker.
//
// Build the app first (`bun run build`), then run on a Mac: bun scripts/mac-screen-picker-smoke.ts
// The app that starts it (the terminal) needs Screen Recording and Accessibility. The script reads these
// permissions and stops when one is missing. It never asks for them.
//
// It is safe to run next to open work. It opens its own two apps and closes only them. Its window goes
// above the others and takes no focus. Before each click it makes sure that the outline is on its own
// window. The report has only results and texts of that window. The clicks go straight to the overlay
// page, so the mouse of the user does not move. For about 10 seconds the overlay covers the displays, so
// do not click in that time.
//
// `--real-pointer` sends real mouse events: only this shows that macOS gives the moves and the first click
// to an overlay with no focus. It moves the mouse of the user for that time.
//
// It writes .openbot-build/mac-screen-picker-smoke/report.json and the pictures of its own picks.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Schema } from "effect";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";
import {
  buildHarness,
  closeSession,
  type Rect,
  RectSchema,
  ROOT,
  type Session,
  startHarness,
  until,
} from "./linux-above-apps-e2e";

const REAL_POINTER = process.argv.includes("--real-pointer");
const WINDOW_TITLE = "Smoke window";
const PAGE_TITLE = "Smoke page – ñ";
const BLUE = [0x22, 0x66, 0xcc];
const GREEN = [0x11, 0x88, 0x44];
/** A capture has the color profile of the display, so a color is near and not equal. */
const COLOR_DISTANCE = 60;
/** After checks that fail slowly, the user gets the displays back. */
const COVERED_LIMIT_MS = 30_000;
/** A drag with steps, as a hand makes it. */
const STEP_MS = 40;

const StateSchema = Schema.Struct({
  picking: Schema.Boolean,
  permissions: Schema.Struct({ screen: Schema.Boolean, accessibility: Schema.Boolean }),
  picks: Schema.Array(Schema.Struct({ id: Schema.String, pending: Schema.Boolean })),
  pickError: Schema.NullOr(Schema.String),
  dismissals: Schema.Number,
  rendererErrors: Schema.Array(Schema.String),
  shownAfterMs: Schema.NullOr(Schema.Number),
});
const OverlaysSchema = Schema.Array(Schema.Struct({ bounds: RectSchema, visible: Schema.Boolean }));
const BarSchema = Schema.Struct({ bounds: RectSchema });
const TakenSchema = Schema.Array(
  Schema.Struct({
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
const TargetSchema = Schema.Struct({
  frame: RectSchema,
  content: RectSchema,
  page: Schema.Struct({
    clicks: Schema.Number,
    scale: Schema.Number,
    url: Schema.String,
    button: RectSchema,
    field: RectSchema,
    password: RectSchema,
    chosen: RectSchema,
  }),
});
const decodeState = Schema.decodeUnknownSync(StateSchema);
const decodeOverlays = Schema.decodeUnknownSync(OverlaysSchema);
const decodeBar = Schema.decodeUnknownSync(BarSchema);
const decodeTaken = Schema.decodeUnknownSync(TakenSchema);
const decodeTarget = Schema.decodeUnknownSync(TargetSchema);
const decodeHover = Schema.decodeUnknownSync(Schema.NullOr(RectSchema));
const ignore = () => undefined;

type Point = { x: number; y: number };
type Taken = (typeof TakenSchema.Type)[number];
type Command =
  | { op: "start" | "stop" | "clear" | "state" | "overlays" | "bar" }
  | { op: "take"; pickIds: string[] }
  | { op: "pointer"; type: "move" | "down" | "up"; button: "left" | "right"; x: number; y: number }
  | { op: "eval"; js: string; at: Point };

/** The outline in the CSS px of the overlay, which are DIP from the corner of its display. */
const HOVER = `(() => {
  const hover = document.querySelector(".screen-picker-hover");
  if (!hover) return null;
  const { x, y, width, height } = hover.getBoundingClientRect();
  return { x, y, width, height };
})()`;
const TARGET = `(() => {
  const box = (id) => { const { x, y, width, height } = document.getElementById(id).getBoundingClientRect(); return { x, y, width, height }; };
  return { clicks, scale: devicePixelRatio, url: location.href, button: box("button"), field: box("field"), password: box("password"), chosen: box("chosen") };
})()`;
const SELECT_FIELD = `(() => {
  const field = document.getElementById("field");
  const from = field.value.indexOf("Chosen words");
  field.focus();
  field.setSelectionRange(from, from + "Chosen words".length);
})()`;
const SELECT_PASSWORD = `(() => { const field = document.getElementById("password"); field.focus(); field.select(); })()`;
const SELECT_PARAGRAPH = `(() => {
  document.activeElement?.blur();
  getSelection().selectAllChildren(document.getElementById("chosen"));
})()`;

if (process.platform !== "darwin") {
  process.stdout.write("SKIP: macOS only\n");
  process.exit(0);
}

const out = join(ROOT, ".openbot-build", "mac-screen-picker-smoke");
await rm(out, { recursive: true, force: true });
const picker = await openSession("picker");
const other = await openSession("target");
const results: { check: string; passed: boolean; detail?: unknown }[] = [];
let error: string | undefined;

try {
  const name = "mac-screen-picker-smoke";
  // Two folders, because each bundle has the name `harness.cjs`.
  const pickerBundle = buildHarness("screen-picker-electron.ts", name);
  const targetBundle = buildHarness("screen-picker-target-electron.ts", `${name}-target`);
  const app = startHarness<Command>(picker, pickerBundle);
  await app.ready;
  const state = () => app.send({ op: "state" }, decodeState);
  const { permissions } = await state();
  results.push({ check: "permissions", passed: permissions.screen && permissions.accessibility, detail: permissions });
  assert.ok(
    permissions.screen && permissions.accessibility,
    "Give Screen Recording and Accessibility to the app that starts this script, and start it again.",
  );
  const target = startHarness<{ op: "eval"; js: string }>(other, targetBundle);
  await target.ready;
  const page = async (js?: string) => {
    if (js) await target.send({ op: "eval", js }, ignore);
    return target.send({ op: "eval", js: TARGET }, decodeTarget);
  };
  const { frame, content, page: places } = await page();
  const onScreen = (rect: Rect): Rect => ({ ...rect, x: content.x + rect.x, y: content.y + rect.y });

  const pointer = async (type: "move" | "down" | "up", { x, y }: Point, button: "left" | "right" = "left") => {
    await app.send({ op: "pointer", type, button, x: Math.round(x), y: Math.round(y) }, ignore);
    await sleep(STEP_MS);
  };
  const hover = async (): Promise<Rect | null> => {
    const [overlay] = (await app.send({ op: "overlays" }, decodeOverlays)).filter(
      ({ visible, bounds }) => visible && contains(bounds, middle(frame)),
    );
    assert.ok(overlay, "an overlay covers the window of this script");
    const rect = await app.send({ op: "eval", js: HOVER, at: middle(frame) }, decodeHover);
    return rect && { ...rect, x: rect.x + overlay.bounds.x, y: rect.y + overlay.bounds.y };
  };
  /** Moves there, and waits for an outline inside the window of this script. */
  const hoverInside = async (at: Point, expected: Rect) => {
    await pointer("move", at);
    let seen: Rect | null = null;
    await until(
      async () => {
        seen = await hover();
        return near(seen, expected);
      },
      `the outline ${JSON.stringify(expected)}`,
    ).catch((cause: unknown) => {
      // The place of another window is not for the report.
      const own = seen && !contains(frame, seen) ? "outside the window of this script" : JSON.stringify(seen);
      throw new Error(`${String(cause)}; the last outline is ${own}`);
    });
  };
  const newest = () =>
    until(async () => {
      const { picks, pickError } = await state();
      assert.notEqual(pickError, "failed", "the picture was made");
      const pick = picks.at(-1);
      return pick && !pick.pending ? pick.id : undefined;
    }, "a finished pick");
  const take = async (id: string, file: string) => {
    const [pick] = await app.send({ op: "take", pickIds: [id] }, decodeTaken);
    assert.ok(pick, "the pick has a picture");
    await writeFile(join(out, `${file}.png`), Buffer.from(pick.png, "base64"));
    return pick;
  };
  /** Clicks only with the outline on `expected`, which is in the window of this script. */
  const pickAt = async (expected: Rect, file: string) => {
    const at = middle(expected);
    await hoverInside(at, expected);
    const count = (await state()).picks.length;
    await pointer("down", at);
    await pointer("up", at);
    await until(async () => (await state()).picks.length === count + 1, "the pick");
    return take(await newest(), file);
  };
  const startedAt = performance.now();
  const check = async (name: string, run: () => Promise<unknown>) => {
    if (performance.now() - startedAt > COVERED_LIMIT_MS) {
      results.push({ check: name, passed: false, detail: "Not run: an earlier check took too long." });
      return;
    }
    try {
      results.push({ check: name, passed: true, detail: await run() });
    } catch (cause) {
      results.push({ check: name, passed: false, detail: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  await app.send({ op: "start" }, ignore);
  await until(
    async () => (await app.send({ op: "overlays" }, decodeOverlays)).some(({ visible }) => visible),
    "the overlay",
  );
  await check("the overlay shows", async () => ({ firstStartMs: (await state()).shownAfterMs }));

  const button = onScreen(places.button);
  await check("a button has the outline", () => hoverInside(middle(button), button));
  await check("a click picks the button", async () => {
    const pick = await pickAt(button, "button");
    assert.equal(pick.context.windowTitle, WINDOW_TITLE);
    assert.equal(pick.context.pageTitle, PAGE_TITLE);
    assert.equal(pick.context.pageUrl, places.url);
    assertSize(pick, button, places.scale);
    assertColor(pick, GREEN);
    assert.equal((await page()).page.clicks, 0, "the click did not come to the window");
    return summary(pick);
  });
  await check("the selected text of a field", async () => {
    await page(SELECT_FIELD);
    const pick = await pickAt(onScreen(places.field), "field");
    assert.equal(pick.context.selectedText, "Chosen words");
    return summary(pick);
  });
  await check("no text of a password", async () => {
    await page(SELECT_PASSWORD);
    const pick = await pickAt(onScreen(places.password), "password");
    assert.equal(pick.context.selectedText, null);
    return summary(pick);
  });
  await check("the selected text of a page", async () => {
    await page(SELECT_PARAGRAPH);
    // Which element the page gives for this text is not known: the text, the span or the paragraph.
    const at = middle(onScreen(places.chosen));
    await pointer("move", at);
    await until(async () => {
      const seen = await hover();
      return seen !== null && contains(content, seen) && seen.height < 100;
    }, "an outline on the paragraph");
    const count = (await state()).picks.length;
    await pointer("down", at);
    await pointer("up", at);
    await until(async () => (await state()).picks.length === count + 1, "the pick");
    const pick = await take(await newest(), "paragraph");
    assert.equal(pick.context.selectedText, "a selected part");
    return summary(pick);
  });
  await check("a region over the bar", async () => {
    // The part of the page above the button is empty, and the bar is on it.
    const { bounds: bar } = await app.send({ op: "bar" }, decodeBar);
    const from = { x: Math.round(content.x + 60), y: Math.round(content.y + 2) };
    const to = { x: Math.round(content.x + 740), y: Math.round(content.y + 190) };
    const rect = { ...from, width: to.x - from.x, height: to.y - from.y };
    assert.ok(contains(rect, middle(bar)), "the bar is in the region");
    const seen = await hover();
    assert.ok(seen && contains(frame, seen), "the window of this script is in front");
    await pointer("move", from);
    await pointer("down", from);
    for (const part of [0.1, 0.5, 1]) {
      await pointer("move", { x: from.x + rect.width * part, y: from.y + rect.height * part });
    }
    const count = (await state()).picks.length;
    await pointer("up", to);
    await until(async () => (await state()).picks.length === count + 1, "the pick");
    const pick = await take(await newest(), "region");
    assertSize(pick, rect, places.scale);
    assertColor(pick, BLUE);
    assert.equal(pick.context.windowTitle, WINDOW_TITLE);
    assert.equal(pick.context.selectedText, null);
    return summary(pick);
  });
  await check("the right button stops it", async () => {
    await pointer("down", middle(button), "right");
    const stopped = until(async () => !(await state()).picking, "the stop");
    // The overlay is gone, so only the real mouse has a button to release.
    await stopped.finally(() => (REAL_POINTER ? pointer("up", middle(button), "right") : undefined));
    const visible = (await app.send({ op: "overlays" }, decodeOverlays)).filter((overlay) => overlay.visible);
    assert.deepEqual(visible, []);
    assert.equal((await state()).dismissals, 0);
  });
  await check("no error in the page", async () => assert.deepEqual((await state()).rendererErrors, []));
  await app.send({ op: "stop" }, ignore);
  await target.quit();
  await app.quit();
} catch (cause) {
  error = cause instanceof Error ? cause.message : String(cause);
} finally {
  const passed = error === undefined && results.every((result) => result.passed);
  await writeFile(
    join(out, "report.json"),
    JSON.stringify({ passed, realPointer: REAL_POINTER, error, results }, null, 2),
  );
  await closeSession(other);
  await closeSession(picker);
  for (const result of results) process.stdout.write(`${result.passed ? "ok  " : "FAIL"} ${result.check}\n`);
  process.stdout.write(passed ? `PASS: ${out}\n` : `FAIL: ${error ?? "see the report"}: ${out}\n`);
  process.exitCode = passed ? 0 : 1;
}

async function openSession(name: string): Promise<Session> {
  const session: Session = {
    out: name === "picker" ? out : join(out, name),
    root: await mkdtemp(join(tmpdir(), "screen-picker-smoke-")),
    environment: {
      ...withoutElectronRuntimeFlags(process.env),
      OPENBOT_SMOKE_POINTER: REAL_POINTER ? "real" : "synthetic",
    },
    children: [],
  };
  await mkdir(session.out, { recursive: true });
  return session;
}

function contains(outer: Rect, inner: Rect | Point): boolean {
  const { width, height } = { width: 0, height: 0, ...inner };
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + width <= outer.x + outer.width &&
    inner.y + height <= outer.y + outer.height
  );
}

/** Accessibility gives whole points, and Electron rounds too. */
function near(actual: Rect | null, expected: Rect): boolean {
  if (!actual) return false;
  return (["x", "y", "width", "height"] as const).every((key) => Math.abs(actual[key] - expected[key]) <= 2);
}

function middle(rect: Rect): Point {
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
}

function assertSize({ width, height }: Taken, rect: Rect, scale: number): void {
  const size = `${width}x${height} for ${rect.width}x${rect.height} at ${scale}`;
  assert.ok(Math.abs(width - rect.width * scale) <= 2 * scale, `the width: ${size}`);
  assert.ok(Math.abs(height - rect.height * scale) <= 2 * scale, `the height: ${size}`);
}

/** Nearly all of the picture has the color: no bar, no outline and no other window is in it. */
function assertColor({ colors }: Taken, expected: number[]): void {
  const share = colors
    .filter(({ color }) =>
      expected.every((value, index) => {
        const actual = Number.parseInt(color.slice(1 + index * 2, 3 + index * 2), 16);
        return Math.abs(actual - value) <= COLOR_DISTANCE;
      }),
    )
    .reduce((sum, entry) => sum + entry.share, 0);
  assert.ok(share > 0.97, `the color fills the picture: ${share}`);
}

function summary({ png: _png, colors, ...pick }: Taken) {
  return { ...pick, colors: colors.slice(0, 3) };
}
