import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  // Native window titles.
  "window.localHostTitle": "Pokebots – Hôte local",
  "window.localClientTitle": "Pokebots – Client local",
  "window.additionalTitle": "Pokebots · Fenêtre {number}",
  "window.computerUsePermissionTitle": "Activer Computer Use",
} as const satisfies PartialTranslation<typeof source>;
