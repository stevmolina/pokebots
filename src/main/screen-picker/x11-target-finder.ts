// Finds windows on X11 and XWayland. It gives windows only: X11 knows nothing of the items in them.
//
// It uses libxcb, which Chromium itself links, and not libX11. A window can close between two requests,
// and libX11 gives that error to one handler of the whole process, whose default ends the process. In
// libxcb the error belongs to its own request. The connection is separate from the one of Chromium.

import { createRequire } from "node:module";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import type { Rectangle } from "electron";
import type * as Koffi from "koffi";
import { type AppIconSource, type NativeTargetFinder, NO_DESCRIPTION, type PickWindow } from "./native-target-finder";

const logger = createPokebotsLogger("screen-picker");
const requireModule = createRequire(import.meta.url);

type Ref = bigint;
interface Cookie {
  sequence: number;
}

const ANY_TYPE = 0;
/** In units of 4 bytes, as X11 counts the length of a property. */
const PROPERTY_LENGTH = 1024;
/** Some icon sets hold a 512 px picture. */
const ICON_LENGTH = 400_000;
const PROPERTY_VALUE_OFFSET = 32;
const GEOMETRY_REPLY_SIZE = 24;
const TRANSLATE_REPLY_SIZE = 16;
const ATTRIBUTES_REPLY_SIZE = 44;
const MAP_STATE_OFFSET = 26;
const VIEWABLE = 2;
const ALL_DESKTOPS = 0xffffffff;
const MIN_WINDOW_SIZE = 20;
const ICON_SIZE = 64;

function loadNative() {
  const koffi: typeof Koffi = requireModule("koffi");
  const xcb = koffi.load("libxcb.so.1");
  // The functions of the process, and not of `libc.so.6`: Electron has its own `malloc`, which libxcb uses
  // for its replies. The `free` of glibc hangs on that memory.
  const loaded = koffi.load(null);
  const cookie = koffi.struct({ sequence: "unsigned int" });
  const roots = koffi.struct({ data: "void *", rem: "int", index: "int" });
  const out = koffi.out("void **");
  return {
    connect: xcb.func("void *xcb_connect(const char *display, _Out_ int *screen)"),
    connectionError: xcb.func("int xcb_connection_has_error(void *connection)"),
    disconnect: xcb.func("void xcb_disconnect(void *connection)"),
    setup: xcb.func("void *xcb_get_setup(void *connection)"),
    roots: xcb.func("xcb_setup_roots_iterator", roots, ["void *"]),
    internAtom: xcb.func("xcb_intern_atom", cookie, ["void *", "uint8_t", "uint16_t", "const char *"]),
    internAtomReply: xcb.func("xcb_intern_atom_reply", "void *", ["void *", cookie, out]),
    property: xcb.func("xcb_get_property", cookie, [
      "void *",
      "uint8_t",
      "uint32_t",
      "uint32_t",
      "uint32_t",
      "uint32_t",
      "uint32_t",
    ]),
    propertyReply: xcb.func("xcb_get_property_reply", "void *", ["void *", cookie, out]),
    geometry: xcb.func("xcb_get_geometry", cookie, ["void *", "uint32_t"]),
    geometryReply: xcb.func("xcb_get_geometry_reply", "void *", ["void *", cookie, out]),
    translate: xcb.func("xcb_translate_coordinates", cookie, ["void *", "uint32_t", "uint32_t", "int16_t", "int16_t"]),
    translateReply: xcb.func("xcb_translate_coordinates_reply", "void *", ["void *", cookie, out]),
    attributes: xcb.func("xcb_get_window_attributes", cookie, ["void *", "uint32_t"]),
    attributesReply: xcb.func("xcb_get_window_attributes_reply", "void *", ["void *", cookie, out]),
    free: loaded.func("void free(void *memory)"),
    // `koffi.view` ends the process in Electron, whose V8 refuses memory from outside its own heap.
    copy: loaded.func("void *memcpy(_Out_ uint8_t *target, void *source, size_t size)"),
    numberAt: (memory: Ref): number => koffi.decode(memory, "uint32_t"),
  };
}

type Native = ReturnType<typeof loadNative>;
type ReplyFunction = Native["propertyReply"];

interface Property {
  /** 8, 16 or 32 bits for each value. 0 when the window does not have the property. */
  format: number;
  bytes: Buffer;
}

const ATOMS = [
  "_NET_CLIENT_LIST_STACKING",
  "_NET_CURRENT_DESKTOP",
  "_NET_WM_NAME",
  "WM_NAME",
  "WM_CLASS",
  "_NET_WM_PID",
  "_NET_WM_DESKTOP",
  "_NET_WM_STATE",
  "_NET_WM_STATE_HIDDEN",
  "_NET_WM_WINDOW_TYPE",
  "_NET_WM_WINDOW_TYPE_DESKTOP",
  "_NET_WM_WINDOW_TYPE_DOCK",
  "_NET_FRAME_EXTENTS",
  "_GTK_FRAME_EXTENTS",
  "_NET_WM_ICON",
] as const;
type AtomName = (typeof ATOMS)[number];

interface Connection {
  native: Native;
  pointer: Ref;
  root: number;
  atoms: ReadonlyMap<AtomName, number>;
}

export interface X11TargetFinderOptions {
  /** X11 gives pixels. Electron gives DIP. */
  toDip: (rect: Rectangle) => Rectangle;
}

export function createX11TargetFinder({ toDip }: X11TargetFinderOptions): NativeTargetFinder {
  let connection: Connection | null = null;

  /** A connection that the server closed is opened again. */
  function connected(): Connection {
    if (connection && connection.native.connectionError(connection.pointer) === 0) return connection;
    if (connection) connection.native.disconnect(connection.pointer);
    const native = connection?.native ?? loadNative();
    connection = null;
    const pointer: Ref = native.connect(null, [0]);
    if (native.connectionError(pointer) !== 0) {
      native.disconnect(pointer);
      throw new Error("The X11 display does not answer.");
    }
    // An X server has one screen for all monitors. `root` is the first field of a screen.
    const root = native.numberAt(native.roots(native.setup(pointer)).data);
    const cookies = ATOMS.map((name) => native.internAtom(pointer, 0, name.length, name));
    const atoms = new Map(
      ATOMS.map((name, index) => {
        const answer = reply(native, pointer, native.internAtomReply, cookies[index], 12);
        return [name, answer?.readUInt32LE(8) ?? 0];
      }),
    );
    connection = { native, pointer, root, atoms };
    return connection;
  }

  /** The reply of a request, or null when its window is gone. Frees the memory of the reply. */
  function reply(native: Native, pointer: Ref, read: ReplyFunction, cookie: Cookie, size: number): Buffer | null {
    const error: [Ref | null] = [null];
    const answer: Ref | null = read(pointer, cookie, error);
    if (error[0]) native.free(error[0]);
    if (!answer) return null;
    try {
      return bytesAt(native, answer, size);
    } finally {
      native.free(answer);
    }
  }

  function requestProperty(
    { native, pointer, atoms }: Connection,
    window: number,
    name: AtomName,
    length: number,
  ): Cookie {
    return native.property(pointer, 0, window, atoms.get(name), ANY_TYPE, 0, length);
  }

  function readProperty({ native, pointer }: Connection, cookie: Cookie): Property {
    const error: [Ref | null] = [null];
    const answer: Ref | null = native.propertyReply(pointer, cookie, error);
    if (error[0]) native.free(error[0]);
    if (!answer) return { format: 0, bytes: Buffer.alloc(0) };
    try {
      const head = bytesAt(native, answer, PROPERTY_VALUE_OFFSET);
      const format = head.readUInt8(1);
      const size = head.readUInt32LE(16) * (format / 8);
      const whole = bytesAt(native, answer, PROPERTY_VALUE_OFFSET + size);
      return { format, bytes: whole.subarray(PROPERTY_VALUE_OFFSET) };
    } finally {
      native.free(answer);
    }
  }

  function windows(): PickWindow[] {
    const current = connected();
    const { native, pointer, root, atoms } = current;
    const listCookie = requestProperty(current, root, "_NET_CLIENT_LIST_STACKING", PROPERTY_LENGTH);
    const desktopCookie = requestProperty(current, root, "_NET_CURRENT_DESKTOP", 1);
    const ids = numbers(readProperty(current, listCookie)).reverse();
    const desktop = numbers(readProperty(current, desktopCookie))[0];
    // All requests go out before the first reply is read, so the list costs one round trip.
    const requests = ids.map((id) => ({
      id,
      geometry: native.geometry(pointer, id),
      position: native.translate(pointer, id, root, 0, 0),
      attributes: native.attributes(pointer, id),
      type: requestProperty(current, id, "_NET_WM_WINDOW_TYPE", 16),
      state: requestProperty(current, id, "_NET_WM_STATE", 32),
      desktop: requestProperty(current, id, "_NET_WM_DESKTOP", 1),
      pid: requestProperty(current, id, "_NET_WM_PID", 1),
      appClass: requestProperty(current, id, "WM_CLASS", 128),
      frame: requestProperty(current, id, "_NET_FRAME_EXTENTS", 4),
      shadow: requestProperty(current, id, "_GTK_FRAME_EXTENTS", 4),
    }));
    const found: PickWindow[] = [];
    for (const request of requests) {
      const geometry = reply(native, pointer, native.geometryReply, request.geometry, GEOMETRY_REPLY_SIZE);
      const position = reply(native, pointer, native.translateReply, request.position, TRANSLATE_REPLY_SIZE);
      const attributes = reply(native, pointer, native.attributesReply, request.attributes, ATTRIBUTES_REPLY_SIZE);
      const types = numbers(readProperty(current, request.type));
      const states = numbers(readProperty(current, request.state));
      const onDesktop = numbers(readProperty(current, request.desktop))[0];
      const pid = numbers(readProperty(current, request.pid))[0] ?? 0;
      const appClass = strings(readProperty(current, request.appClass));
      const frame = numbers(readProperty(current, request.frame));
      const shadow = numbers(readProperty(current, request.shadow));
      if (!geometry || !position || attributes?.readUInt8(MAP_STATE_OFFSET) !== VIEWABLE) continue;
      if (
        types.includes(atoms.get("_NET_WM_WINDOW_TYPE_DESKTOP") ?? 0) ||
        types.includes(atoms.get("_NET_WM_WINDOW_TYPE_DOCK") ?? 0)
      )
        continue;
      if (states.includes(atoms.get("_NET_WM_STATE_HIDDEN") ?? 0)) continue;
      if (onDesktop !== undefined && desktop !== undefined && onDesktop !== ALL_DESKTOPS && onDesktop !== desktop)
        continue;
      const content = {
        x: position.readInt16LE(12),
        y: position.readInt16LE(14),
        width: geometry.readUInt16LE(16),
        height: geometry.readUInt16LE(18),
      };
      // The window manager draws a title bar around the window. A GTK app draws its own, with a shadow
      // that is a part of its window.
      const visible = grow(grow(content, frame, 1), shadow, -1);
      if (visible.width < MIN_WINDOW_SIZE || visible.height < MIN_WINDOW_SIZE) continue;
      found.push({
        id: request.id,
        pid,
        appName: appClass[1] || appClass[0] || "",
        bounds: toDip(visible),
        captureBounds: toDip(content),
        ownWindow: pid === process.pid,
      });
    }
    return found;
  }

  function windowTitle(id: number): string | null {
    const current = connected();
    const name = requestProperty(current, id, "_NET_WM_NAME", PROPERTY_LENGTH);
    const legacyName = requestProperty(current, id, "WM_NAME", PROPERTY_LENGTH);
    const title = readProperty(current, name).bytes.toString("utf8");
    return title || readProperty(current, legacyName).bytes.toString("latin1") || null;
  }

  function iconSource(window: PickWindow): AppIconSource | null {
    const current = connected();
    const values = readProperty(current, requestProperty(current, window.id, "_NET_WM_ICON", ICON_LENGTH));
    return suitableIcon(numbers(values));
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
      Effect.try({
        try: () => ({ ...NO_DESCRIPTION, windowTitle: windowTitle(window.id) }),
        catch: (cause) => cause,
      }).pipe(Effect.catch(() => Effect.succeed(NO_DESCRIPTION))),
    iconSource,
    release: () => undefined,
  };
}

function bytesAt(native: Native, memory: Ref, size: number): Buffer {
  const bytes = Buffer.alloc(size);
  native.copy(bytes, memory, size);
  return bytes;
}

function numbers({ format, bytes }: Property): number[] {
  if (format !== 32) return [];
  return Array.from({ length: Math.floor(bytes.length / 4) }, (_, index) => bytes.readUInt32LE(index * 4));
}

/** The NUL-separated strings of a property. */
function strings({ bytes }: Property): string[] {
  return bytes.toString("utf8").split("\0");
}

/** `extents` are left, right, top, bottom. */
function grow(rect: Rectangle, extents: number[], sign: 1 | -1): Rectangle {
  const [left = 0, right = 0, top = 0, bottom = 0] = extents;
  return {
    x: rect.x - sign * left,
    y: rect.y - sign * top,
    width: rect.width + sign * (left + right),
    height: rect.height + sign * (top + bottom),
  };
}

/** `_NET_WM_ICON` is a row of pictures: width, height, then ARGB values. */
function suitableIcon(values: number[]): AppIconSource | null {
  let best: { width: number; height: number; start: number } | null = null;
  for (let index = 0; index + 2 < values.length; ) {
    const width = values[index] ?? 0;
    const height = values[index + 1] ?? 0;
    const start = index + 2;
    if (width <= 0 || height <= 0 || start + width * height > values.length) break;
    const better = !best || (best.width < ICON_SIZE ? width > best.width : width >= ICON_SIZE && width < best.width);
    if (better) best = { width, height, start };
    index = start + width * height;
  }
  if (!best) return null;
  const pixels = Buffer.alloc(best.width * best.height * 4);
  // ARGB as a little-endian number has the byte order B, G, R, A.
  for (let index = 0; index < best.width * best.height; index += 1)
    pixels.writeUInt32LE(values[best.start + index] ?? 0, index * 4);
  return { kind: "bitmap", pixels, width: best.width, height: best.height };
}
