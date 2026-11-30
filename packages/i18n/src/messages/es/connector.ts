import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/connector";

export const messages = {
  "connector.github.title": "GitHub",
  "connector.github.description":
    "Todos los agentes de este equipo pueden usar tus repositorios, incidencias y solicitudes de incorporación de GitHub, además de gh y git.",
  "connector.github.connect": "Conectar GitHub",
  "connector.github.pendingTitle": "Escribe este código en GitHub",
  "connector.github.pendingDescription": "GitHub se abrió en tu navegador. Escribe allí el código para conectarte.",
  "connector.github.waiting": "Esperando a GitHub",
  "connector.github.copyCode": "Copiar código",
  "connector.github.codeCopied": "Copiado",
  "connector.github.openGitHub": "Abrir GitHub",
  "connector.github.cancel": "Cancelar",
  "connector.github.connectedAs": "Conectado como @{login}",
  "connector.github.repositoriesTitle": "Repositorios",
  "connector.github.repositoriesDescription":
    "Los agentes solo pueden usar los repositorios donde está instalada la aplicación de GitHub de Pokebots.",
  "connector.github.chooseRepositories": "Elegir repositorios",
  "connector.github.repositoriesLoading": "Leyendo los repositorios de GitHub",
  "connector.github.repositoriesFailed": "Pokebots no pudo leer los repositorios de GitHub.",
  "connector.github.noRepositories": "La aplicación de GitHub de Pokebots aún no está instalada en ningún repositorio.",
  "connector.github.moreRepositories": {
    one: "Y {count} repositorio más",
    other: "Y {count} repositorios más",
  },
  "connector.github.private": "Privado",
  "connector.github.disconnect": "Desconectar",
  "connector.github.disconnectTitle": "Desconectar GitHub",
  "connector.github.disconnectSummary":
    "Todos los agentes pierden el acceso a GitHub. Tus chats y archivos se conservan.",
  "connector.github.expiredTitle": "La conexión de GitHub caducó",
  "connector.github.expiredDescription":
    "Vuelve a conectarte como @{login} para devolver a los agentes el acceso a GitHub.",
  "connector.github.reconnect": "Reconectar",
  "connector.github.actionFailed": "Pokebots no pudo cambiar la conexión de GitHub.",
  "connector.github.statusConnected": "Conectado",
  "connector.github.statusConnecting": "Conectando",
  "connector.github.statusExpired": "Caducado",
  "connector.github.accountTitle": "Cuenta",
  "connector.github.filterPlaceholder": {
    one: "Filtrar {count} repositorio",
    other: "Filtrar {count} repositorios",
  },
  "connector.github.filterLabel": "Filtrar repositorios",
  "connector.github.noMatch": "Ningún repositorio coincide con «{query}».",
  "connector.github.stepSignIn": "Iniciar sesión",
  "connector.github.stepConnected": "Conectado",
  "connector.github.requestingCode": "Pokebots solicita un código a GitHub.",
  "connector.github.codeLabel": "Código {code}",
  "connector.github.failedTitle": "GitHub no se conectó",
  "connector.github.cancelConnecting": "Cancelar la conexión a GitHub",
  "connector.github.connectedSummary": {
    one: "{count} repositorio · todos los agentes de este equipo",
    other: "{count} repositorios · todos los agentes de este equipo",
  },
  "connector.github.done": "Listo",
  "connector.github.later": "Más tarde",
  "connector.github.disconnectConfirmTitle": "¿Desconectar GitHub?",
  "connector.github.disconnectConfirmDescription":
    "Al desconectar, se elimina de este equipo el inicio de sesión de @{login}.",
  "connector.github.disconnectEffectTools": "Todos los agentes pierden las herramientas de GitHub, gh y git.",
  "connector.github.disconnectEffectRevoke": "Después se abre GitHub, donde puedes revocar el acceso de Pokebots.",
  "connector.github.disconnectEffectKept":
    "Los chats, los archivos y la memoria de los agentes se conservan en este equipo.",
  // The same text for the connection of a joined server. {host} is the server name, such as Studio.
  "connector.github.descriptionHost":
    "Todos los agentes de {host} pueden usar tus repositorios, incidencias y solicitudes de incorporación de GitHub, además de gh y git.",
  "connector.github.connectedSummaryHost": {
    one: "{count} repositorio · todos los agentes de {host}",
    other: "{count} repositorios · todos los agentes de {host}",
  },
  "connector.github.disconnectConfirmDescriptionHost":
    "Al desconectar, se elimina de {host} el inicio de sesión de @{login}.",
  "connector.github.disconnectEffectKeptHost":
    "Los chats, los archivos y la memoria de los agentes se conservan en {host}.",
  "connector.github.keepConnected": "Mantener la conexión",
  "connector.github.close": "Cerrar",
  "connector.dangerZone": "Zona de peligro",
  "connector.statusUnknown": "Desconocido",
  "connector.readFailed": "Pokebots no pudo leer el estado de esta conexión.",
  "connector.slack.title": "Slack",
  "connector.slack.description":
    "Las personas mencionan a @OpenBot en Slack o le envían un mensaje directo. El Orquestador de Slack consulta al agente adecuado y responde.",
  "connector.slack.statusConnected": "Conectado",
  "connector.slack.statusAttention": "Requiere atención",
  "connector.slack.summaryConnected": "{workspace} · Responde el Orquestador de Slack",
  "connector.slack.summaryNoAgent": "{workspace} · Aún no responde ningún agente",
  "connector.slack.attentionTitle": {
    one: "{count} espacio de trabajo requiere atención",
    other: "{count} espacios de trabajo requieren atención",
  },
  "connector.slack.attentionDescription": "El estado que aparece abajo indica qué hacer.",
  "connector.slack.connect": "Conectar Slack",
  "connector.slack.addAgent": "Añadir agente",
  "connector.slack.actionFailed": "Slack no aceptó el cambio",
  "connector.slack.workspaceTitle": "Espacios de trabajo",
  "connector.slack.workspaceDescription": "Las personas mencionan a @OpenBot o le envían un mensaje directo.",
  "connector.slack.disconnectWorkspace": "Desconectar",
  "connector.slack.disconnectAllTitle": "Desconectar Slack",
  "connector.slack.disconnectAllSummary":
    "Se desconectan todos los espacios de trabajo. Nadie podrá contactar con tus agentes a través de @OpenBot.",
  "connector.slack.disconnectAllSummaryOrchestrator":
    "Se desconectan todos los espacios de trabajo. El Orquestador de Slack y sus conversaciones se eliminan de Pokebots.",
  "connector.slack.missingScopes":
    "Pokebots no tiene estos permisos en Slack: {scopes}. Desconecta el espacio de trabajo y vuelve a conectarlo.",
  "connector.slack.retryAt": "Slack pidió a Pokebots que esperara. Lo intentará de nuevo a las {time}.",
  "connector.slack.reconnect": "Reconectar",
  "connector.slack.pause": "Pausar",
  "connector.slack.resume": "Reanudar",
  "connector.slack.rowAction": "{action}: {name}",
  "connector.slack.orchestratorTitle": "Orquestador de Slack",
  "connector.slack.orchestratorDescription":
    "Este agente recibe todas las solicitudes de Slack. Responde por sí mismo a las breves, asigna el resto del trabajo al agente adecuado y publica la respuesta en el hilo.",
  "connector.slack.orchestratorNone": "Aún no responde ningún agente",
  "connector.slack.orchestratorNoneDescription": "Añade el Orquestador de Slack o Slack no recibirá respuesta.",
  "connector.slack.inviteNote":
    "Pokebots se une automáticamente a todos los canales públicos y a los nuevos. Para un canal privado, invítalo: /invite @OpenBot.",
  "connector.slack.stepWorkspace": "Espacio de trabajo",
  "connector.slack.stepAgent": "Agente",
  "connector.slack.connectTitle": "Conectar un espacio de trabajo de Slack",
  "connector.slack.connectDescription":
    "Pokebots instala en el espacio de trabajo una aplicación llamada “OpenBot”, que se une a todos los canales públicos.",
  "connector.slack.connectStepBrowser": "Slack se abre en tu navegador",
  "connector.slack.connectStepAllow":
    "Selecciona el espacio de trabajo en la esquina superior derecha y después Permitir",
  "connector.slack.connectStepReturn": "Este cuadro de diálogo continúa cuando Slack termina",
  "connector.slack.connectInSlack": "Conectar en Slack",
  "connector.slack.connectWaiting": "Esperando a Slack. Termina la instalación en tu navegador.",
  "connector.slack.agentStepTitle": "Añadir el Orquestador de Slack",
  "connector.slack.agentStepDescription":
    "Este nuevo agente responde a todo lo que las personas envían a @OpenBot en {workspace}.",
  "connector.slack.orchestratorName": "Orquestador de Slack",
  "connector.slack.orchestratorRole": "Responde en Slack y consulta al equipo",
  "connector.slack.orchestratorDoesReceive": "Recibe primero todas las solicitudes de Slack",
  "connector.slack.orchestratorDoesDelegate": "Asigna cada tarea al agente más adecuado",
  "connector.slack.orchestratorDoesAnswer": "Publica la respuesta en el hilo de Slack",
  "connector.slack.orchestratorModel": "Modelo",
  "connector.slack.doneTitle": "Pokebots está en {workspace}",
  "connector.slack.doneDescription": "Menciona a @OpenBot en cualquier canal público o envíale un mensaje directo.",
  "connector.slack.done": "Listo",
  "connector.slack.disconnectTitle": "¿Desconectar {workspace}?",
  "connector.slack.disconnectDescription":
    "Pokebots deja de responder en {workspace} y elimina su token de Slack de este equipo.",
  "connector.slack.disconnectDescriptionHost":
    "Pokebots deja de responder en {workspace} y elimina su token de Slack de {host}.",
  "connector.slack.disconnectEffect":
    "Las personas de {workspace} ya no podrán contactar con tus agentes a través de @OpenBot.",
  "connector.slack.removeEffectKept": "Las conversaciones y el Orquestador de Slack permanecen en Pokebots.",
  "connector.slack.removeEffectDeleted": "El Orquestador de Slack y sus conversaciones se eliminan de Pokebots.",
  "connector.slack.keep": "Mantener la conexión",
  "connector.slack.close": "Cerrar",
  "connector.slack.addWorkspace": "Añadir espacio de trabajo",
  "connector.slack.limitReached": {
    one: "Puedes conectar como máximo {count} espacio de trabajo.",
    other: "Puedes conectar como máximo {count} espacios de trabajo.",
  },
  "connector.slack.summaryMany": {
    one: "{count} espacio de trabajo · Responde el Orquestador de Slack",
    other: "{count} espacios de trabajo · Responde el Orquestador de Slack",
  },
  "connector.discord.title": "Discord",
  "connector.discord.description":
    "Las personas mencionan a @OpenBot en un canal de un servidor de Discord. El Orquestador de Discord consulta al agente adecuado y responde.",
  "connector.discord.statusConnected": "Conectado",
  "connector.discord.statusAttention": "Requiere atención",
  "connector.discord.summaryConnected": "{workspace} · Responde el Orquestador de Discord",
  "connector.discord.summaryNoAgent": "{workspace} · Aún no responde ningún agente",
  "connector.discord.attentionTitle": {
    one: "{count} servidor de Discord requiere atención",
    other: "{count} servidores de Discord requieren atención",
  },
  "connector.discord.attentionDescription": "El estado que aparece abajo indica qué hacer.",
  "connector.discord.connect": "Conectar Discord",
  "connector.discord.addAgent": "Añadir agente",
  "connector.discord.actionFailed": "Discord no aceptó el cambio",
  "connector.discord.workspaceTitle": "Servidores de Discord",
  "connector.discord.workspaceDescription": "Menciona a @OpenBot en un canal. Responde a “OpenBot” para continuar.",
  "connector.discord.disconnectWorkspace": "Desconectar",
  "connector.discord.disconnectAllTitle": "Desconectar Discord",
  "connector.discord.disconnectAllSummary":
    "Se desconectan todos los servidores. Nadie podrá contactar con tus agentes a través de @OpenBot.",
  "connector.discord.disconnectAllSummaryOrchestrator":
    "Se desconectan todos los servidores. El Orquestador de Discord y sus conversaciones se eliminan de Pokebots.",
  "connector.discord.missingScopes":
    "Pokebots no tiene estos permisos en Discord: {scopes}. Desconecta el servidor de Discord y vuelve a conectarlo.",
  "connector.discord.retryAt": "Discord pidió a Pokebots que esperara. Lo intentará de nuevo a las {time}.",
  "connector.discord.reconnect": "Reconectar",
  "connector.discord.pause": "Pausar",
  "connector.discord.resume": "Reanudar",
  "connector.discord.rowAction": "{action}: {name}",
  "connector.discord.orchestratorTitle": "Orquestador de Discord",
  "connector.discord.orchestratorDescription":
    "Este agente recibe todas las solicitudes de Discord. Responde por sí mismo a las breves, asigna el resto del trabajo al agente adecuado y responde en el canal.",
  "connector.discord.orchestratorNone": "Aún no responde ningún agente",
  "connector.discord.orchestratorNoneDescription": "Añade el Orquestador de Discord o Discord no recibirá respuesta.",
  "connector.discord.channelsNote": "Pokebots ve los canales que su rol puede ver.",
  "connector.discord.stepWorkspace": "Servidor de Discord",
  "connector.discord.stepAgent": "Agente",
  "connector.discord.connectTitle": "Conectar un servidor de Discord",
  "connector.discord.connectDescription": "Pokebots añade un bot llamado “OpenBot” al servidor de Discord.",
  "connector.discord.connectStepBrowser": "Discord se abre en tu navegador",
  "connector.discord.connectStepAllow": "Selecciona el servidor y después Autorizar",
  "connector.discord.connectStepReturn": "Este cuadro de diálogo continúa cuando Discord termina",
  "connector.discord.connectInDiscord": "Conectar en Discord",
  "connector.discord.connectWaiting": "Esperando a Discord. Termina la autorización en tu navegador.",
  "connector.discord.agentStepTitle": "Añadir el Orquestador de Discord",
  "connector.discord.agentStepDescription":
    "Este nuevo agente responde a todo lo que las personas envían a @OpenBot en {workspace}.",
  "connector.discord.orchestratorName": "Orquestador de Discord",
  "connector.discord.orchestratorRole": "Responde en Discord y consulta al equipo",
  "connector.discord.orchestratorDoesReceive": "Recibe primero todas las solicitudes de Discord",
  "connector.discord.orchestratorDoesDelegate": "Asigna cada tarea al agente más adecuado",
  "connector.discord.orchestratorDoesAnswer": "Responde en el canal de Discord",
  "connector.discord.orchestratorModel": "Modelo",
  "connector.discord.doneTitle": "Pokebots está en {workspace}",
  "connector.discord.doneDescription": "Menciona a @OpenBot en un canal. Responde a “OpenBot” para continuar.",
  "connector.discord.done": "Listo",
  "connector.discord.disconnectTitle": "¿Desconectar {workspace}?",
  "connector.discord.disconnectDescription":
    "Pokebots deja de responder en {workspace} y elimina la conexión de Discord de este equipo.",
  "connector.discord.disconnectDescriptionHost":
    "Pokebots deja de responder en {workspace} y elimina la conexión de Discord de {host}.",
  "connector.discord.disconnectEffect":
    "Las personas de {workspace} ya no podrán contactar con tus agentes a través de @OpenBot.",
  "connector.discord.removeEffectKept": "Las conversaciones y el Orquestador de Discord permanecen en Pokebots.",
  "connector.discord.removeEffectDeleted": "El Orquestador de Discord y sus conversaciones se eliminan de Pokebots.",
  "connector.discord.keep": "Mantener la conexión",
  "connector.discord.close": "Cerrar",
  "connector.discord.addWorkspace": "Añadir servidor de Discord",
  "connector.discord.limitReached": {
    one: "Puedes conectar como máximo {count} servidor de Discord.",
    other: "Puedes conectar como máximo {count} servidores de Discord.",
  },
  "connector.discord.summaryMany": {
    one: "{count} servidor de Discord · Responde el Orquestador de Discord",
    other: "{count} servidores de Discord · Responde el Orquestador de Discord",
  },
  "connector.discord.accessTitle": "Quién puede usar Pokebots",
  "connector.discord.accessDescription": "Pokebots solo responde a estas personas. Ignora las menciones de los demás.",
  "connector.discord.accessEveryone": "Todos en el servidor",
  "connector.discord.accessEveryoneDescription":
    "Cualquiera que pueda publicar en un canal que Pokebots ve puede mencionarlo.",
  "connector.discord.accessRoles": "Miembros con {roles}",
  "connector.discord.accessChoose": "Elegir roles",
  "connector.discord.accessDialogTitle": "¿Quién puede usar Pokebots en {workspace}?",
  "connector.discord.accessDialogDescription": "Si no seleccionas ningún rol, todos pueden mencionar a Pokebots.",
  "connector.discord.accessLoading": "Cargando roles…",
  "connector.discord.accessLoadFailed": "No se cargaron los roles de Discord",
  "connector.discord.accessNoRoles": "Este servidor no tiene roles para elegir.",
  "connector.discord.accessRoleDeleted": "{role} (eliminado)",
  "connector.discord.accessSave": "Guardar",
  "connector.discord.accessHostUpdate": "Actualiza Pokebots en {host} para elegir roles.",
  "connector.telegram.title": "Telegram",
  "connector.telegram.description":
    "Añade el bot de Pokebots a un grupo de Telegram o abre un chat directo con él. El Orquestador de Telegram consulta al agente adecuado y responde.",
  "connector.telegram.statusConnected": "Conectado",
  "connector.telegram.statusAttention": "Requiere atención",
  "connector.telegram.summaryConnected": {
    one: "{count} chat · Responde el Orquestador de Telegram",
    other: "{count} chats · Responde el Orquestador de Telegram",
  },
  "connector.telegram.summaryNoAgent": {
    one: "{count} chat · Aún no responde ningún agente",
    other: "{count} chats · Aún no responde ningún agente",
  },
  "connector.telegram.attentionTitle": {
    one: "{count} chat requiere atención",
    other: "{count} chats requieren atención",
  },
  "connector.telegram.attentionDescription": "El estado que aparece abajo indica qué hacer.",
  "connector.telegram.connect": "Conectar Telegram",
  "connector.telegram.addAgent": "Añadir agente",
  "connector.telegram.actionFailed": "Telegram no aceptó el cambio",
  "connector.telegram.chatsTitle": "Chats",
  "connector.telegram.groupDescription": "Las personas mencionan al bot o responden a sus mensajes.",
  "connector.telegram.directDescription": "Cada mensaje de este chat va al Orquestador de Telegram.",
  "connector.telegram.helpRemoved":
    "El bot de Pokebots ya no está en este chat. Desconecta el chat y vuelve a añadir el bot.",
  "connector.telegram.helpRelayUnavailable":
    "Pokebots no puede recibir mensajes de Telegram en este equipo. Inicia sesión, ponle un nombre a este equipo en Ajustes del servidor y mantén Pokebots abierto.",
  "connector.telegram.helpRelayUnavailableHost":
    "Pokebots en {host} no puede recibir mensajes de Telegram. En {host}, inicia sesión, ponle un nombre al servidor en Ajustes del servidor y mantén Pokebots abierto.",
  "connector.telegram.helpError": "Pokebots no puede acceder a este chat. Vuelve a conectar o desconecta el chat.",
  "connector.telegram.helpNotLinked":
    "Este chat no está vinculado a este servidor. Selecciona Reconectar para vincularlo.",
  "connector.telegram.retryAt": "Telegram pidió a Pokebots que esperara. Lo intentará de nuevo a las {time}.",
  "connector.telegram.pause": "Pausar",
  "connector.telegram.resume": "Reanudar",
  "connector.telegram.reconnect": "Reconectar",
  "connector.telegram.disconnectChat": "Desconectar",
  "connector.telegram.disconnectAllTitle": "Desconectar Telegram",
  "connector.telegram.disconnectAllSummary":
    "Se desconectan todos los chats. Nadie podrá contactar con tus agentes a través del bot de Pokebots.",
  "connector.telegram.disconnectAllSummaryOrchestrator":
    "Se desconectan todos los chats. El Orquestador de Telegram y sus conversaciones se eliminan de Pokebots.",
  "connector.telegram.rowAction": "{action}: {name}",
  "connector.telegram.linkChat": "Vincular un chat",
  "connector.telegram.addToGroup": "Añadir a un grupo",
  "connector.telegram.openDirectChat": "Abrir un chat directo",
  "connector.telegram.orchestratorTitle": "Orquestador de Telegram",
  "connector.telegram.orchestratorDescription":
    "Este agente recibe los mensajes para Pokebots de todos tus chats de Telegram. Responde él mismo a los cortos, asigna el resto del trabajo al agente adecuado y publica la respuesta en el chat.",
  "connector.telegram.orchestratorNone": "Aún no responde ningún agente",
  "connector.telegram.orchestratorNoneDescription":
    "Añade el Orquestador de Telegram o Telegram no recibirá respuesta.",
  "connector.telegram.mentionNote":
    "En un grupo, menciona al bot o responde a sus mensajes. En un chat directo, cada mensaje va al bot.",
  "connector.telegram.stepChat": "Chat",
  "connector.telegram.stepAgent": "Agente",
  "connector.telegram.connectTitle": "Vincular un chat de Telegram",
  "connector.telegram.connectDescription":
    "Añade el bot de Pokebots a un grupo o abre un chat directo con él. Un solo bot atiende todos tus chats.",
  "connector.telegram.connectStepBrowser": "Telegram se abre en tu navegador",
  "connector.telegram.connectStepPick": "Selecciona el grupo o pulsa Iniciar en el chat directo",
  "connector.telegram.connectStepReturn": "Este cuadro de diálogo continúa cuando el chat esté vinculado",
  "connector.telegram.connectWaiting": "Esperando a Telegram. Selecciona el chat en Telegram.",
  "connector.telegram.agentStepTitle": "Añadir el Orquestador de Telegram",
  "connector.telegram.agentStepDescription":
    "Este nuevo agente responde a los mensajes para Pokebots en {chat} y en cada chat que vincules más adelante.",
  "connector.telegram.orchestratorName": "Orquestador de Telegram",
  "connector.telegram.orchestratorRole": "Responde en Telegram y consulta al equipo",
  "connector.telegram.orchestratorDoesReceive": "Recibe primero cada mensaje de Telegram para Pokebots",
  "connector.telegram.orchestratorDoesDelegate": "Asigna cada tarea al agente más adecuado",
  "connector.telegram.orchestratorDoesAnswer": "Publica la respuesta en el chat de Telegram",
  "connector.telegram.orchestratorModel": "Modelo",
  "connector.telegram.doneTitle": "Pokebots está en {chat}",
  "connector.telegram.done": "Listo",
  "connector.telegram.disconnectTitle": "¿Desconectar {chat}?",
  "connector.telegram.leaveDescription": "El bot de Pokebots sale de {chat} y Pokebots deja de responder allí.",
  "connector.telegram.disconnectEffect":
    "Las personas de {chat} ya no podrán comunicarse con tus agentes a través del bot de Pokebots.",
  "connector.telegram.removeEffectKept": "Las conversaciones y el Orquestador de Telegram permanecen en Pokebots.",
  "connector.telegram.removeEffectDeleted":
    "Es el último chat, así que el Orquestador de Telegram y sus conversaciones se eliminan de Pokebots.",
  "connector.telegram.keep": "Mantener la conexión",
  "connector.telegram.close": "Cerrar",
  "connector.whatsapp.title": "WhatsApp",
  "connector.whatsapp.description":
    "Vincula un número de WhatsApp a este equipo. El Orquestador de WhatsApp consulta al agente adecuado y responde.",
  "connector.whatsapp.descriptionHost":
    "Vincula un número de WhatsApp a este servidor. El Orquestador de WhatsApp consulta al agente adecuado y responde.",
  "connector.whatsapp.statusConnected": "Conectado",
  "connector.whatsapp.statusAttention": "Requiere atención",
  "connector.whatsapp.summaryConnected": {
    one: "{count} número · Responde el Orquestador de WhatsApp",
    other: "{count} números · Responde el Orquestador de WhatsApp",
  },
  "connector.whatsapp.summaryNoAgent": {
    one: "{count} número · Aún no responde ningún agente",
    other: "{count} números · Aún no responde ningún agente",
  },
  "connector.whatsapp.attentionTitle": {
    one: "{count} número requiere atención",
    other: "{count} números requieren atención",
  },
  "connector.whatsapp.attentionDescription": "El estado que aparece abajo indica qué hacer.",
  "connector.whatsapp.connect": "Vincular WhatsApp",
  "connector.whatsapp.addAgent": "Añadir agente",
  "connector.whatsapp.actionFailed": "WhatsApp no aceptó el cambio",
  "connector.whatsapp.numbersTitle": "Números",
  "connector.whatsapp.linkNumber": "Vincular un número",
  "connector.whatsapp.ownNumberNote":
    "Tu chat «Envíate un mensaje» y las personas que permitas pueden contactar con Pokebots.",
  "connector.whatsapp.dedicatedNote":
    "Las personas que permitas pueden contactar con Pokebots. Las demás reciben un código para dártelo.",
  "connector.whatsapp.helpLoggedOut":
    "WhatsApp quitó este equipo de los dispositivos vinculados. Vuelve a vincular el número.",
  "connector.whatsapp.helpLoggedOutHost":
    "WhatsApp quitó este servidor de los dispositivos vinculados. Vuelve a vincular el número.",
  "connector.whatsapp.helpError":
    "Pokebots no puede acceder a WhatsApp en este número. Vuelve a conectar o desconecta el número.",
  "connector.whatsapp.helpKeysUnreadable":
    "Pokebots no puede leer las claves guardadas de este número. Vuelve a vincular el número.",
  "connector.whatsapp.retryAt": "WhatsApp pidió a Pokebots que esperara. Lo intentará de nuevo a las {time}.",
  "connector.whatsapp.pause": "Pausar",
  "connector.whatsapp.resume": "Reanudar",
  "connector.whatsapp.reconnect": "Reconectar",
  "connector.whatsapp.linkAgain": "Volver a vincular",
  "connector.whatsapp.disconnect": "Desconectar",
  "connector.whatsapp.disconnectAllTitle": "Desconectar WhatsApp",
  "connector.whatsapp.disconnectAllSummary":
    "Se desconectan todos los números. Nadie podrá contactar con tus agentes a través de WhatsApp.",
  "connector.whatsapp.disconnectAllSummaryOrchestrator":
    "Se desconectan todos los números. El Orquestador de WhatsApp y sus conversaciones se eliminan de Pokebots.",
  "connector.whatsapp.rowAction": "{action}: {name}",
  "connector.whatsapp.ownNumber": "Número personal",
  "connector.whatsapp.ownNumberDescription":
    "Solo pueden escribir tu chat «Envíate un mensaje» y las personas que permitas. Las demás no reciben respuesta. Si está desactivado, Pokebots responde a las personas desconocidas con un código.",
  "connector.whatsapp.workingMessage": "Mensaje «Trabajando en ello…»",
  "connector.whatsapp.workingMessageDescription":
    "Pokebots lo envía mientras el agente trabaja y luego lo sustituye por la respuesta. Una solicitud que espera a otra anterior también recibe un mensaje de espera. Desactívalo para enviar solo la respuesta.",
  "connector.whatsapp.statusReactions": "Reacciones de estado",
  "connector.whatsapp.statusReactionsDescription":
    "Pokebots reacciona con 👀 cuando llega un mensaje y con ✅ cuando la respuesta está lista. Desactívalas para no enviar reacciones.",
  "connector.whatsapp.orchestratorTitle": "Orquestador de WhatsApp",
  "connector.whatsapp.orchestratorDescription":
    "Este agente recibe los mensajes para Pokebots de todos tus números vinculados. Responde él mismo a los cortos, asigna el resto del trabajo al agente adecuado y responde en WhatsApp.",
  "connector.whatsapp.orchestratorNone": "Aún no responde ningún agente",
  "connector.whatsapp.orchestratorNoneDescription":
    "Añade el Orquestador de WhatsApp o WhatsApp no recibirá respuesta.",
  "connector.whatsapp.note":
    "En tu número personal, escribe en tu chat «Envíate un mensaje». Las personas que permitas escriben al número.",
  "connector.whatsapp.stepNumber": "Número",
  "connector.whatsapp.stepAgent": "Agente",
  "connector.whatsapp.connectTitle": "Vincular WhatsApp",
  "connector.whatsapp.connectDescription":
    "Selecciona el número y luego vincula este equipo desde WhatsApp en tu teléfono.",
  "connector.whatsapp.connectDescriptionHost":
    "Selecciona el número y luego vincula este servidor desde WhatsApp en tu teléfono.",
  "connector.whatsapp.kindLabel": "Número",
  "connector.whatsapp.kindPersonal": "Mi número personal",
  "connector.whatsapp.kindPersonalDescription":
    "Pokebots solo responde a tu chat «Envíate un mensaje» y a las personas que permitas. Las demás personas no reciben respuesta.",
  "connector.whatsapp.kindDedicated": "Un número solo para Pokebots",
  "connector.whatsapp.kindDedicatedDescription":
    "Pokebots responde desde este número a cada persona desconocida con un código para dártelo. Tú las apruebas aquí.",
  "connector.whatsapp.methodLabel": "Cómo vincular",
  "connector.whatsapp.methodQr": "Código QR",
  "connector.whatsapp.methodCode": "Código de vinculación",
  "connector.whatsapp.phoneLabel": "Número de teléfono",
  "connector.whatsapp.phoneDescription": "Con el código de país, por ejemplo +44 7700 900123.",
  "connector.whatsapp.phoneInvalid": "Escribe el número de teléfono con su código de país.",
  "connector.whatsapp.showQr": "Mostrar código QR",
  "connector.whatsapp.getCode": "Obtener código",
  "connector.whatsapp.starting": "Pidiendo un código a WhatsApp…",
  "connector.whatsapp.connectStepOpen": "Abre WhatsApp en tu teléfono",
  "connector.whatsapp.connectStepDevices":
    "Toca Ajustes, luego Dispositivos vinculados y luego Vincular un dispositivo",
  "connector.whatsapp.connectStepScan": "Apunta el teléfono a este código",
  "connector.whatsapp.connectWaiting": "Esperando al teléfono. El código cambia cada 20 segundos aproximadamente.",
  "connector.whatsapp.qrLabel": "Código QR para vincular WhatsApp",
  "connector.whatsapp.codeStepDevices": "En WhatsApp, abre Dispositivos vinculados y toca Vincular un dispositivo",
  "connector.whatsapp.codeStepPhone": "Toca Vincular con el número de teléfono",
  "connector.whatsapp.codeStepType": "Escribe este código en el teléfono",
  "connector.whatsapp.codeLabel": "Código de vinculación {code}",
  "connector.whatsapp.copyCode": "Copiar código",
  "connector.whatsapp.codeWaiting": "Esperando al teléfono.",
  "connector.whatsapp.failedTitle": "WhatsApp no se vinculó",
  "connector.whatsapp.failedTimeout": "El código caducó antes de que el teléfono lo usara.",
  "connector.whatsapp.failedRefused": "WhatsApp rechazó la vinculación. Espera unos minutos y vuelve a intentarlo.",
  "connector.whatsapp.failedBusy": "Hay otra vinculación en curso. Espera a que termine y vuelve a intentarlo.",
  "connector.whatsapp.failedUnavailable": "Pokebots no puede acceder a WhatsApp. Comprueba la conexión a internet.",
  "connector.whatsapp.tryAgain": "Reintentar",
  "connector.whatsapp.agentStepTitle": "Añadir el Orquestador de WhatsApp",
  "connector.whatsapp.agentStepDescription":
    "Este nuevo agente responde a los mensajes para Pokebots en {number} y en cada número que vincules más adelante.",
  "connector.whatsapp.orchestratorName": "Orquestador de WhatsApp",
  "connector.whatsapp.orchestratorRole": "Responde en WhatsApp y consulta al equipo",
  "connector.whatsapp.orchestratorDoesReceive": "Recibe primero cada mensaje de WhatsApp para Pokebots",
  "connector.whatsapp.orchestratorDoesDelegate": "Asigna cada tarea al agente más adecuado",
  "connector.whatsapp.orchestratorDoesAnswer": "Responde en el chat de WhatsApp",
  "connector.whatsapp.orchestratorModel": "Modelo",
  "connector.whatsapp.doneTitle": "Pokebots está vinculado a {number}",
  "connector.whatsapp.done": "Listo",
  "connector.whatsapp.disconnectTitle": "¿Desconectar {number}?",
  "connector.whatsapp.disconnectDescription":
    "Pokebots cierra la sesión de WhatsApp en {number}. Si Pokebots estaba apagado, quita también el dispositivo en WhatsApp > Dispositivos vinculados.",
  "connector.whatsapp.disconnectEffect": "Nadie podrá contactar con tus agentes a través de {number}.",
  "connector.whatsapp.removeEffectKept": "Las conversaciones y el Orquestador de WhatsApp permanecen en Pokebots.",
  "connector.whatsapp.removeEffectDeleted":
    "Es el último número, así que el Orquestador de WhatsApp y sus conversaciones se eliminan de Pokebots.",
  "connector.whatsapp.keep": "Mantener vinculado",
  "connector.whatsapp.close": "Cerrar",
  "connector.whatsapp.sendersTitle": "Quién puede escribir a {number}",
  "connector.whatsapp.sendersDescription": "Estos contactos y grupos pueden asignar trabajo a tus agentes.",
  "connector.whatsapp.sendersEmpty": "Solo tú puedes escribir. Añade un contacto o un grupo.",
  "connector.whatsapp.sendersLimit": "Un número puede permitir hasta {count} contactos y grupos.",
  "connector.whatsapp.senderGroup": "Grupo",
  "connector.whatsapp.removeSender": "Quitar",
  "connector.whatsapp.addContact": "Añadir contacto",
  "connector.whatsapp.addGroup": "Añadir grupo",
  "connector.whatsapp.contactTitle": "Añadir un contacto",
  "connector.whatsapp.contactDescription": "Esta persona puede asignar trabajo a tus agentes desde WhatsApp.",
  "connector.whatsapp.contactName": "Nombre",
  "connector.whatsapp.contactNameDescription": "Opcional. Si lo dejas vacío, la lista muestra el número de teléfono.",
  "connector.whatsapp.add": "Añadir",
  "connector.whatsapp.groupTitle": "Añadir un grupo",
  "connector.whatsapp.groupDescription":
    "Las personas de este grupo pueden asignar trabajo a tus agentes cuando mencionan el número o responden a sus mensajes.",
  "connector.whatsapp.groupSearch": "Buscar grupos",
  "connector.whatsapp.groupsLoading": "Leyendo los grupos…",
  "connector.whatsapp.groupsLoadFailed": "Pokebots no pudo leer los grupos",
  "connector.whatsapp.groupsEmpty": "Este número no está en ningún grupo.",
  "connector.whatsapp.groupsNoMatch": "Ningún grupo tiene este nombre.",
  "connector.whatsapp.groupAdded": "Añadido",
  "connector.whatsapp.requestsTitle": "Solicitudes para {number}",
  "connector.whatsapp.requestsDescription":
    "Estas personas escribieron al número y recibieron un código. Aprueba a una persona solo si te dio el mismo código.",
  "connector.whatsapp.requestsEmpty": "No hay solicitudes.",
  "connector.whatsapp.requestDetail": "Código {code} · {number}",
  "connector.whatsapp.approve": "Aprobar",
  "connector.whatsapp.deny": "Rechazar",
  "connector.onePassword.title": "1Password",
  "connector.onePassword.description":
    "Comparte con Pokebots una bóveda exclusiva de 1Password mediante una cuenta de servicio para que los agentes puedan iniciar sesión en sitios desde el navegador de Pokebots.",
  "connector.onePassword.howItWorks":
    "Al conectar, se crea una bóveda «Shared with Pokebots» en tu cuenta de 1Password y una cuenta de servicio que solo puede leer esa bóveda. Pokebots rellena los inicios de sesión guardados en su navegador en este equipo, por lo que solo se comparten los elementos que muevas a esa bóveda. Los agentes nunca ven contraseñas.",
  "connector.onePassword.connect": "Conectar 1Password",
  "connector.onePassword.setupTitle": "Configurar",
  "connector.onePassword.stepCliTitle": "Instalar la CLI de 1Password",
  "connector.onePassword.stepCliChecking": "Buscando la CLI de 1Password en este equipo",
  "connector.onePassword.stepCliInstalling": "Descargando la CLI de 1Password desde 1Password",
  "connector.onePassword.stepCliReady": "La versión {version} está instalada.",
  "connector.onePassword.stepCliMissing":
    "Pokebots la descarga desde 1Password a su propia carpeta. No necesita contraseña de administrador.",
  "connector.onePassword.stepCliManual":
    "Pokebots no puede instalarla en este equipo. Instálala desde 1Password y vuelve a esta página.",
  "connector.onePassword.installCli": "Instalar",
  "connector.onePassword.stepAppTitle": "Activar la integración con la CLI",
  "connector.onePassword.stepAppDescription":
    "En la aplicación de 1Password, abre Ajustes > Desarrollador y activa «Integrar con la CLI de 1Password».",
  "connector.onePassword.stepAppReady": "La aplicación de 1Password permite que la CLI cree la bóveda compartida.",
  "connector.onePassword.openApp": "Abrir 1Password",
  "connector.onePassword.openAppFailed": "Pokebots no pudo abrir 1Password.",
  "connector.onePassword.checkAgain": "Comprobar",
  "connector.onePassword.stepVaultTitle": "Crear la bóveda compartida",
  "connector.onePassword.stepVaultDescription":
    "Pokebots crea la bóveda «Shared with Pokebots» y una cuenta de servicio que solo puede leerla. 1Password te pide que lo apruebes.",
  "connector.onePassword.useTokenDescription":
    "En lugar de estos pasos, pega un token de cuenta de servicio de 1Password.com.",
  "connector.onePassword.useTokenAction": "Usar token",
  "connector.onePassword.tokenLabel": "Token de cuenta de servicio",
  "connector.onePassword.tokenPlaceholder": "ops_…",
  "connector.onePassword.connectWithToken": "Conectar",
  "connector.onePassword.approveInApp": "Aprueba la solicitud en la aplicación de 1Password",
  "connector.onePassword.cancel": "Cancelar",
  "connector.onePassword.chooseAccountTitle": "Elegir una cuenta",
  "connector.onePassword.chooseAccountDescription": "Pokebots crea la bóveda compartida en la cuenta que elijas.",
  "connector.onePassword.useAccount": "Usar esta cuenta",
  "connector.onePassword.vaultTitle": "Bóveda compartida",
  "connector.onePassword.vaultDescription":
    "Mueve un inicio de sesión a esta bóveda en 1Password para que los agentes puedan usarlo. Retíralo para impedir su uso.",
  "connector.onePassword.loginsLoading": "Leyendo los inicios de sesión de 1Password",
  "connector.onePassword.loginCount": {
    one: "{count} inicio de sesión",
    other: "{count} inicios de sesión",
  },
  "connector.onePassword.disconnect": "Desconectar",
  "connector.onePassword.disconnectTitle": "Desconectar 1Password",
  "connector.onePassword.disconnectSummary":
    "Pokebots olvida el token. La bóveda y la cuenta de servicio permanecen en 1Password; elimínalas allí si ya no las necesitas.",
  "connector.onePassword.actionFailed": "Pokebots no pudo cambiar la conexión de 1Password.",
  "connector.onePassword.statusConnected": "Conectado",
  "connector.onePassword.statusConnecting": "Conectando",
  "connector.onePassword.descriptionHost":
    "Comparte con Pokebots en {host} una bóveda exclusiva de 1Password mediante una cuenta de servicio, para que los agentes de {host} puedan iniciar sesión en sitios desde su navegador.",
  "connector.onePassword.howItWorksHost":
    "{host} se conecta con un token de cuenta de servicio. En 1Password.com, crea una cuenta de servicio que solo pueda leer la bóveda que compartes con Pokebots y pega aquí su token. {host} comprueba el token y lo guarda; este equipo no. Los agentes nunca ven una contraseña.",
  "connector.onePassword.disconnectSummaryHost":
    "{host} olvida el token. La bóveda y la cuenta de servicio permanecen en 1Password; elimínalas allí si ya no las necesitas.",
  "connector.onePassword.machinesTitle": "Tus equipos",
  "connector.onePassword.machinesDescription":
    "Pokebots crea una cuenta de servicio de solo lectura distinta para cada servidor que tienes o administras. Cada servidor lee la bóveda compartida con su propio token, así puedes desconectar un solo servidor.",
  "connector.onePassword.machinesShareNote":
    "Pokebots no elige quién más puede leer la bóveda. Para dar acceso a tu equipo, comparte la bóveda en 1Password.",
  "connector.onePassword.connectAllMachines": "Conectar todos mis equipos",
  "connector.onePassword.machinesAutomatic": "Configurar equipos nuevos automáticamente",
  "connector.onePassword.machinesAutomaticDescription":
    "Pokebots configura una vez cada servidor nuevo que tienes o administras. No vuelve a configurar un servidor después de que lo quitas.",
  "connector.onePassword.machinesEmpty": "Aún no te has unido a ningún servidor.",
  "connector.onePassword.machineConnected": {
    one: "Conectado · {count} inicio de sesión",
    other: "Conectado · {count} inicios de sesión",
  },
  "connector.onePassword.machineConnectedNoCount": "Conectado",
  "connector.onePassword.machineNotSetUp": "Sin configurar",
  "connector.onePassword.machineSettingUp": "Configurando",
  "connector.onePassword.machineFailed": "Error: {reason}",
  "connector.onePassword.machineRemoved":
    "Quitado. El servidor olvidó su token. Para detener también «{name}», revócala en 1Password.com en Developer > Service accounts.",
  "connector.onePassword.machineMember": "Solo un propietario o administrador puede configurar este servidor",
  "connector.onePassword.machineOffline": "Sin conexión",
  "connector.onePassword.machineNeedsUpdate": "Actualiza el servidor para usar 1Password",
  "connector.onePassword.machineChecking": "Comprobando",
  "connector.onePassword.machineConnect": "Conectar",
  "connector.onePassword.machineRemove": "Quitar",
  "connector.bitwarden.title": "Bitwarden",
  "connector.bitwarden.description": "Rellena los inicios de sesión del navegador desde Bitwarden.",
  "connector.bitwarden.setup":
    "Instala la CLI de Bitwarden e inicia sesión con bw login. Crea una carpeta llamada Shared with Pokebots y guarda en ella solo los inicios de sesión que puedan usar los agentes. Ejecuta bw unlock --raw y pega la clave de sesión abajo. No pegues tu contraseña maestra.",
  "connector.bitwarden.scope":
    "Todos los agentes de este equipo pueden usar los inicios de sesión coincidentes de Shared with Pokebots. Pokebots usa orígenes HTTPS exactos. No usa elementos que requieran solicitar la contraseña maestra ni una regla personalizada de coincidencia de URI.",
  "connector.bitwarden.session":
    "La clave de sesión permanece en memoria. Vuelve a conectarte tras 8 horas sin usar la bóveda o después de cerrar Pokebots. Desconectar detiene el acceso de Pokebots; no bloquea otros clientes de Bitwarden.",
  "connector.bitwarden.sessionKey": "Clave de sesión de Bitwarden",
  "connector.bitwarden.connect": "Conectar Bitwarden",
  "connector.bitwarden.disconnect": "Desconectar Bitwarden",
  "connector.bitwarden.disconnectAction": "Desconectar",
  "connector.bitwarden.disconnectSummary":
    "Pokebots olvida la clave de sesión. Los agentes ya no pueden rellenar inicios de sesión desde Bitwarden. Los demás clientes de Bitwarden siguen desbloqueados.",
  "connector.bitwarden.disconnectSummaryHost":
    "{host} elimina la clave de API y la contraseña maestra. Los agentes de {host} ya no pueden rellenar inicios de sesión desde Bitwarden.",
  "connector.bitwarden.connected": "Conectado",
  "connector.bitwarden.actionFailed": "Pokebots no pudo cambiar la conexión de Bitwarden.",
  "connector.bitwarden.descriptionHost":
    "Rellena los inicios de sesión del navegador en {host} desde Bitwarden o Vaultwarden.",
  "connector.bitwarden.setupHost":
    "{host} inicia sesión con su propia CLI de Bitwarden. En tu caja fuerte, crea una carpeta llamada Shared with Pokebots y pon en ella solo los inicios de sesión que los agentes pueden usar. En la caja fuerte web, abre Configuración › Seguridad › Claves y muestra tu clave de API. Introduce abajo la dirección del servidor, client_id, client_secret y tu contraseña maestra.",
  "connector.bitwarden.scopeHost":
    "Todos los agentes de {host} pueden usar los inicios de sesión coincidentes de Shared with Pokebots. Pokebots usa orígenes HTTPS exactos. No usa elementos que piden la contraseña maestra ni los que tienen una regla de coincidencia de URI personalizada.",
  "connector.bitwarden.sessionHost":
    "{host} guarda la clave de API y la contraseña maestra cifradas, para poder desbloquear de nuevo después de reiniciarse. Este ordenador no las guarda. Desconectar las elimina de {host}. {host} debe llegar a la dirección del servidor por HTTPS.",
  "connector.bitwarden.serverUrl": "Dirección del servidor",
  "connector.bitwarden.folderTitle": "Carpeta compartida",
  "connector.bitwarden.folderDescription":
    "Mueve un inicio de sesión a esta carpeta en Bitwarden para que los agentes puedan usarlo. Retíralo para impedir su uso.",
  "connector.bitwarden.folderName": "Shared with Pokebots",
  "connector.bitwarden.folderKind": "Carpeta en Bitwarden",
  "connector.bitwarden.clientId": "client_id de la clave de API",
  "connector.bitwarden.clientSecret": "client_secret de la clave de API",
  "connector.bitwarden.masterPassword": "Contraseña maestra",
  "connector.bitwarden.connecting": "Conectando",
  "connector.protonPass.title": "Proton Pass",
  "connector.protonPass.description":
    "Permite que los agentes inicien sesión en sitios con las credenciales de una bóveda compartida de Proton Pass.",
  "connector.protonPass.descriptionHost":
    "Permite que los agentes de {host} inicien sesión en sitios con las credenciales de una bóveda compartida de Proton Pass.",
  "connector.protonPass.connect": "Conectar",
  "connector.protonPass.moreWays": "Más formas de conectar",
  "connector.protonPass.useKey": "Usar una clave de acceso",
  "connector.protonPass.keyLabel": "Clave de acceso",
  "connector.protonPass.keyPlaceholder": "pst_…",
  "connector.protonPass.setupTitle": "Configurar",
  "connector.protonPass.setupDescription":
    "Conectar abre el inicio de sesión de Proton en tu navegador. Después, Pokebots crea la bóveda compartida y solo guarda una clave de solo lectura para ella.",
  "connector.protonPass.setupDescriptionHost":
    "Conectar abre el inicio de sesión de Proton en tu navegador. Después, {host} crea la bóveda compartida y solo guarda una clave de solo lectura para ella.",
  "connector.protonPass.vaultName": "Shared with Pokebots",
  "connector.protonPass.vaultSetup":
    "Pokebots crea esta bóveda al conectar. Mueve credenciales a ella para compartirlas.",
  "connector.protonPass.showSteps": "Ver pasos",
  "connector.protonPass.stepsLabel": "Pasos de conexión",
  "connector.protonPass.stepSignIn": "Iniciar sesión",
  "connector.protonPass.stepVault": "Crear la bóveda compartida",
  "connector.protonPass.stepDone": "Listo",
  "connector.protonPass.signInTitle": "Inicia sesión en Proton",
  "connector.protonPass.signInStarting":
    "Pokebots inicia el inicio de sesión. La página de Proton se abre en tu navegador.",
  "connector.protonPass.signInDescription":
    "El inicio de sesión está abierto en tu navegador. Proton pide tu contraseña y tu segundo factor.",
  "connector.protonPass.signInDescriptionHost":
    "El inicio de sesión para {host} está abierto en tu navegador. Proton pide tu contraseña y tu segundo factor.",
  "connector.protonPass.extraPasswordDescription": "Proton Pass pide tu contraseña adicional.",
  "connector.protonPass.extraPasswordWrong": "La contraseña adicional no es correcta. Escríbela de nuevo.",
  "connector.protonPass.extraPasswordLabel": "Contraseña adicional",
  "connector.protonPass.continue": "Continuar",
  "connector.protonPass.setupStepTitle": "Creando la bóveda compartida",
  "connector.protonPass.setupStepDescription":
    "Pokebots crea la bóveda «{vault}» y una clave de solo lectura para ella. Después cierra tu sesión de Proton.",
  "connector.protonPass.doneTitle": "Proton Pass está conectado",
  "connector.protonPass.doneDescription":
    "Mueve credenciales a «{vault}» para que los agentes inicien sesión con ellas.",
  "connector.protonPass.failedTitle": "Proton Pass no se conectó",
  "connector.protonPass.copyLink": "Copiar enlace",
  "connector.protonPass.linkCopied": "Copiado",
  "connector.protonPass.openAgain": "Abrir de nuevo",
  "connector.protonPass.done": "Listo",
  "connector.protonPass.close": "Cerrar",
  "connector.protonPass.statusConnecting": "Conectando",
  "connector.protonPass.statusConnected": "Conectado",
  "connector.protonPass.statusExpired": "Clave caducada",
  "connector.protonPass.expiredTitle": "La clave de Proton Pass caducó",
  "connector.protonPass.expiredDescription":
    "Los agentes no pueden iniciar sesión con tus credenciales compartidas hasta que vuelvas a iniciar sesión.",
  "connector.protonPass.reconnect": "Reconectar",
  "connector.protonPass.planTitle": "Proton Pass necesita un plan con Pass Plus",
  "connector.protonPass.planDescription":
    "La CLI de Proton Pass necesita un plan de Proton que incluya Pass Plus. Otros planes de pago, como Mail Plus, no la incluyen. Cambia tu plan y vuelve a conectar.",
  "connector.protonPass.vaultTitle": "Bóveda compartida",
  "connector.protonPass.vaultDescription":
    "Los agentes pueden iniciar sesión con las credenciales de esta bóveda. Mueve una credencial a ella para compartirla.",
  "connector.protonPass.loginCount": { one: "{count} inicio de sesión", other: "{count} inicios de sesión" },
  "connector.protonPass.loginsLoading": "Contando credenciales…",
  "connector.protonPass.keyExpires": "Solo lectura. Caduca el {date}.",
  "connector.protonPass.keyExpired": "Solo lectura. Caducó el {date}.",
  "connector.protonPass.keyNoExpiry": "Solo lectura. No caduca.",
  "connector.protonPass.disconnectTitle": "Desconectar Proton Pass",
  "connector.protonPass.disconnectSummary":
    "Pokebots elimina su clave de acceso en este equipo. La bóveda y sus credenciales se quedan en tu cuenta de Proton.",
  "connector.protonPass.disconnectSummaryHost":
    "Pokebots elimina su clave de acceso en {host}. La bóveda y sus credenciales se quedan en tu cuenta de Proton.",
  "connector.protonPass.disconnect": "Desconectar",
  "connector.protonPass.actionFailed": "Pokebots no pudo cambiar la conexión de Proton Pass.",
  "connector.keeper.title": "Keeper",
  "connector.keeper.description":
    "Permite que los agentes inicien sesión en sitios con las credenciales de una carpeta compartida de Keeper.",
  "connector.keeper.descriptionHost":
    "Permite que los agentes de {host} inicien sesión en sitios con las credenciales de una carpeta compartida de Keeper.",
  "connector.keeper.connect": "Conectar",
  "connector.keeper.setupTitle": "Iniciar sesión",
  "connector.keeper.setupDescription":
    "Escribe tu correo electrónico y tu contraseña maestra de Keeper. Pokebots se los da a Keeper Commander una sola vez y no los guarda. Keeper Commander es la herramienta de línea de comandos de Keeper.",
  "connector.keeper.setupDescriptionHost":
    "Escribe tu correo electrónico y tu contraseña maestra de Keeper. {host} se los da a Keeper Commander una sola vez y no los guarda. Keeper Commander es la herramienta de línea de comandos de Keeper.",
  "connector.keeper.emailLabel": "Correo electrónico",
  "connector.keeper.passwordLabel": "Contraseña maestra",
  "connector.keeper.folderName": "Shared with Pokebots",
  "connector.keeper.folderSetup":
    "Pokebots crea esta carpeta en tu bóveda al conectar. Mueve credenciales a ella para compartirlas.",
  "connector.keeper.showSteps": "Ver pasos",
  "connector.keeper.stepsLabel": "Pasos de conexión",
  "connector.keeper.stepSignIn": "Iniciar sesión",
  "connector.keeper.stepVerify": "Verificar",
  "connector.keeper.stepDone": "Listo",
  "connector.keeper.signInTitle": "Iniciando sesión en Keeper",
  "connector.keeper.signInDescription": "Keeper Commander está iniciando sesión con tu cuenta.",
  "connector.keeper.signInDescriptionHost": "{host} está iniciando sesión en Keeper con tu cuenta.",
  "connector.keeper.twoFactorTitle": "Escribe tu código",
  "connector.keeper.twoFactorDescription":
    "Keeper pide un código de dos pasos. Escribe el código de tu app de autenticación o del mensaje de texto.",
  "connector.keeper.deviceTitle": "Aprueba este dispositivo",
  "connector.keeper.deviceDescription":
    "Keeper envió un correo de aprobación y una notificación a tus otros dispositivos. Aprueba este dispositivo con el enlace del correo o en otro dispositivo y pulsa Continuar. O escribe el código del correo.",
  "connector.keeper.codeLabel": "Código",
  "connector.keeper.codeWrong": "El código no es correcto. Escríbelo de nuevo.",
  "connector.keeper.continue": "Continuar",
  "connector.keeper.setupStepTitle": "Creando la carpeta compartida",
  "connector.keeper.setupStepDescription":
    "Pokebots crea la carpeta «{folder}» en tu bóveda y activa el inicio de sesión para este dispositivo.",
  "connector.keeper.doneTitle": "Keeper está conectado",
  "connector.keeper.doneDescription": "Mueve credenciales a «{folder}» para que los agentes inicien sesión con ellas.",
  "connector.keeper.failedTitle": "Keeper no se conectó",
  "connector.keeper.done": "Listo",
  "connector.keeper.close": "Cerrar",
  "connector.keeper.statusConnecting": "Conectando",
  "connector.keeper.statusConnected": "Conectado",
  "connector.keeper.statusExpired": "Sesión terminada",
  "connector.keeper.expiredTitle": "La sesión de Keeper terminó",
  "connector.keeper.expiredDescription":
    "Los agentes no pueden iniciar sesión con tus credenciales compartidas hasta que vuelvas a conectar. Escribe tu contraseña maestra abajo.",
  "connector.keeper.planTitle": "Keeper Commander está bloqueado",
  "connector.keeper.planDescription":
    "Tu administrador de Keeper no permite Keeper Commander para esta cuenta. Pídele que lo permita y vuelve a conectar.",
  "connector.keeper.folderTitle": "Carpeta compartida",
  "connector.keeper.folderDescription":
    "Mueve una credencial a esta carpeta en Keeper para que los agentes inicien sesión con ella. Quítala para dejar de compartirla.",
  "connector.keeper.loginCount": { one: "{count} inicio de sesión", other: "{count} inicios de sesión" },
  "connector.keeper.loginsLoading": "Contando credenciales…",
  "connector.keeper.disconnectTitle": "Desconectar Keeper",
  "connector.keeper.disconnectSummary":
    "Pokebots cierra su sesión de Keeper en este equipo. La carpeta y sus credenciales se quedan en tu bóveda de Keeper.",
  "connector.keeper.disconnectSummaryHost":
    "Pokebots cierra su sesión de Keeper en {host}. La carpeta y sus credenciales se quedan en tu bóveda de Keeper.",
  "connector.keeper.disconnect": "Desconectar",
  "connector.keeper.actionFailed": "Pokebots no pudo cambiar la conexión de Keeper.",
} as const satisfies PartialTranslation<typeof source>;
