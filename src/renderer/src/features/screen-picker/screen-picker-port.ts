import type { OpenBotDesktopApi } from "@pokebots/contracts/ipc";

/** What an overlay of the screen picker reaches in main. It has no provider tree, so this is a module. */
export interface ScreenPickerPort {
  screenPicker: OpenBotDesktopApi["screenPicker"];
}

/** Read on each call: stories replace `window.openbot` per case. */
export function screenPickerPort(): ScreenPickerPort {
  return window.openbot;
}
