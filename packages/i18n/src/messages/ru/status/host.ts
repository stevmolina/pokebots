import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Этот Pokebots зарегистрирован для доступа через WebRTC.",
  "status.host.keyRotated": "Ключ сервера изменён. Связанные устройства остаются связанными.",
  "status.host.identityUpdated": "Идентификатор сервера обновлён.",
  "status.host.starting": "Запуск хоста WebRTC…",
  "status.host.ready": "Этот Pokebots готов к подключениям WebRTC.",
  "status.host.signalLost": "Другие устройства сейчас не могут подключиться к этому Pokebots. Он подключается снова.",
  "status.host.stopping": "Перевод этого Pokebots в приватный режим…",
  "status.host.private": "Этот Pokebots приватный.",
  "status.host.removed": "Этот Pokebots удалён из вашего аккаунта. Опубликуйте его снова, чтобы открыть доступ.",
  "status.host.bridgeRoomNotice": "Канал, общий для серверов Pokebots. В каждом сообщении указан его сервер.",
  "status.host.bridgeJoinedNote": "{person} добавляет #{channel} на сервере {server}.",
  "status.host.bridgeLeftNote": "{server} покидает эту комнату.",
  "status.host.bridgeLinkedNote":
    "{person} связывает этот канал с комнатой {room}. Теперь сообщения отсюда уходят на каждый сервер комнаты.",
  "status.host.bridgeUnlinkedNote": "{person} отвязывает этот канал от комнаты {room}.",
} as const satisfies PartialTranslation<typeof source>;
