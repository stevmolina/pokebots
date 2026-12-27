// Windows of other processes for the end-to-end checks of the screen picker on X11: `xclock` and `xlogo`
// (x11-apps) in one color each. A picture of one window then has one color, so each pixel of another
// window shows.
import { spawn, spawnSync } from "node:child_process";
import { Schema } from "effect";
import { type Rect, RectSchema, run, SCALE, type Session, until } from "./linux-above-apps-e2e";

const DrawnSchema = Schema.Struct({
  hover: Schema.NullOr(RectSchema),
  label: Schema.NullOr(Schema.String),
  picks: Schema.Array(RectSchema),
});
export const decodeDrawn = Schema.decodeUnknownSync(DrawnSchema);

/** What the overlay page draws, in its CSS px. The page covers the display from 0,0. */
export const DRAWN = `(() => {
  const box = (element) => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
  const hover = document.querySelector(".screen-picker-hover");
  return {
    hover: hover && box(hover),
    label: hover?.querySelector(".screen-picker-label")?.textContent ?? null,
    picks: [...document.querySelectorAll(".screen-picker-picked")].map(box),
  };
})()`;

export interface OtherApp {
  id: string;
  /** In DIP: the window without and with the title bar of the window manager. */
  content: Rect;
  frame: Rect;
}

/** Starts an X11 program with one color, and reads its place from the X server and not from the picker. */
export async function openApp(
  session: Session,
  program: "xclock" | "xlogo",
  title: string,
  color: string,
  place: Rect,
): Promise<OtherApp> {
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
export function near(actual: Rect | null, expected: Rect): boolean {
  if (!actual) return false;
  return (["x", "y", "width", "height"] as const).every((key) => Math.abs(actual[key] - expected[key]) <= 1);
}

export function middle(rect: Rect): { x: number; y: number } {
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
}
