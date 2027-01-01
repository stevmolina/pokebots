// Finds windows on Windows, with user32 and DWM. It gives windows only.

import { createRequire } from "node:module";
import { win32 } from "node:path";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import type { Rectangle } from "electron";
import type * as Koffi from "koffi";
import { type NativeTargetFinder, NO_DESCRIPTION, type PickWindow } from "./native-target-finder";

const logger = createPokebotsLogger("screen-picker");
const requireModule = createRequire(import.meta.url);

const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const GWL_EXSTYLE = -20;
/** A window that lets the pointer through, such as the overlay of a tool. */
const WS_EX_TRANSPARENT = 0x20;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const MIN_WINDOW_SIZE = 20;
const TEXT_UNITS = 1024;

/** The desktop and the taskbars: a click there is a click outside every window. */
const SYSTEM_CLASSES: ReadonlySet<string> = new Set([
  "Progman",
  "WorkerW",
  "Shell_TrayWnd",
  "Shell_SecondaryTrayWnd",
  "Windows.UI.Core.CoreWindow",
]);

function loadNative() {
  const koffi: typeof Koffi = requireModule("koffi");
  const user32 = koffi.load("user32.dll");
  const dwmapi = koffi.load("dwmapi.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const rect = koffi.struct({ left: "int32_t", top: "int32_t", right: "int32_t", bottom: "int32_t" });
  // A handle is a number here, because its value is the id of the window.
  const visit = koffi.pointer(koffi.proto("__stdcall", null, "bool", ["intptr_t", "intptr_t"]));
  return {
    enumWindows: user32.func("__stdcall", "EnumWindows", "bool", [visit, "intptr_t"]),
    isVisible: user32.func("__stdcall", "IsWindowVisible", "bool", ["intptr_t"]),
    isIconic: user32.func("__stdcall", "IsIconic", "bool", ["intptr_t"]),
    style: user32.func("__stdcall", "GetWindowLongW", "int32_t", ["intptr_t", "int"]),
    className: user32.func("__stdcall", "GetClassNameW", "int", ["intptr_t", koffi.out("uint8_t *"), "int"]),
    // For a window of another process it reads the title that Windows keeps, so a hung app does not block it.
    title: user32.func("__stdcall", "GetWindowTextW", "int", ["intptr_t", koffi.out("uint8_t *"), "int"]),
    processOf: user32.func("__stdcall", "GetWindowThreadProcessId", "uint32_t", ["intptr_t", koffi.out("uint32_t *")]),
    frame: dwmapi.func("__stdcall", "DwmGetWindowAttribute", "int32_t", [
      "intptr_t",
      "uint32_t",
      koffi.out(koffi.pointer(rect)),
      "uint32_t",
    ]),
    flag: dwmapi.func("__stdcall", "DwmGetWindowAttribute", "int32_t", [
      "intptr_t",
      "uint32_t",
      koffi.out("uint32_t *"),
      "uint32_t",
    ]),
    openProcess: kernel32.func("__stdcall", "OpenProcess", "intptr_t", ["uint32_t", "bool", "uint32_t"]),
    closeHandle: kernel32.func("__stdcall", "CloseHandle", "bool", ["intptr_t"]),
    imageName: kernel32.func("__stdcall", "QueryFullProcessImageNameW", "bool", [
      "intptr_t",
      "uint32_t",
      koffi.out("uint8_t *"),
      koffi.inout("uint32_t *"),
    ]),
  };
}

type Native = ReturnType<typeof loadNative>;

export interface WindowsTargetFinderOptions {
  /** DWM gives physical pixels. Electron gives DIP. */
  toDip: (rect: Rectangle) => Rectangle;
}

export function createWindowsTargetFinder({ toDip }: WindowsTargetFinderOptions): NativeTargetFinder {
  let loaded: Native | null = null;
  const native = () => {
    loaded ??= loadNative();
    return loaded;
  };
  /** The program of each process, read once. Windows can give a process id again, so a stop clears it. */
  const programs = new Map<number, string | null>();

  function text(read: (buffer: Buffer, units: number) => number): string {
    const buffer = Buffer.alloc(TEXT_UNITS * 2);
    return buffer.toString("utf16le", 0, Math.max(0, read(buffer, TEXT_UNITS)) * 2);
  }

  function programOf(pid: number): string | null {
    const known = programs.get(pid);
    if (known !== undefined) return known;
    const { openProcess, closeHandle, imageName } = native();
    const handle = openProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    let path: string | null = null;
    if (handle) {
      const units = [TEXT_UNITS];
      const buffer = Buffer.alloc(TEXT_UNITS * 2);
      if (imageName(handle, 0, buffer, units)) path = buffer.toString("utf16le", 0, (units[0] ?? 0) * 2);
      closeHandle(handle);
    }
    programs.set(pid, path);
    return path;
  }

  function windowOf(id: number): PickWindow | null {
    const { isVisible, isIconic, style, className, processOf, frame, flag } = native();
    if (!isVisible(id) || isIconic(id) || (style(id, GWL_EXSTYLE) & WS_EX_TRANSPARENT) !== 0) return null;
    const cloaked = [0];
    // A window on another virtual desktop, or a suspended store app, is visible but cloaked.
    if (flag(id, DWMWA_CLOAKED, cloaked, 4) === 0 && cloaked[0] !== 0) return null;
    if (SYSTEM_CLASSES.has(text((buffer, units) => className(id, buffer, units)))) return null;
    const edges = { left: 0, top: 0, right: 0, bottom: 0 };
    if (frame(id, DWMWA_EXTENDED_FRAME_BOUNDS, edges, 16) !== 0) return null;
    const pixels = { x: edges.left, y: edges.top, width: edges.right - edges.left, height: edges.bottom - edges.top };
    if (pixels.width < MIN_WINDOW_SIZE || pixels.height < MIN_WINDOW_SIZE) return null;
    const process_ = [0];
    processOf(id, process_);
    const pid = process_[0] ?? 0;
    const bounds = toDip(pixels);
    return {
      id,
      pid,
      appName: win32.basename(programOf(pid) ?? "").replace(/\.exe$/iu, ""),
      bounds,
      captureBounds: bounds,
      ownWindow: pid === process.pid,
    };
  }

  function windows(): PickWindow[] {
    const found: PickWindow[] = [];
    // Windows gives the top-level windows front to back.
    native().enumWindows((id: number | bigint) => {
      const window = windowOf(Number(id));
      if (window) found.push(window);
      return true;
    }, 0);
    return found;
  }

  return {
    canReadItems: () => true,
    windows: () => {
      try {
        return windows();
      } catch (error) {
        logger.warn("The screen picker could not list the windows:", toLogValue(error));
        return [];
      }
    },
    itemAt: () => Effect.succeed(null),
    describe: (_point, window) =>
      Effect.sync(() => ({
        ...NO_DESCRIPTION,
        windowTitle: text((buffer, units) => native().title(window.id, buffer, units)) || null,
      })),
    iconSource: (window) => {
      const path = programOf(window.pid);
      return path ? { kind: "executable", path } : null;
    },
    release: () => programs.clear(),
  };
}
