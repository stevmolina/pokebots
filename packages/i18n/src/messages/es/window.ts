import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "Host local de Pokebots",
  "window.localClientTitle": "Cliente local de Pokebots",
  "window.additionalTitle": "Pokebots · Ventana {number}",
  "window.computerUsePermissionTitle": "Activar el uso del equipo",
} as const satisfies PartialTranslation<typeof source>;
