import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Een chat uit een andere app kan geen apparaten gebruiken.",
  "error.shiply.agentNotLinked":
    "De persoon die dit vroeg heeft geen gekoppeld Shiply-account. Er kan er een worden gekoppeld onder Apparaten.",
  "error.shiply.agentSeveralPeople":
    "Meerdere mensen vroegen iets in deze beurt, dus de agent kan geen Shiply-account gebruiken. Eén persoon moet het verzoek sturen.",
  "error.shiply.badAnswer": "Shiply stuurde een antwoord dat deze app niet kan lezen.",
  "error.shiply.codeExpired": "De koppelcode is verlopen. Start de koppeling opnieuw.",
  "error.shiply.costChanged": "De kosten van het apparaat zijn veranderd. Lees ze opnieuw voordat je goedkeurt.",
  "error.shiply.failed": "De Shiply-bewerking is mislukt.",
  "error.shiply.linkDenied": "De koppeling is geweigerd op de Shiply-pagina.",
  "error.shiply.linkExpired": "De Shiply-koppeling is beëindigd. Koppel je account opnieuw.",
  "error.shiply.linkFailed": "De Shiply-koppeling kon niet op deze computer worden opgeslagen.",
  "error.shiply.linkRevoked": "Deze koppeling is verwijderd in Shiply. Koppel je account opnieuw.",
  "error.shiply.notLinked": "Er is geen Shiply-account gekoppeld.",
  "error.shiply.offerOff": "Deze computer biedt zijn apparaten niet aan. Zet dat aan onder Apparaten.",
  "error.shiply.offerUnsupported": "Deze computer heeft geen simulators om aan te bieden.",
  "error.shiply.offline": "Shiply is niet bereikbaar. Probeer het later opnieuw.",
  "error.shiply.ownerOnly": "Alleen de eigenaar van deze computer kan zijn apparaten aanbieden.",
  "error.shiply.refused": "Shiply heeft het verzoek geweigerd ({code}).",
  "error.shiply.replayNotReady": "De opname is niet klaar.",
  "error.shiply.requestEnded": "Dit goedkeuringsverzoek is beëindigd. Start het apparaat opnieuw.",
  "error.shiply.requestNotFound": "Dit goedkeuringsverzoek is niet gevonden.",
  "error.shiply.unavailable": "Shiply is niet beschikbaar op deze server.",
} as const satisfies PartialTranslation<typeof source>;
