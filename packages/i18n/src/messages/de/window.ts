import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "Lokaler Pokebots-Host",
  "window.localClientTitle": "Lokaler Pokebots-Client",
  "window.additionalTitle": "Pokebots · Fenster {number}",
  "window.computerUsePermissionTitle": "Computersteuerung aktivieren",
} as const satisfies PartialTranslation<typeof source>;
