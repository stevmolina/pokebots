import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "Pokebots — host locale",
  "window.localClientTitle": "Pokebots — client locale",
  "window.additionalTitle": "Pokebots · Finestra {number}",
  "window.computerUsePermissionTitle": "Attiva il Controllo del computer",
} as const satisfies PartialTranslation<typeof source>;
