import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/computerUse";

export const messages = {
  // Computer Use settings, the permission help window, and the window highlight.
  "computerUse.permission.screenRecording.title": "Enregistrement de l’écran",
  "computerUse.permission.screenRecording.description": "Permet à Pokebots de voir les fenêtres des apps.",
  "computerUse.permission.screenRecording.pane": "Enregistrement de l’écran et de l’audio du système",
  "computerUse.permission.accessibility.title": "Accessibilité",
  "computerUse.permission.accessibility.description": "Permet à Pokebots de cliquer et de saisir du texte.",
  "computerUse.permission.accessibility.pane": "Accessibilité",
  "computerUse.error.check": "Pokebots n’a pas pu vérifier Computer Use.",
  "computerUse.error.openSettings": "Pokebots n’a pas pu ouvrir Réglages Système.",
  "computerUse.error.startDriver": "Pokebots n’a pas pu démarrer le pilote de Computer Use.",
  "computerUse.checkAgain": "Revérifier",
  "computerUse.checking": "Vérification de Computer Use",
  "computerUse.unavailable.title": "Computer Use n’est pas encore disponible",
  "computerUse.permissions.title": "Autorisations du système",
  "computerUse.permissions.description": "macOS gère les autorisations.",
  "computerUse.ready.title": "Computer Use est prêt",
  "computerUse.ready.description":
    "Pokebots peut voir les apps de cet ordinateur et interagir avec elles. Ce système ne demande aucune autorisation supplémentaire.",
  "computerUse.openSettingsFailed.title": "Impossible d’ouvrir Réglages Système",
  "computerUse.restartRequired.title": "Redémarrage nécessaire",
  "computerUse.restartRequired.description":
    "macOS bloque toujours les clics et la saisie. Si cela revient après un redémarrage, retirez Pokebots d’Accessibilité, puis ajoutez-le de nouveau.",
  "computerUse.restartRequired.action": "Redémarrer Pokebots",
  "computerUse.compact.title": "Activer Computer Use",
  "computerUse.compact.description":
    "Permettez à Pokebots de voir les apps de cet ordinateur et d’interagir avec elles.",
  "computerUse.granted": "Accordée",
  "computerUse.opening": "Ouverture…",
  "computerUse.manage": "Gérer",
  "computerUse.grant": "Accorder",
  "computerUse.manageLabel": "Gérer {permission}",
  "computerUse.grantLabel": "Accorder {permission}",
  "computerUse.help.title": "Activer {permission}",
  "computerUse.help.paneOpen": "Réglages Système est ouvert sur {pane}.",
  "computerUse.help.dragLabel":
    "Faites glisser {name} dans Réglages Système, ou appuyez pour l’afficher dans le Finder",
  "computerUse.help.dragToAdd": "Glisser pour ajouter",
  "computerUse.help.findInList": "Trouvez {name} dans la liste.",
  "computerUse.help.dragIntoList": "Faites glisser {name}.app dans la liste.",
  "computerUse.help.turnOn": "Activez l’interrupteur.",
  "computerUse.help.showInFinder": "Afficher dans le Finder",
  "computerUse.help.revealFailed": "Impossible d’afficher l’application dans le Finder.",
  "computerUse.help.dragFailed": "Impossible de faire glisser l’application.",
  "computerUse.highlight.working": "Pokebots travaille dans {title}",
  "computerUse.runner.title": "Exécuter des discussions de bots ici",
  "computerUse.runner.description":
    "Vos bots restent sur leur serveur. Quand vous choisissez cet ordinateur dans le menu Exécuter sur d’une conversation, le processus de l’agent de cette conversation s’exécute ici, avec vos fichiers et vos connexions aux fournisseurs. Il peut exécuter n’importe quelle commande en votre nom. Seul un serveur dont vous êtes le seul membre peut l’utiliser.",
  "computerUse.runner.switchLabel": "Laisser mes bots sur {server} exécuter des discussions sur cet ordinateur",
  "computerUse.runner.unsupported": "Ce serveur doit d’abord être mis à jour",
  "computerUse.runner.offline": "Non connecté",
  "computerUse.runner.error": "Pokebots n’a pas pu modifier ce réglage.",
  "computerUse.runner.indicatorLabel": "Un bot sur {server} exécute une discussion ici",
  "computerUse.runner.stopServer": "Arrêter {server}",
  "computerUse.runner.sessionLine": "{agent} : {title}",
} as const satisfies PartialTranslation<typeof source>;
