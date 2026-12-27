import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Chat rapide",
  "quickChat.agent.switch": "Changer d’agent. Actuel : {name}",
  "quickChat.agent.search": "Rechercher des agents",
  "quickChat.agent.noMatch": "Aucun agent nommé « {query} »",
  "quickChat.agent.none": "Ce serveur n’a pas encore d’agents",
  "quickChat.agent.nonePlaceholder": "Écrivez à votre agent",
  "quickChat.openInApp": "Ouvrir dans Pokebots",
  "quickChat.point.start": "Pointer et discuter",
  "quickChat.point.stop": "Arrêter de pointer",
  "quickChat.picks.label": "Choisi sur votre écran",
  "quickChat.picks.remove": "Retirer {name}",
  "quickChat.picks.region": "Partie de l’écran",
  "quickChat.picks.pending": "Capture en cours…",
  "quickChat.picks.sendsWith": "Part avec votre message : {parts}",
  "quickChat.picks.picture": "une image de cette partie",
  "quickChat.picks.appName": "le nom de l’app",
  "quickChat.picks.windowTitle": "le titre de la fenêtre",
  "quickChat.picks.page": "le titre et l’adresse de la page",
  "quickChat.picks.selectedText": "le texte sélectionné",
  "quickChat.pickError.failed": "Impossible de choisir sur votre écran. Réessayez.",
  "quickChat.pickError.limit": {
    one: "Vous pouvez choisir {count} partie de votre écran.",
    many: "Vous pouvez choisir jusqu’à {count} de parties de votre écran.",
    other: "Vous pouvez choisir jusqu’à {count} parties de votre écran.",
  },
  "quickChat.sendFailed": "Votre message à {name} n’a pas été envoyé.",
  "quickChat.permission.screen":
    "Pokebots a besoin de l’enregistrement de l’écran pour prendre une image de ce que vous choisissez.",
  "quickChat.permission.accessibility":
    "Activez l’accessibilité pour choisir un bouton, une image ou un texte. Sans elle, vous choisissez des fenêtres entières.",
  "quickChat.permission.restart": "Si cela ne marche toujours pas après l’activation, redémarrez Pokebots.",
  "quickChat.permission.open": "Ouvrir les Réglages Système",
} as const satisfies PartialTranslation<typeof source>;
