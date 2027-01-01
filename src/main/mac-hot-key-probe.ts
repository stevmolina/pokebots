// Reads whether another app holds a shortcut for itself alone on macOS. The system then gives the key only to
// that app, but Electron registers the shortcut with success. Only a request for the key alone gets the error.
//
// Two apps that both share a shortcut both get it. macOS tells no app about that.

import { createRequire } from "node:module";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import type * as Koffi from "koffi";

const logger = createPokebotsLogger("mac-hot-key-probe");

const requireModule = createRequire(import.meta.url);

const EVENT_HOT_KEY_EXISTS = -9878;
const EXCLUSIVE = 1;
const PROBE_ID = { signature: 0x51434854, id: 1 };

/** Carbon modifier bits. */
const MODIFIERS: Readonly<Record<string, number>> = { Command: 0x100, Shift: 0x200, Alt: 0x800, Control: 0x1000 };

/** The virtual key codes of the letters and digits, which each have one place on an ANSI keyboard. */
const LETTERS_AND_DIGITS = new Map(
  Object.entries({
    A: 0,
    S: 1,
    D: 2,
    F: 3,
    H: 4,
    G: 5,
    Z: 6,
    X: 7,
    C: 8,
    V: 9,
    B: 11,
    Q: 12,
    W: 13,
    E: 14,
    R: 15,
    Y: 16,
    T: 17,
    O: 31,
    U: 32,
    I: 34,
    P: 35,
    L: 37,
    J: 38,
    K: 40,
    N: 45,
    M: 46,
    1: 18,
    2: 19,
    3: 20,
    4: 21,
    6: 22,
    5: 23,
    9: 25,
    7: 26,
    8: 28,
    0: 29,
  }),
);
const NAMED = new Map(
  Object.entries({
    Space: 49,
    Left: 123,
    Right: 124,
    Down: 125,
    Up: 126,
    Home: 115,
    End: 119,
    PageUp: 116,
    PageDown: 121,
    Delete: 117,
    F1: 122,
    F2: 120,
    F3: 99,
    F4: 118,
    F5: 96,
    F6: 97,
    F7: 98,
    F8: 100,
    F9: 101,
    F10: 109,
    F11: 103,
    F12: 111,
  }),
);

type Ref = bigint;

function loadNative() {
  const koffi: typeof Koffi = requireModule("koffi");
  const carbon = koffi.load("/System/Library/Frameworks/Carbon.framework/Carbon");
  const hotKeyId = koffi.struct({ signature: "uint32_t", id: "uint32_t" });
  return {
    target: carbon.func("void *GetApplicationEventTarget()"),
    register: carbon.func("RegisterEventHotKey", "int32_t", [
      "uint32_t",
      "uint32_t",
      hotKeyId,
      "void *",
      "uint32_t",
      koffi.out(koffi.pointer("void *")),
    ]),
    unregister: carbon.func("int32_t UnregisterEventHotKey(void *hotKey)"),
  };
}

let native: ReturnType<typeof loadNative> | null = null;

/** False also for a key without a known code: the shortcut then counts as free, as Electron says. */
export function isHotKeyHeldAlone(accelerator: string): boolean {
  const parts = accelerator.split("+");
  const name = parts.at(-1) ?? "";
  const code = NAMED.get(name) ?? LETTERS_AND_DIGITS.get(name);
  if (code === undefined) return false;
  const modifiers = parts.slice(0, -1).reduce((bits, part) => bits | (MODIFIERS[part] ?? 0), 0);
  try {
    native ??= loadNative();
    const hotKey: [Ref | null] = [null];
    const error = native.register(code, modifiers, PROBE_ID, native.target(), EXCLUSIVE, hotKey);
    if (error === 0 && hotKey[0]) native.unregister(hotKey[0]);
    return error === EVENT_HOT_KEY_EXISTS;
  } catch (error) {
    // The shortcut must work also when this question cannot be asked.
    logger.warn("Unable to ask macOS about a shortcut:", toLogValue(error));
    return false;
  }
}
