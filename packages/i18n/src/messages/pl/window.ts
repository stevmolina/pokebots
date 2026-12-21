import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "Pokebots – lokalny host",
  "window.localClientTitle": "Pokebots – lokalny klient",
  "window.additionalTitle": "Pokebots · Okno {number}",
  "window.computerUsePermissionTitle": "Włącz Sterowanie komputerem",
} as const satisfies PartialTranslation<typeof source>;
