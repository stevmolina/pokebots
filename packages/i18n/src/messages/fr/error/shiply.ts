import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Une discussion venant d’une autre application ne peut pas utiliser les appareils.",
  "error.shiply.agentNotLinked":
    "La personne qui a fait la demande n’a pas de compte Shiply associé. Elle peut en associer un dans Appareils.",
  "error.shiply.agentSeveralPeople":
    "Plusieurs personnes ont fait une demande dans ce tour : l’agent ne peut donc pas utiliser de compte Shiply. Une seule personne doit envoyer la demande.",
  "error.shiply.badAnswer": "Shiply a envoyé une réponse que cette application ne peut pas lire.",
  "error.shiply.codeExpired": "Le code d’association a expiré. Relancez l’association.",
  "error.shiply.costChanged": "Le coût de l’appareil a changé. Relisez-le avant d’approuver.",
  "error.shiply.failed": "L’opération Shiply a échoué.",
  "error.shiply.linkDenied": "L’association a été refusée sur la page Shiply.",
  "error.shiply.linkExpired": "L’association Shiply a pris fin. Associez de nouveau votre compte.",
  "error.shiply.linkFailed": "L’association Shiply n’a pas pu être enregistrée sur cet ordinateur.",
  "error.shiply.linkRevoked": "Cette association a été retirée dans Shiply. Associez de nouveau votre compte.",
  "error.shiply.notLinked": "Aucun compte Shiply n’est associé.",
  "error.shiply.offerOff": "Cet ordinateur ne propose pas ses appareils. Activez cette option dans Appareils.",
  "error.shiply.offerUnsupported": "Cet ordinateur n’a aucun simulateur à proposer.",
  "error.shiply.offline": "Shiply est injoignable. Réessayez plus tard.",
  "error.shiply.ownerOnly": "Seul le propriétaire de cet ordinateur peut proposer ses appareils.",
  "error.shiply.refused": "Shiply a refusé la demande ({code}).",
  "error.shiply.replayNotReady": "L’enregistrement n’est pas prêt.",
  "error.shiply.requestEnded": "Cette demande d’approbation a pris fin. Relancez l’appareil.",
  "error.shiply.requestNotFound": "Cette demande d’approbation est introuvable.",
  "error.shiply.unavailable": "Shiply n’est pas disponible sur ce serveur.",
} as const satisfies PartialTranslation<typeof source>;
