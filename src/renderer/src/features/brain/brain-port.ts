import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

interface BrainPort {
  brain: PokebotsDesktopApi["brain"];
  agent: Pick<PokebotsDesktopApi["agent"], "listMcpServers">;
  openUrl: PokebotsDesktopApi["openUrl"];
}
export function brainPort(): BrainPort {
  return window.pokebots;
}
