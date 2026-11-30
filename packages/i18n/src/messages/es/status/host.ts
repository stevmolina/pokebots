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
} as const satisfies PartialTranslation<typeof source>;
