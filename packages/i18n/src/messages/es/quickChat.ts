import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Chat rápido",
  "quickChat.agent.switch": "Cambiar de agente. Ahora: {name}",
  "quickChat.agent.search": "Buscar agentes",
  "quickChat.agent.noMatch": "Ningún agente se llama «{query}»",
  "quickChat.agent.none": "Este servidor aún no tiene agentes",
  "quickChat.agent.nonePlaceholder": "Escribe a tu agente",
  "quickChat.openInApp": "Abrir en Pokebots",
  "quickChat.point.start": "Señalar y chatear",
  "quickChat.point.stop": "Dejar de señalar",
  "quickChat.picks.label": "Elegido de tu pantalla",
  "quickChat.picks.remove": "Quitar {name}",
  "quickChat.picks.region": "Parte de la pantalla",
  "quickChat.picks.pending": "Haciendo la captura…",
  "quickChat.picks.sendsWith": "Va con tu mensaje: {parts}",
  "quickChat.picks.picture": "una imagen de esta parte",
  "quickChat.picks.appName": "el nombre de la app",
  "quickChat.picks.windowTitle": "el título de la ventana",
  "quickChat.picks.page": "el título y la dirección de la página",
  "quickChat.picks.selectedText": "el texto seleccionado",
  "quickChat.pickError.failed": "No se pudo elegir de tu pantalla. Inténtalo de nuevo.",
  "quickChat.pickError.limit": {
    one: "Puedes elegir {count} parte de tu pantalla.",
    many: "Puedes elegir hasta {count} de partes de tu pantalla.",
    other: "Puedes elegir hasta {count} partes de tu pantalla.",
  },
  "quickChat.sendFailed": "Tu mensaje a {name} no se envió.",
  "quickChat.permission.screen": "Pokebots necesita Grabación de pantalla para hacer una imagen de lo que eliges.",
  "quickChat.permission.accessibility":
    "Activa Accesibilidad para elegir un botón, una imagen o un texto. Sin ella, eliges ventanas enteras.",
  "quickChat.permission.restart": "Si sigue sin funcionar después de activarlo, reinicia Pokebots.",
  "quickChat.permission.open": "Abrir Ajustes del Sistema",
} as const satisfies PartialTranslation<typeof source>;
