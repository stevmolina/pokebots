import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/** What an overlay of the screen picker reaches in main. It has no provider tree, so this is a module. */
export interface ScreenPickerPort {
  screenPicker: PokebotsDesktopApi["screenPicker"];
}

/** Read on each call: stories replace `window.pokebots` per case. */
export function screenPickerPort(): ScreenPickerPort {
  return window.pokebots;
}
