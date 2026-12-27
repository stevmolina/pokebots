import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Seguimiento de código",
  "status.coding.ask.noPullRequest":
    "El agente se detuvo, pero no hay ningún pull request para este trabajo. El host lo despertó {attempts} veces sin avances. Dile qué hacer ahora o cancela el trabajo.",
  "status.coding.ask.notMerged":
    "{pullRequests} no está fusionado en {base}. El host despertó al agente {attempts} veces sin avances. Puedes fusionarlo en GitHub o decirle al agente qué lo bloquea.",
  "status.coding.ask.draft":
    "{pullRequests} sigue siendo un borrador. El host despertó al agente {attempts} veces sin avances. Dile qué falta o marca el pull request como listo en GitHub.",
  "status.coding.ask.checksFailed":
    "Las comprobaciones de {pullRequests} fallan y el agente no pudo corregirlas en {attempts} intentos. Dile cómo continuar o corrige las comprobaciones en GitHub.",
  "status.coding.ask.conflict":
    "{pullRequests} tiene conflictos de fusión y el agente no pudo resolverlos en {attempts} intentos. Dile qué cambios conservar o resuélvelos en GitHub.",
  "status.coding.ask.changesRequested":
    "Un revisor pidió cambios en {pullRequests} y el agente no avanzó en {attempts} intentos. Dile cómo responder a la revisión.",
  "status.coding.ask.closed":
    "{pullRequests} se cerró sin fusionarse. Vuelve a abrirlo en GitHub, dile al agente que abra uno nuevo o cancela el trabajo.",
  "status.coding.ask.wrongBase":
    "{pullRequests} no va a {base}, así que el trabajo aún no está ahí. Dile al agente qué rama debe tener el trabajo.",
  "status.coding.ask.waitingChecks":
    "GitHub sigue esperando las comprobaciones de {pullRequests} después de más de {hours} horas. Mira las comprobaciones en GitHub o dile al agente qué hacer.",
  "status.coding.ask.waitingReview":
    "GitHub necesita una revisión que apruebe {pullRequests} antes de fusionarlo. El agente no puede aprobar su propio trabajo. Apruébalo en GitHub y el host continuará sin una respuesta aquí.",
  "status.coding.ask.githubUnreadable":
    "El host no pudo leer {pullRequests} en GitHub durante {minutes} minutos. Comprueba que GitHub esté conectado y que pueda abrir este repositorio. El host volverá a intentarlo solo.",
  "status.coding.ask.deployment":
    "El código de {pullRequests} está fusionado, pero nada demuestra que esté desplegado. Comprueba la versión en ejecución y responde aquí.",
  "status.coding.ask.report":
    "El trabajo está completo en GitHub: {pullRequests}. El agente no te informó del resultado. Pregúntale de nuevo o cierra este trabajo.",
  "status.coding.ask.tooManyTurns":
    "El host despertó al agente {attempts} veces desde tu último mensaje y el trabajo sigue sin completarse. Falta ahora: {pullRequests}. Dile al agente cómo continuar o cancela el trabajo.",
  "status.coding.answer.tryAgain": "Reintentar",
  "status.coding.answer.checkAgain": "Comprobar de nuevo",
  "status.coding.answer.leaveOpen": "Dejar abierto el pull request",
  "status.coding.answer.cancel": "Cancelar este trabajo",
  "status.coding.answer.itIsLive": "Ya está en producción",
  "status.coding.answer.markDone": "Cerrar este trabajo como hecho",
  "status.coding.value.defaultBranch": "la rama predeterminada",
  "status.coding.value.noPullRequest": "un pull request",
} as const satisfies PartialTranslation<typeof source>;
