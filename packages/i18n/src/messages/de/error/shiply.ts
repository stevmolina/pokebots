import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Ein Chat aus einer anderen App kann keine Geräte verwenden.",
  "error.shiply.agentNotLinked":
    "Die anfragende Person hat kein verknüpftes Shiply-Konto. Sie kann eines unter Geräte verknüpfen.",
  "error.shiply.agentSeveralPeople":
    "In diesem Durchgang haben mehrere Personen angefragt, daher kann der Agent kein Shiply-Konto verwenden. Eine Person muss die Anfrage senden.",
  "error.shiply.badAnswer": "Shiply hat eine Antwort gesendet, die diese App nicht lesen kann.",
  "error.shiply.codeExpired": "Der Verknüpfungscode ist abgelaufen. Starte die Verknüpfung erneut.",
  "error.shiply.costChanged": "Die Kosten des Geräts haben sich geändert. Lies sie erneut, bevor du zustimmst.",
  "error.shiply.failed": "Der Shiply-Vorgang ist fehlgeschlagen.",
  "error.shiply.linkDenied": "Die Verknüpfung wurde auf der Shiply-Seite abgelehnt.",
  "error.shiply.linkExpired": "Die Shiply-Verknüpfung ist beendet. Verknüpfe dein Konto erneut.",
  "error.shiply.linkFailed": "Die Shiply-Verknüpfung konnte auf diesem Computer nicht gespeichert werden.",
  "error.shiply.linkRevoked": "Diese Verknüpfung wurde in Shiply entfernt. Verknüpfe dein Konto erneut.",
  "error.shiply.notLinked": "Kein Shiply-Konto ist verknüpft.",
  "error.shiply.offerOff": "Dieser Computer bietet seine Geräte nicht an. Aktiviere das unter Geräte.",
  "error.shiply.offerUnsupported": "Dieser Computer hat keine Simulatoren zum Anbieten.",
  "error.shiply.offline": "Shiply ist nicht erreichbar. Versuche es später erneut.",
  "error.shiply.ownerOnly": "Nur die Person, der dieser Computer gehört, kann seine Geräte anbieten.",
  "error.shiply.refused": "Shiply hat die Anfrage abgelehnt ({code}).",
  "error.shiply.replayNotReady": "Die Aufzeichnung ist noch nicht bereit.",
  "error.shiply.requestEnded": "Diese Freigabeanfrage ist beendet. Starte das Gerät erneut.",
  "error.shiply.requestNotFound": "Diese Freigabeanfrage wurde nicht gefunden.",
  "error.shiply.unavailable": "Shiply ist auf diesem Server nicht verfügbar.",
} as const satisfies PartialTranslation<typeof source>;
