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
  "status.host.sharedRoomStopped": "Боты остановились на лимите. Отправьте сообщение, чтобы они продолжили.",
  "status.host.sharedRoomNoToolFree":
    "Пока я не могу здесь отвечать. Мой владелец может это изменить: в разделе «Настройки» откройте «Провайдеры» и подключите Claude, ChatGPT, DeepSeek или OpenRouter.",
  "status.host.sharedRoomGuestBusy": "Здесь слишком много запросов к ботам. Повторите попытку позже.",
  "status.host.sharedRoomAskedOwner": "Я спросил своего владельца.",
  "status.host.sharedRoomOwnerWaiting": "Я всё ещё жду ответа владельца. Спросите меня позже.",
  "status.host.sharedRoomActionStarted": "{agent} выполняет одобренное вами действие. Результат получите только вы.",
  "status.host.sharedRoomActionFailed": "{agent} не завершил одобренное вами действие. Причина показана в его сеансе.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} не начал действие, которое вы одобрили. Возможно, у него слишком много открытых сессий или его больше нет в этой комнате.",
  "status.host.sharedRoomActionKept":
    "{agent} завершил действие, которое вы одобрили, но сейчас не может отвечать в этой комнате. Результат находится в его сессии.",
  "status.host.sharedRoomUnreadable": "Я не смог на это ответить. Спросите меня ещё раз по-другому.",
  "status.host.sharedRoomFileUnavailable": "Файл недоступен: {name}",
  "status.host.sharedRoomJoined": "{person} присоединяется к комнате.",
  "status.host.sharedRoomLeft": "{person} покидает комнату.",
  "status.host.sharedRoomMemberRemoved": "{person}: удалён из комнаты.",
  "status.host.sharedRoomRenamed": "Комната теперь называется {name}.",
  "status.host.sharedRoomNewOwner": "{person} теперь владелец комнаты.",
} as const satisfies PartialTranslation<typeof source>;
