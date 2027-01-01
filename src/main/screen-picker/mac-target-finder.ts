// Finds windows and items on macOS: the window list of CoreGraphics and the Accessibility tree.
//
// Each call into another app goes through a koffi worker thread with a short timeout, so an app that
// hangs stops only its own hover answer. The hit test runs on the element of one app, which looks
// through the transparent overlay that covers it.
//
// CoreFoundation ownership: a "Copy" or "Create" result is released once, a "Get" result never.

import { createRequire } from "node:module";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Effect, Schema } from "effect";
import type { Rectangle } from "electron";
import type * as Koffi from "koffi";
import { applicationBundlePath } from "../computer-use-permission-app";
import {
  type AppIconSource,
  type NativeTargetFinder,
  NO_DESCRIPTION,
  type PickDescription,
  type PickItem,
  type PickPoint,
  type PickWindow,
  rectIntersection,
  type WindowPixels,
} from "./native-target-finder";

const logger = createPokebotsLogger("screen-picker");
const requireModule = createRequire(import.meta.url);

/** A pointer to a CoreFoundation object. koffi gives a BigInt, and null for a null pointer. */
type Ref = bigint;

const AX_TIMEOUT_SECONDS = 0.1;
const AX_CANNOT_COMPLETE = -25204;
const UTF8 = 0x08000100;
/** `kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements`, and one window by its id. */
const WINDOWS_ON_SCREEN = 1 | 16;
const ONE_WINDOW = 8;
/** `kCGWindowImageBoundsIgnoreFraming | kCGWindowImageBestResolution`: no shadow, and all pixels. */
const WINDOW_IMAGE = 1 | 8;
/** `kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little`: BGRA in memory. */
const BGRA_PREMULTIPLIED = 2 | (2 << 12);
/** `CGRectNull`: the rectangle of the window itself. */
const NO_RECT = { origin: { x: Infinity, y: Infinity }, size: { width: 0, height: 0 } };
const NUMBER_INT64 = 4;
const NUMBER_DOUBLE = 13;
const AX_POINT = 1;
const AX_SIZE = 2;

/** An item smaller than this in points is a part of a control, such as the glyph of a button. */
const MIN_ITEM_SIZE = 16;
/** Enough for the parts of a control. A web page can be 100 levels deep from an item to its window. */
const MAX_CLIMB = 24;
const MAX_DEPTH = 200;
/** More than any text limit of a pick, and small enough for a page whose whole text is selected. */
const MAX_TEXT_UNITS = 20_000;

/**
 * Window layers that hold what a user points at: normal windows, floating palettes, modal panels, and
 * menus with popovers. The Dock (20), the menu bar (24), its items (25), notifications and the helper
 * windows of other tools have other layers.
 */
const NORMAL_LAYER = 0;
const DOCK_LAYER = 20;
/** The Dock floats this far from the edge of its display, or less. */
const DOCK_MARGIN = 24;
const RAISED_LAYERS: ReadonlySet<number> = new Set([3, 8, 101]);
const MIN_WINDOW_SIZE = { width: 40, height: 20 };
/** A raised window of nearly a display is a click-through helper of a tool, not a menu. */
const MAX_RAISED_SHARE = 0.9;
/** Below this the user cannot see the window. */
const MIN_ALPHA = 0.05;
/** More than the windows that one point has above the first window of the list. */
const MAX_HIT_WINDOWS = 64;

const SECURE_FIELD = "AXSecureTextField";
const WINDOW_ROLES: ReadonlySet<string> = new Set(["AXWindow", "AXApplication"]);
/** What an Electron app without its tree has at each point of its page: one empty area. */
const AREA_ROLES: ReadonlySet<string> = new Set(["AXScrollArea", "AXGroup"]);

/** The app did not answer in time. The reader stops there: each more call would wait as long. */
class AppNotResponding extends Schema.TaggedError<AppNotResponding>()("AppNotResponding", {}) {}

/** A function that a later macOS can remove, or null. The picker works without it. */
function optional<A>(load: () => A): A | null {
  try {
    return load();
  } catch (error) {
    logger.warn("macOS does not have a function of the picker:", toLogValue(error));
    return null;
  }
}

function loadNative() {
  const koffi: typeof Koffi = requireModule("koffi");
  const frameworks = "/System/Library/Frameworks";
  const cf = koffi.load(`${frameworks}/CoreFoundation.framework/CoreFoundation`);
  const ax = koffi.load(`${frameworks}/ApplicationServices.framework/ApplicationServices`);
  const cg = koffi.load(`${frameworks}/CoreGraphics.framework/CoreGraphics`);
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  // Without names, so a second load in one process does not find the names taken.
  const point = koffi.struct({ x: "double", y: "double" });
  const size = koffi.struct({ width: "double", height: "double" });
  const rect = koffi.struct({ origin: point, size });
  const range = koffi.struct({ location: "long", length: "long" });
  // Each symbol is a variable that holds the object.
  const booleanTrue: Ref = koffi.decode(cf.symbol("kCFBooleanTrue"), "void *");
  const booleanFalse: Ref = koffi.decode(cf.symbol("kCFBooleanFalse"), "void *");
  return {
    release: cf.func("void CFRelease(void *cf)"),
    typeOf: cf.func("unsigned long CFGetTypeID(void *cf)"),
    stringType: cf.func("unsigned long CFStringGetTypeID()"),
    urlType: cf.func("unsigned long CFURLGetTypeID()"),
    urlString: cf.func("void *CFURLGetString(void *url)"),
    createString: cf.func("void *CFStringCreateWithCString(void *alloc, const char *s, uint32_t encoding)"),
    stringLength: cf.func("long CFStringGetLength(void *s)"),
    stringUnits: cf.func("CFStringGetCharacters", "void", ["void *", range, koffi.out("uint8_t *")]),
    arrayCount: cf.func("long CFArrayGetCount(void *array)"),
    arrayItem: cf.func("void *CFArrayGetValueAtIndex(void *array, long index)"),
    dictionaryValue: cf.func("void *CFDictionaryGetValue(void *dictionary, void *key)"),
    integerValue: cf.func("CFNumberGetValue", "bool", ["void *", "long", koffi.out("int64_t *")]),
    doubleValue: cf.func("CFNumberGetValue", "bool", ["void *", "long", koffi.out("double *")]),
    isTrusted: ax.func("bool AXIsProcessTrusted()"),
    createSystemWide: ax.func("void *AXUIElementCreateSystemWide()"),
    createApplication: ax.func("void *AXUIElementCreateApplication(int pid)"),
    setTimeout: ax.func("int AXUIElementSetMessagingTimeout(void *element, float seconds)"),
    elementAt: ax.func("int AXUIElementCopyElementAtPosition(void *app, float x, float y, _Out_ void **element)"),
    copyAttribute: ax.func("int AXUIElementCopyAttributeValue(void *element, void *name, _Out_ void **value)"),
    copyParameterized: ax.func(
      "int AXUIElementCopyParameterizedAttributeValue(void *element, void *name, void *parameter, _Out_ void **value)",
    ),
    setAttribute: ax.func("int AXUIElementSetAttributeValue(void *element, void *name, void *value)"),
    pointValue: ax.func("AXValueGetValue", "bool", ["void *", "uint32_t", koffi.out(koffi.pointer(point))]),
    sizeValue: ax.func("AXValueGetValue", "bool", ["void *", "uint32_t", koffi.out(koffi.pointer(size))]),
    windowList: cg.func("void *CGWindowListCopyWindowInfo(uint32_t option, uint32_t relativeTo)"),
    rectValue: cg.func("CGRectMakeWithDictionaryRepresentation", "bool", ["void *", koffi.out(koffi.pointer(rect))]),
    // Apple deprecated it. Each other part of the picker works without it.
    windowImage: optional(() =>
      cg.func("CGWindowListCreateImage", "void *", [rect, "uint32_t", "uint32_t", "uint32_t"]),
    ),
    imageWidth: cg.func("size_t CGImageGetWidth(void *image)"),
    imageHeight: cg.func("size_t CGImageGetHeight(void *image)"),
    createColorSpace: cg.func("void *CGColorSpaceCreateDeviceRGB()"),
    createBitmap: cg.func(
      "void *CGBitmapContextCreate(void *data, size_t width, size_t height, size_t bits, size_t rowBytes, void *space, uint32_t info)",
    ),
    drawImage: cg.func("CGContextDrawImage", "void", ["void *", rect, "void *"]),
    // What the system asks itself for a click: it looks through the clear parts of a window.
    windowNumberAt: optional(() => {
      const objc = koffi.load("/usr/lib/libobjc.A.dylib");
      const windowClass: Ref = objc.func("void *objc_getClass(const char *name)")("NSWindow");
      const selector: Ref = objc.func("void *sel_registerName(const char *name)")(
        "windowNumberAtPoint:belowWindowWithWindowNumber:",
      );
      const send = objc.func("objc_msgSend", "long", ["void *", "void *", point, "long"]);
      return (at: PickPoint, below: number) => Number(send(windowClass, selector, at, below));
    }),
    processPath: system.func("int proc_pidpath(int pid, _Out_ uint8_t *buffer, uint32_t size)"),
    booleanTrue,
    booleanFalse,
  };
}

type Native = ReturnType<typeof loadNative>;
type NativeCall = Native["copyAttribute"];

/** The objects that one read owns. Native calls in flight use them, so a read is never interrupted. */
class OwnedRefs {
  readonly #native: Native;
  readonly #refs: Ref[] = [];

  constructor(native: Native) {
    this.#native = native;
  }

  own(ref: Ref | null): Ref | null {
    if (ref) this.#refs.push(ref);
    return ref;
  }

  release(): void {
    for (const ref of this.#refs.splice(0)) this.#native.release(ref);
  }
}

export interface MacTargetFinderOptions {
  /** The sizes of the displays, to tell a menu from a helper window that covers a display. */
  displayBounds: () => Rectangle[];
}

export function createMacTargetFinder({ displayBounds }: MacTargetFinderOptions): NativeTargetFinder {
  let loaded: Native | null = null;
  /** Constant strings for keys and attribute names. They live as long as the process. */
  const keys = new Map<string, Ref>();
  /** The apps that built their Accessibility tree because the picker asked. */
  const askedForTree = new Set<number>();
  /** The apps that refused, or that had their tree. The picker must not turn off the tree of another tool. */
  const leftAlone = new Set<number>();

  function native(): Native {
    if (loaded) return loaded;
    loaded = loadNative();
    // On the system-wide element the timeout holds for each call of this process.
    const systemWide: Ref = loaded.createSystemWide();
    loaded.setTimeout(systemWide, AX_TIMEOUT_SECONDS);
    loaded.release(systemWide);
    return loaded;
  }

  function key(name: string): Ref {
    const known = keys.get(name);
    if (known) return known;
    const created: Ref = native().createString(null, name, UTF8);
    keys.set(name, created);
    return created;
  }

  function stringOf(ref: Ref | null): string | null {
    if (!ref) return null;
    const { stringLength, stringUnits } = native();
    const length = Math.min(Number(stringLength(ref)), MAX_TEXT_UNITS);
    if (length <= 0) return "";
    const units = Buffer.alloc(length * 2);
    stringUnits(ref, { location: 0, length }, units);
    return units.toString("utf16le");
  }

  function textOf(ref: Ref | null): string | null {
    if (!ref) return null;
    const { typeOf, stringType, urlType, urlString } = native();
    const type = typeOf(ref);
    if (type === stringType()) return stringOf(ref);
    return type === urlType() ? stringOf(urlString(ref)) : null;
  }

  /** Runs one Accessibility call on a worker thread, and gives its `AXError`. */
  function call(fn: NativeCall, ...args: unknown[]): Effect.Effect<number, AppNotResponding> {
    return Effect.callback<number, AppNotResponding>((resume) => {
      fn.async(...args, (error: unknown, result: number) => {
        // An error of koffi itself is a wrong call here. It reads as "no value".
        if (error) resume(Effect.succeed(-1));
        else resume(result === AX_CANNOT_COMPLETE ? Effect.fail(new AppNotResponding()) : Effect.succeed(result));
      });
    });
  }

  const attribute = Effect.fnUntraced(function* (refs: OwnedRefs, element: Ref, name: string) {
    const out: [Ref | null] = [null];
    const error = yield* call(native().copyAttribute, element, key(name), out);
    return error === 0 ? refs.own(out[0]) : null;
  });

  const text = (refs: OwnedRefs, element: Ref, name: string) => Effect.map(attribute(refs, element, name), textOf);

  const frameOf = Effect.fnUntraced(function* (refs: OwnedRefs, element: Ref) {
    const position = yield* attribute(refs, element, "AXPosition");
    const extent = yield* attribute(refs, element, "AXSize");
    if (!position || !extent) return null;
    const point = { x: 0, y: 0 };
    const size = { width: 0, height: 0 };
    if (!native().pointValue(position, AX_POINT, point) || !native().sizeValue(extent, AX_SIZE, size)) return null;
    return size.width > 0 && size.height > 0 ? { ...point, ...size } : null;
  });

  const elementAt = Effect.fnUntraced(function* (refs: OwnedRefs, app: Ref, point: PickPoint) {
    const out: [Ref | null] = [null];
    const error = yield* call(native().elementAt, app, point.x, point.y, out);
    return error === 0 ? refs.own(out[0]) : null;
  });

  /**
   * Electron apps build their tree only for assistive technology. `AXManualAccessibility` is the switch
   * that Electron made for other tools. An app without it refuses the attribute, with no effect. The
   * picker turns it off again when it stops. It never sets `AXEnhancedUserInterface`: that one changes
   * how windows move in every app, and breaks window managers.
   */
  const askForTree = Effect.fnUntraced(function* (app: Ref, pid: number) {
    if (askedForTree.has(pid) || leftAlone.has(pid)) return;
    const error = yield* call(native().setAttribute, app, key("AXManualAccessibility"), native().booleanTrue);
    (error === 0 ? askedForTree : leftAlone).add(pid);
  });

  /** Asks when the item is an area outside each web page. The next hit test finds the items in it. */
  const askForMissingTree = Effect.fnUntraced(function* (refs: OwnedRefs, app: Ref, pid: number, item: Ref) {
    if (askedForTree.has(pid) || leftAlone.has(pid)) return;
    if (!AREA_ROLES.has((yield* text(refs, item, "AXRole")) ?? "")) return;
    let element: Ref | null = item;
    for (let depth = 0; element && depth < MAX_DEPTH; depth += 1) {
      const role: string | null = yield* text(refs, element, "AXRole");
      if (role === "AXWebArea") {
        leftAlone.add(pid);
        return;
      }
      if (WINDOW_ROLES.has(role ?? "")) break;
      element = yield* attribute(refs, element, "AXParent");
    }
    yield* askForTree(app, pid);
  });

  /** Runs a read that owns its objects, and releases them at its end. */
  function reading<A>(fallback: A, read: (refs: OwnedRefs) => Effect.Effect<A, AppNotResponding>): Effect.Effect<A> {
    return Effect.suspend(() => {
      const refs = new OwnedRefs(native());
      return read(refs).pipe(
        Effect.catch(() => Effect.succeed(fallback)),
        Effect.ensuring(Effect.sync(() => refs.release())),
      );
    }).pipe(
      Effect.catchDefect((defect) =>
        Effect.sync(() => {
          logger.warn("The screen picker could not read an app:", toLogValue(defect));
          return fallback;
        }),
      ),
      Effect.uninterruptible,
    );
  }

  /** Accessibility calls to this process would run on the worker thread, and AppKit is not safe there. */
  const readable = (window: PickWindow) => !window.ownWindow && native().isTrusted() === true;

  const itemAt = (point: PickPoint, window: PickWindow): Effect.Effect<PickItem | null> =>
    Effect.suspend(() => {
      if (!readable(window)) return Effect.succeed(null);
      return reading<PickItem | null>(
        null,
        Effect.fnUntraced(function* (refs) {
          const app = refs.own(native().createApplication(window.pid));
          if (!app) return null;
          let element = yield* elementAt(refs, app, point);
          if (element) yield* askForMissingTree(refs, app, window.pid, element);
          let rect = element ? yield* frameOf(refs, element) : null;
          for (let step = 0; element && step < MAX_CLIMB; step += 1) {
            if (WINDOW_ROLES.has((yield* text(refs, element, "AXRole")) ?? "")) break;
            const parent: Ref | null = yield* attribute(refs, element, "AXParent");
            const parentRect: Rectangle | null = parent ? yield* frameOf(refs, parent) : null;
            const small = !rect || rect.width < MIN_ITEM_SIZE || rect.height < MIN_ITEM_SIZE;
            const wrapped = rect !== null && parentRect !== null && sameRect(rect, parentRect);
            if (rect && !small && !wrapped) {
              const clipped = rectIntersection(rect, window.bounds);
              return clipped ? { rect: clipped } : null;
            }
            element = parent;
            rect = parentRect;
          }
          yield* askForTree(app, window.pid);
          return null;
        }),
      );
    });

  const describe = (point: PickPoint, window: PickWindow): Effect.Effect<PickDescription> =>
    Effect.suspend(() => {
      const found: PickDescription = { ...NO_DESCRIPTION, windowTitle: windowTitle(window.id) };
      if (!readable(window)) return Effect.succeed(found);
      // What was read before an app stopped answering stays in `found`.
      return reading<PickDescription>(
        found,
        Effect.fnUntraced(function* (refs) {
          const app = refs.own(native().createApplication(window.pid));
          if (!app) return found;
          const focused = yield* attribute(refs, app, "AXFocusedUIElement");
          // The focus in a password field: no selection of this app is safe to read.
          let secure = focused ? yield* isSecure(refs, focused) : false;
          let selection: string | null = null;
          let webArea: Ref | null = null;
          let element = yield* elementAt(refs, app, point);
          for (let depth = 0; element && depth < MAX_DEPTH; depth += 1) {
            const role: string | null = yield* text(refs, element, "AXRole");
            if (role === "AXWindow") {
              found.windowTitle ??= yield* text(refs, element, "AXTitle");
              found.pageUrl ??= yield* text(refs, element, "AXDocument");
            }
            if (WINDOW_ROLES.has(role ?? "")) break;
            if (depth === 0) secure ||= yield* isSecure(refs, element);
            found.label ||= (yield* text(refs, element, "AXTitle")) || (yield* text(refs, element, "AXDescription"));
            if (depth === 0) found.label ||= yield* text(refs, element, "AXRoleDescription");
            // Up to the web area. Its page can hold more frames, whose text the user did not point at.
            if (!secure && !selection && !webArea) selection = yield* text(refs, element, "AXSelectedText");
            if (role === "AXWebArea") {
              // A frame is a web area in the web area of its page. The page is the outer one.
              webArea = element;
              found.pageUrl = (yield* text(refs, element, "AXURL")) || found.pageUrl;
              found.pageTitle = (yield* text(refs, element, "AXTitle")) || found.pageTitle;
            }
            element = yield* attribute(refs, element, "AXParent");
          }
          if (secure) return found;
          if (!selection && webArea) selection = yield* markedText(refs, webArea);
          // The focus can be in another window of the app, whose text the user did not point at.
          if (!selection && focused && (yield* isInWindow(refs, focused, window))) {
            selection = yield* text(refs, focused, "AXSelectedText");
          }
          found.selectedText = selection;
          return found;
        }),
      );
    });

  const isSecure = Effect.fnUntraced(function* (refs: OwnedRefs, element: Ref) {
    return (
      (yield* text(refs, element, "AXSubrole")) === SECURE_FIELD ||
      (yield* text(refs, element, "AXRole")) === SECURE_FIELD
    );
  });

  /** WebKit gives the selection of a page as a marker range, not as `AXSelectedText`. */
  const markedText = Effect.fnUntraced(function* (refs: OwnedRefs, webArea: Ref) {
    const range = yield* attribute(refs, webArea, "AXSelectedTextMarkerRange");
    if (!range) return null;
    const out: [Ref | null] = [null];
    const error = yield* call(native().copyParameterized, webArea, key("AXStringForTextMarkerRange"), range, out);
    return error === 0 ? textOf(refs.own(out[0])) : null;
  });

  const isInWindow = Effect.fnUntraced(function* (refs: OwnedRefs, element: Ref, window: PickWindow) {
    const owner = yield* attribute(refs, element, "AXWindow");
    const frame = owner ? yield* frameOf(refs, owner) : null;
    return frame !== null && sameRect(frame, window.bounds);
  });

  /** Reads the window list. `read` gets borrowed dictionaries: they end with the list. */
  function windowList<A>(option: number, relativeTo: number, read: (dictionary: Ref) => A | null): A[] {
    const { windowList: copy, arrayCount, arrayItem, release } = native();
    const list: Ref | null = copy(option, relativeTo);
    if (!list) return [];
    try {
      const found: A[] = [];
      for (let index = 0, count = Number(arrayCount(list)); index < count; index += 1) {
        const value = read(arrayItem(list, index));
        if (value !== null) found.push(value);
      }
      return found;
    } finally {
      release(list);
    }
  }

  const valueIn = (dictionary: Ref, name: string): Ref | null => native().dictionaryValue(dictionary, key(name));

  function integerIn(dictionary: Ref, name: string): number | null {
    const value = valueIn(dictionary, name);
    const out = [0];
    return value && native().integerValue(value, NUMBER_INT64, out) ? Number(out[0]) : null;
  }

  function windowTitle(id: number): string | null {
    return (
      windowList(ONE_WINDOW, id, (dictionary) =>
        integerIn(dictionary, "kCGWindowNumber") === id ? stringOf(valueIn(dictionary, "kCGWindowName")) : null,
      )[0] ?? null
    );
  }

  function windows(): PickWindow[] {
    const displays = displayBounds();
    return windowList(WINDOWS_ON_SCREEN, 0, (dictionary) => {
      const layer = integerIn(dictionary, "kCGWindowLayer");
      if (layer === null || (layer !== NORMAL_LAYER && !RAISED_LAYERS.has(layer))) return null;
      const id = integerIn(dictionary, "kCGWindowNumber");
      const pid = integerIn(dictionary, "kCGWindowOwnerPID");
      const boundsValue = valueIn(dictionary, "kCGWindowBounds");
      const frame = { origin: { x: 0, y: 0 }, size: { width: 0, height: 0 } };
      if (id === null || pid === null || !boundsValue || !native().rectValue(boundsValue, frame)) return null;
      const alphaValue = valueIn(dictionary, "kCGWindowAlpha");
      const alpha = [1];
      if (alphaValue) native().doubleValue(alphaValue, NUMBER_DOUBLE, alpha);
      const bounds = { ...frame.origin, ...frame.size };
      if ((alpha[0] ?? 1) < MIN_ALPHA) return null;
      if (bounds.width < MIN_WINDOW_SIZE.width || bounds.height < MIN_WINDOW_SIZE.height) return null;
      if (
        layer !== NORMAL_LAYER &&
        displays.some(
          (display) =>
            bounds.width >= display.width * MAX_RAISED_SHARE && bounds.height >= display.height * MAX_RAISED_SHARE,
        )
      )
        return null;
      return {
        id,
        pid,
        appName: stringOf(valueIn(dictionary, "kCGWindowOwnerName")) ?? "",
        bounds,
        captureBounds: bounds,
        ownWindow: pid === process.pid,
      };
    });
  }

  function windowAt(at: PickPoint, listed: readonly PickWindow[]): PickWindow | null | undefined {
    const { windowNumberAt } = native();
    const primary = displayBounds().find(({ x, y }) => x === 0 && y === 0);
    if (!windowNumberAt || !primary) return undefined;
    // AppKit counts from the bottom of the primary display.
    const point = { x: at.x, y: primary.height - at.y };
    let below = 0;
    for (let count = 0; count < MAX_HIT_WINDOWS; count += 1) {
      below = windowNumberAt(point, below);
      if (below <= 0) return null;
      const window = listed.find(({ id }) => id === below);
      if (window) return window;
    }
    return null;
  }

  /** `desktopCapturer` lists only windows on the normal level: no palette, panel or menu. */
  function windowPixels(window: PickWindow): WindowPixels | null {
    const { windowImage, imageWidth, imageHeight, createColorSpace, createBitmap, drawImage, release } = native();
    const image: Ref | null = windowImage?.(NO_RECT, ONE_WINDOW, window.id, WINDOW_IMAGE);
    if (!image) return null;
    const space: Ref = createColorSpace();
    try {
      const width = Number(imageWidth(image));
      const height = Number(imageHeight(image));
      const pixels = Buffer.alloc(width * height * 4);
      const bitmap: Ref | null = createBitmap(pixels, width, height, 8, width * 4, space, BGRA_PREMULTIPLIED);
      if (!bitmap) return null;
      drawImage(bitmap, { origin: { x: 0, y: 0 }, size: { width, height } }, image);
      release(bitmap);
      return { pixels, width, height };
    } finally {
      release(space);
      release(image);
    }
  }

  /** The window of the Dock has the size of the display, so the place of the bar comes from Accessibility. */
  const dock = (): Effect.Effect<Rectangle | null> =>
    Effect.suspend(() => {
      const [pid] = windowList(WINDOWS_ON_SCREEN, 0, (dictionary) =>
        integerIn(dictionary, "kCGWindowLayer") === DOCK_LAYER ? integerIn(dictionary, "kCGWindowOwnerPID") : null,
      );
      if (pid === undefined || native().isTrusted() !== true) return Effect.succeed(null);
      return reading<Rectangle | null>(
        null,
        Effect.fnUntraced(function* (refs) {
          const app = refs.own(native().createApplication(pid));
          const children = app ? yield* attribute(refs, app, "AXChildren") : null;
          if (!children || Number(native().arrayCount(children)) === 0) return null;
          const bar = yield* frameOf(refs, native().arrayItem(children, 0));
          return bar && toDisplayEdge(bar, displayBounds());
        }),
      );
    });

  function iconSource(window: PickWindow): AppIconSource | null {
    const buffer = Buffer.alloc(4096);
    const length = Number(native().processPath(window.pid, buffer, buffer.length));
    const path = length > 0 ? applicationBundlePath(buffer.toString("utf8", 0, length), "darwin") : null;
    return path ? { kind: "bundle", path } : null;
  }

  function release(): void {
    if (!loaded) return;
    const { createApplication, setAttribute, booleanFalse, release: releaseRef } = loaded;
    for (const pid of askedForTree) {
      const app: Ref | null = createApplication(pid);
      if (!app) continue;
      // On a worker thread, because the app can hang or be gone.
      setAttribute.async(app, key("AXManualAccessibility"), booleanFalse, () => releaseRef(app));
    }
    askedForTree.clear();
    leftAlone.clear();
  }

  return {
    canReadItems: () => native().isTrusted() === true,
    windows,
    windowAt,
    itemAt,
    describe,
    dock,
    iconSource,
    windowPixels,
    release,
  };
}

/** With the gap between the Dock and the edge of its display, which also belongs to the Dock. */
function toDisplayEdge(bar: Rectangle, displays: Rectangle[]): Rectangle {
  const display = displays.find((bounds) => rectIntersection(bounds, bar));
  if (!display) return bar;
  const near = (gap: number) => (gap > 0 && gap <= DOCK_MARGIN ? gap : 0);
  const left = near(bar.x - display.x);
  const right = near(display.x + display.width - bar.x - bar.width);
  const bottom = near(display.y + display.height - bar.y - bar.height);
  return { x: bar.x - left, y: bar.y, width: bar.width + left + right, height: bar.height + bottom };
}

/** Accessibility and CoreGraphics can differ by a part of a point. */
function sameRect(left: Rectangle, right: Rectangle): boolean {
  return (
    Math.abs(left.x - right.x) <= 1 &&
    Math.abs(left.y - right.y) <= 1 &&
    Math.abs(left.width - right.width) <= 1 &&
    Math.abs(left.height - right.height) <= 1
  );
}
