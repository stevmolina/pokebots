/// <reference types="vite/client" />

import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

declare global {
  interface HighlightRegistry {
    set(name: string, highlight: Highlight): this;
    delete(name: string): boolean;
  }

  interface Window {
    pokebots: PokebotsDesktopApi;
  }
}
