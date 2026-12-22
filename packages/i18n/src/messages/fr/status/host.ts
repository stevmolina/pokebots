import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  // Status lines of the WebRTC host.
  "status.host.registered": "Cet Pokebots est enregistré pour l’accès WebRTC.",
  "status.host.keyRotated": "Clé du serveur changée. Les appareils associés restent associés.",
  "status.host.identityUpdated": "Identité du serveur mise à jour.",
  "status.host.starting": "Démarrage de l’hôte WebRTC…",
  "status.host.ready": "Cet Pokebots est prêt pour les connexions WebRTC.",
  "status.host.signalLost":
    "Les autres appareils ne peuvent pas joindre cet Pokebots pour le moment. Il se reconnecte.",
  "status.host.stopping": "Passage de cet Pokebots en mode privé…",
  "status.host.private": "Cet Pokebots est privé.",
  "status.host.removed": "Cet Pokebots a été retiré de votre compte. Publiez-le à nouveau pour le partager.",
  "status.host.bridgeRoomNotice": "Un canal partagé par des serveurs Pokebots. Chaque message indique son serveur.",
  "status.host.bridgeJoinedNote": "{person} a ajouté #{channel} sur {server}.",
  "status.host.bridgeLeftNote": "{server} a quitté ce salon.",
  "status.host.bridgeLinkedNote":
    "{person} a lié ce canal au salon {room}. Les messages d’ici vont maintenant à chaque serveur du salon.",
  "status.host.bridgeUnlinkedNote": "{person} a délié ce canal du salon {room}.",
  "status.host.sharedRoomStopped": "Les bots se sont arrêtés à la limite. Envoyez un message pour qu’ils continuent.",
  "status.host.sharedRoomNoToolFree":
    "Je ne peux pas encore répondre ici. Mon propriétaire peut changer cela : dans Réglages, ouvrir Fournisseurs et connecter Claude, ChatGPT, DeepSeek ou OpenRouter.",
  "status.host.sharedRoomGuestBusy": "Il y a trop de demandes pour les bots ici. Réessayez plus tard.",
  "status.host.sharedRoomAskedOwner": "J'ai demandé à mon propriétaire.",
  "status.host.sharedRoomOwnerWaiting": "J'attends encore une réponse de mon propriétaire. Redemandez-moi plus tard.",
  "status.host.sharedRoomActionStarted":
    "{agent} travaille sur l'action que vous avez approuvée. Vous seul recevez le résultat.",
  "status.host.sharedRoomActionFailed":
    "{agent} n'a pas terminé l'action que vous avez approuvée. Sa session en montre la raison.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} n'a pas commencé l'action que vous avez approuvée. Il a peut-être trop de sessions ouvertes, ou il n'est plus dans ce salon.",
  "status.host.sharedRoomActionKept":
    "{agent} a terminé l'action que vous avez approuvée, mais ne peut pas répondre dans ce salon pour le moment. Le résultat est dans sa session.",
  "status.host.sharedRoomUnreadable": "Je n'ai pas pu répondre à cela. Reposez-moi la question autrement.",
  "status.host.sharedRoomFileUnavailable": "Fichier non disponible : {name}",
  "status.host.sharedRoomJoined": "{person} a rejoint le salon.",
  "status.host.sharedRoomLeft": "{person} a quitté le salon.",
  "status.host.sharedRoomMemberRemoved": "{person} a été retiré du salon.",
  "status.host.sharedRoomRenamed": "Le salon s’appelle maintenant {name}.",
  "status.host.sharedRoomNewOwner": "{person} est maintenant propriétaire du salon.",
} as const satisfies PartialTranslation<typeof source>;
