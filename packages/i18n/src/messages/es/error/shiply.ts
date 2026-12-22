import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Un chat de otra app no puede usar dispositivos.",
  "error.shiply.agentNotLinked":
    "La persona que lo pidió no tiene una cuenta de Shiply vinculada. Puede vincular una en Dispositivos.",
  "error.shiply.agentSeveralPeople":
    "Varias personas pidieron algo en este turno, así que el agente no puede usar una cuenta de Shiply. Una sola persona debe enviar la solicitud.",
  "error.shiply.badAnswer": "Shiply envió una respuesta que esta app no puede leer.",
  "error.shiply.codeExpired": "El código de vinculación venció. Inicia la vinculación de nuevo.",
  "error.shiply.costChanged": "El costo del dispositivo cambió. Léelo de nuevo antes de aprobar.",
  "error.shiply.failed": "La operación de Shiply falló.",
  "error.shiply.linkDenied": "La vinculación se rechazó en la página de Shiply.",
  "error.shiply.linkExpired": "La vinculación con Shiply terminó. Vincula tu cuenta de nuevo.",
  "error.shiply.linkFailed": "No se pudo guardar la vinculación con Shiply en este equipo.",
  "error.shiply.linkRevoked": "Esta vinculación se quitó en Shiply. Vincula tu cuenta de nuevo.",
  "error.shiply.notLinked": "No hay ninguna cuenta de Shiply vinculada.",
  "error.shiply.offerOff": "Este equipo no ofrece sus dispositivos. Actívalo en Dispositivos.",
  "error.shiply.offerUnsupported": "Este equipo no tiene simuladores para ofrecer.",
  "error.shiply.offline": "No se puede conectar con Shiply. Inténtalo más tarde.",
  "error.shiply.ownerOnly": "Solo quien es propietario de este equipo puede ofrecer sus dispositivos.",
  "error.shiply.refused": "Shiply rechazó la solicitud ({code}).",
  "error.shiply.replayNotReady": "La grabación no está lista.",
  "error.shiply.requestEnded": "Esta solicitud de aprobación terminó. Inicia el dispositivo de nuevo.",
  "error.shiply.requestNotFound": "No se encontró esta solicitud de aprobación.",
  "error.shiply.unavailable": "Shiply no está disponible en este servidor.",
} as const satisfies PartialTranslation<typeof source>;
