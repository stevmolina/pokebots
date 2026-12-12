import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.scope": "Buscar en",
  "mobile.brain.add": "Agregar",
  "mobile.brain.noResults": "No hay coincidencias.",
  "mobile.brain.back": "Volver a resultados",
  "mobile.brain.manageFact": "Gestionar dato",
  "mobile.brain.topics": "Buscar por tema",
  "mobile.brain.factsHint":
    "Busca datos que tus agentes pueden usar. Abre un dato para ver su fuente, editarlo o eliminarlo.",
  "mobile.brain.facts": "Datos",
} as const satisfies PartialTranslation<typeof source>;
