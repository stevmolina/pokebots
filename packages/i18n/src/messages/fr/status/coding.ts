import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Suivi du code",
  "status.coding.ask.noPullRequest":
    "L’agent s’est arrêté, mais il n’y a aucune pull request pour ce travail. L’hôte l’a réveillé {attempts} fois sans progrès. Dites-lui quoi faire ensuite, ou annulez le travail.",
  "status.coding.ask.notMerged":
    "{pullRequests} n’est pas fusionnée dans {base}. L’hôte a réveillé l’agent {attempts} fois sans progrès. Vous pouvez la fusionner sur GitHub, ou dire à l’agent ce qui la bloque.",
  "status.coding.ask.draft":
    "{pullRequests} est encore un brouillon. L’hôte a réveillé l’agent {attempts} fois sans progrès. Dites-lui ce qui manque, ou marquez la pull request comme prête sur GitHub.",
  "status.coding.ask.checksFailed":
    "Les vérifications de {pullRequests} échouent et l’agent n’a pas pu les corriger en {attempts} tentatives. Dites-lui comment continuer, ou corrigez les vérifications sur GitHub.",
  "status.coding.ask.conflict":
    "{pullRequests} a des conflits de fusion et l’agent n’a pas pu les résoudre en {attempts} tentatives. Dites-lui quelles modifications garder, ou résolvez-les sur GitHub.",
  "status.coding.ask.changesRequested":
    "Un relecteur a demandé des modifications dans {pullRequests} et l’agent n’a pas progressé en {attempts} tentatives. Dites-lui comment répondre à la relecture.",
  "status.coding.ask.closed":
    "{pullRequests} a été fermée sans fusion. Rouvrez-la sur GitHub, demandez à l’agent d’en ouvrir une nouvelle, ou annulez le travail.",
  "status.coding.ask.wrongBase":
    "{pullRequests} ne va pas dans {base}, donc le travail n’y est pas encore. Dites à l’agent quelle branche doit contenir le travail.",
  "status.coding.ask.waitingChecks":
    "GitHub attend toujours les vérifications de {pullRequests} après plus de {hours} heures. Regardez les vérifications sur GitHub, ou dites à l’agent quoi faire.",
  "status.coding.ask.waitingReview":
    "GitHub exige une relecture favorable avant la fusion de {pullRequests}. L’agent ne peut pas approuver son propre travail. Approuvez-le sur GitHub et l’hôte continuera sans réponse ici.",
  "status.coding.ask.githubUnreadable":
    "L’hôte n’a pas pu lire {pullRequests} sur GitHub pendant {minutes} minutes. Vérifiez que GitHub est connecté et peut ouvrir ce dépôt. L’hôte réessaie de lui-même.",
  "status.coding.ask.deployment":
    "Le code de {pullRequests} est fusionné, mais rien ne prouve qu’il est déployé. Vérifiez la version en service, puis répondez ici.",
  "status.coding.ask.report":
    "Le travail est terminé sur GitHub : {pullRequests}. L’agent ne vous a pas communiqué le résultat. Redemandez-lui, ou clôturez ce travail.",
  "status.coding.ask.tooManyTurns":
    "L’hôte a réveillé l’agent {attempts} fois depuis votre dernier message et le travail n’est toujours pas terminé. Il manque maintenant : {pullRequests}. Dites à l’agent comment continuer, ou annulez le travail.",
  "status.coding.answer.tryAgain": "Réessayer",
  "status.coding.answer.checkAgain": "Vérifier à nouveau",
  "status.coding.answer.leaveOpen": "Laisser la pull request ouverte",
  "status.coding.answer.cancel": "Annuler ce travail",
  "status.coding.answer.itIsLive": "C’est en ligne",
  "status.coding.answer.markDone": "Clôturer ce travail comme terminé",
  "status.coding.value.defaultBranch": "la branche par défaut",
  "status.coding.value.noPullRequest": "une pull request",
} as const satisfies PartialTranslation<typeof source>;
