// Connects the screen picker to Electron: the finder of this system, the overlays, the pictures and the
// permissions.

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  type BrowserWindow,
  desktopCapturer,
  globalShortcut,
  type NativeImage,
  nativeImage,
  type Rectangle,
  screen,
  shell,
  systemPreferences,
} from "electron";
import { applicationIconName } from "../computer-use-permission-app";
import { MAC_PERMISSION_URLS } from "../mac-permission-urls";
import { createScreenPickerOverlayWindow, loadScreenPickerRenderer } from "../main-window";
import { createMacTargetFinder } from "./mac-target-finder";
import type { AppIconSource, NativeTargetFinder } from "./native-target-finder";
import { PickCapturer } from "./pick-capture";
import { ScreenPickerController } from "./screen-picker-controller";
import { createWindowsTargetFinder } from "./windows-target-finder";
import { createX11TargetFinder } from "./x11-target-finder";

const ICON_SIZE = 64;
const ESCAPE = "Escape";

export interface ScreenPickerDependencies {
  /** `aboveAppsWindowKind`. Null on native Wayland and on a server. */
  windowKind: "panel" | "tool" | "x11" | null;
  ownTargetWindows: () => BrowserWindow[];
  screenName: () => string;
}

export function createScreenPicker({
  windowKind,
  ownTargetWindows,
  screenName,
}: ScreenPickerDependencies): ScreenPickerController {
  const finder = createFinder(windowKind);
  return new ScreenPickerController({
    finder,
    capturer: new PickCapturer({
      getSources: (options) => desktopCapturer.getSources(options),
      readWindow: (window) => {
        const read = finder?.windowPixels?.(window);
        return read ? nativeImage.createFromBitmap(read.pixels, { width: read.width, height: read.height }) : null;
      },
    }),
    platform: process.platform,
    createWindow: createScreenPickerOverlayWindow,
    loadWindow: loadScreenPickerRenderer,
    screen,
    canCapture: () => process.platform !== "darwin" || systemPreferences.getMediaAccessStatus("screen") === "granted",
    openPermission,
    ownTargetWindows,
    appIcon: async (window) => {
      const source = finder?.iconSource(window);
      const icon = source && (await iconImage(source));
      return icon && !icon.isEmpty() ? icon.resize({ width: ICON_SIZE, height: ICON_SIZE }).toDataURL() : null;
    },
    screenName,
    stopKey: {
      register: (stop) => {
        // Another app can have the key. A right click and the button of the bar still stop the picker.
        globalShortcut.register(ESCAPE, stop);
      },
      unregister: () => globalShortcut.unregister(ESCAPE),
    },
  });
}

/**
 * Null where the picker cannot work. A Wayland session is one of them, also when this app draws on
 * XWayland: X11 knows only the windows of other X11 apps there, so most windows would be missing.
 */
function createFinder(windowKind: ScreenPickerDependencies["windowKind"]): NativeTargetFinder | null {
  if (windowKind === "panel") {
    return createMacTargetFinder({ displayBounds: () => screen.getAllDisplays().map(({ bounds }) => bounds) });
  }
  if (windowKind === "tool") return createWindowsTargetFinder({ toDip: (rect) => screen.screenToDipRect(null, rect) });
  const wayland = Boolean(process.env.WAYLAND_DISPLAY?.trim()) || process.env.XDG_SESSION_TYPE === "wayland";
  return windowKind === "x11" && !wayland ? createX11TargetFinder({ toDip: x11PixelsToDip }) : null;
}

/** Electron converts a rectangle on Windows only, and a point also on X11. */
function x11PixelsToDip(rect: Rectangle): Rectangle {
  const start = screen.screenToDipPoint({ x: rect.x, y: rect.y });
  const end = screen.screenToDipPoint({ x: rect.x + rect.width, y: rect.y + rect.height });
  return { x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y };
}

/** `app.getFileIcon` ends the main process on this Electron, so no icon comes from it. */
async function iconImage(source: AppIconSource): Promise<NativeImage> {
  if (source.kind === "bitmap") {
    return nativeImage.createFromBitmap(source.pixels, { width: source.width, height: source.height });
  }
  if (source.kind === "bundle") {
    const resources = join(source.path, "Contents", "Resources");
    const names: string[] = await readdir(resources).catch(() => []);
    const name = applicationIconName(source.path, names);
    const icon = name ? nativeImage.createFromPath(join(resources, name)) : nativeImage.createEmpty();
    // An app can keep its icon only in its asset catalog. The system then draws the bundle.
    if (!icon.isEmpty()) return icon;
  }
  return nativeImage.createThumbnailFromPath(source.path, { width: ICON_SIZE, height: ICON_SIZE });
}

/** Only the user's click on the permission button comes here. The picker itself never asks. */
async function openPermission(permission: "screen" | "accessibility"): Promise<void> {
  if (process.platform !== "darwin") return;
  // The first request puts this app in the list of the pane. macOS shows its own prompt with it.
  if (permission === "accessibility") systemPreferences.isTrustedAccessibilityClient(true);
  else await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }).catch(() => []);
  await shell.openExternal(MAC_PERMISSION_URLS[permission === "screen" ? "screen-recording" : "accessibility"]);
}
