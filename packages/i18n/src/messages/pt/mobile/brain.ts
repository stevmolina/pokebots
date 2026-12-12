import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/brain";

export const messages = {
  "mobile.brain.topics": "Buscar por assunto",
  "mobile.brain.factsHint":
    "Busque fatos que seus agentes podem usar. Abra um fato para ver a fonte, editar ou excluir.",
  "mobile.brain.facts": "Fatos",
} as const satisfies PartialTranslation<typeof source>;
