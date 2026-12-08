import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.scope": "Buscar en",
  "mobile.brain.add": "Agregar",
  "mobile.brain.noResults": "No hay coincidencias.",
  "mobile.brain.back": "Volver a resultados",
  "mobile.brain.manageFact": "Gestionar dato",
} as const satisfies PartialTranslation<typeof source>;
