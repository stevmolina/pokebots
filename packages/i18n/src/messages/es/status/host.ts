import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Se registró este Pokebots para el acceso WebRTC.",
  "status.host.keyRotated": "Clave del servidor cambiada. Los dispositivos vinculados siguen vinculados.",
  "status.host.identityUpdated": "Identidad del servidor actualizada.",
  "status.host.starting": "Iniciando el host WebRTC…",
  "status.host.ready": "Este Pokebots está listo para conexiones WebRTC.",
  "status.host.signalLost": "Otros dispositivos no pueden llegar a este Pokebots ahora. Se vuelve a conectar.",
  "status.host.stopping": "Haciendo privado este Pokebots…",
  "status.host.private": "Este Pokebots es privado.",
  "status.host.removed": "Este Pokebots se quitó de tu cuenta. Publícalo de nuevo para compartirlo.",
  "status.host.bridgeRoomNotice": "Un canal que comparten servidores de Pokebots. Cada mensaje indica su servidor.",
  "status.host.bridgeJoinedNote": "{person} añadió #{channel} en {server}.",
  "status.host.bridgeLeftNote": "{server} salió de esta sala.",
  "status.host.bridgeLinkedNote":
    "{person} vinculó este canal a la sala {room}. Ahora los mensajes de aquí van a cada servidor de la sala.",
  "status.host.bridgeUnlinkedNote": "{person} desvinculó este canal de la sala {room}.",
  "status.host.sharedRoomChooseRecipient":
    "Hay más de un bot con ese nombre. Elige uno de la lista de @ y vuelve a enviar el mensaje.",
  "status.host.sharedRoomStopped": "Los bots se detuvieron en el límite. Envía un mensaje para que continúen.",
  "status.host.sharedRoomNoToolFree":
    "Todavía no puedo responder aquí. Mi propietario puede cambiarlo: en Ajustes, abre Proveedores y conecta Claude, ChatGPT, DeepSeek u OpenRouter.",
  "status.host.sharedRoomGuestBusy": "Hay demasiadas solicitudes para los bots de aquí. Inténtalo más tarde.",
  "status.host.sharedRoomAskedOwner": "Le pregunté a mi dueño.",
  "status.host.sharedRoomOwnerWaiting": "Todavía espero una respuesta de mi dueño. Pregúntame de nuevo más tarde.",
  "status.host.sharedRoomActionStarted": "{agent} trabaja en la acción que aprobaste. Solo tú recibes el resultado.",
  "status.host.sharedRoomActionFailed": "{agent} no terminó la acción que aprobaste. Su sesión muestra el motivo.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} no empezó la acción que aprobaste. Puede tener demasiadas sesiones abiertas, o ya no está en esta sala.",
  "status.host.sharedRoomActionKept":
    "{agent} terminó la acción que aprobaste, pero ahora no puede responder en esta sala. El resultado está en su sesión.",
  "status.host.sharedRoomUnreadable": "No pude responder a eso. Pregúntame otra vez de otra manera.",
  "status.host.sharedRoomFileUnavailable": "Archivo no disponible: {name}",
  "status.host.sharedRoomJoined": "{person} se unió a la sala.",
  "status.host.sharedRoomLeft": "{person} salió de la sala.",
  "status.host.sharedRoomMemberRemoved": "{person} fue eliminado de la sala.",
  "status.host.sharedRoomRenamed": "La sala ahora se llama {name}.",
  "status.host.sharedRoomNewOwner": "{person} ahora es el propietario de la sala.",
} as const satisfies PartialTranslation<typeof source>;
