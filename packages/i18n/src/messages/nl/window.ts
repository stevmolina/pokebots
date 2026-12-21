import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "Lokale Pokebots-host",
  "window.localClientTitle": "Lokale Pokebots-client",
  "window.additionalTitle": "Pokebots · Venster {number}",
  "window.computerUsePermissionTitle": "Zet Computerbesturing aan",
} as const satisfies PartialTranslation<typeof source>;
