// What the screen picker asks the system: which windows are on the screen, and which item is under a
// point. One implementation for each window system. Each loads its native library on first use, so only
// a user of the picker loads the FFI.

import type { Effect } from "effect";
import type { Rectangle } from "electron";

export interface PickPoint {
  x: number;
  y: number;
}

/** A window of the screen. Rectangles are in DIP in the desktop, as Electron gives positions. */
export interface PickWindow {
  /** The `CGWindowID`, the X11 window or the `HWND`: the id in a `desktopCapturer` window source. */
  id: number;
  pid: number;
  appName: string;
  /** What the user sees of the window, with its title bar and without its shadow. */
  bounds: Rectangle;
  /** What a capture of the window shows. On X11 it has no title bar, and it can have a shadow. */
  captureBounds: Rectangle;
  /** The window belongs to this process. */
  ownWindow: boolean;
}

export interface PickItem {
  /** In DIP in the desktop, inside the window. */
  rect: Rectangle;
}

/** The text of a pick. A hover reads none of it. */
export interface PickDescription {
  windowTitle: string | null;
  pageTitle: string | null;
  pageUrl: string | null;
  selectedText: string | null;
  /** The name of the item for assistive technology, such as "Send". */
  label: string | null;
}

/** Where the picture of an app is: a file that has it, or its pixels (BGRA, not premultiplied). */
export type AppIconSource =
  | { kind: "bundle" | "executable"; path: string }
  | { kind: "bitmap"; pixels: Buffer; width: number; height: number };

/** BGRA with premultiplied alpha, as Electron takes it. */
export interface WindowPixels {
  pixels: Buffer;
  width: number;
  height: number;
}

export interface NativeTargetFinder {
  /** False when the system lets this app see windows but no items in them. It never asks the user. */
  canReadItems: () => boolean;
  /** Front to back. Panels, the desktop and other system surfaces are not in the list. */
  windows: () => PickWindow[];
  /**
   * The front window of the list that takes a click at the point, or null. Undefined when the system does not
   * say. Missing where a window that lets the pointer through is not in the list.
   */
  windowAt?: (point: PickPoint, windows: readonly PickWindow[]) => PickWindow | null | undefined;
  /** The smallest useful item at the point, or null for the window itself. */
  itemAt: (point: PickPoint, window: PickWindow) => Effect.Effect<PickItem | null>;
  /** Reads text of other apps, so only an explicit pick calls it. */
  describe: (point: PickPoint, window: PickWindow) => Effect.Effect<PickDescription>;
  /** The Dock while it shows, or null. One that hides itself comes out over the windows in the work area. */
  dock?: () => Effect.Effect<Rectangle | null>;
  iconSource: (window: PickWindow) => AppIconSource | null;
  /** Reads a window that `desktopCapturer` does not list. Missing where it lists each window of `windows`. */
  windowPixels?: (window: PickWindow) => WindowPixels | null;
  /** The picker stopped: puts back what the finder changed in other apps. */
  release: () => void;
}

export const NO_DESCRIPTION: PickDescription = {
  windowTitle: null,
  pageTitle: null,
  pageUrl: null,
  selectedText: null,
  label: null,
};

export function rectContains(rect: Rectangle, point: PickPoint): boolean {
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

/** The part that both have, or null. */
export function rectIntersection(left: Rectangle, right: Rectangle): Rectangle | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const width = Math.min(left.x + left.width, right.x + right.width) - x;
  const height = Math.min(left.y + left.height, right.y + right.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}
