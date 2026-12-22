import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Чат из другого приложения не может использовать устройства.",
  "error.shiply.agentNotLinked":
    "У человека, который отправил запрос, нет привязанной учётной записи Shiply. Её можно привязать в разделе «Устройства».",
  "error.shiply.agentSeveralPeople":
    "В этом ходе запросы отправили несколько человек, поэтому агент не может использовать учётную запись Shiply. Запрос должен отправить один человек.",
  "error.shiply.badAnswer": "Shiply прислал ответ, который это приложение не может прочитать.",
  "error.shiply.codeExpired": "Срок действия кода привязки истёк. Начните привязку заново.",
  "error.shiply.costChanged": "Стоимость устройства изменилась. Прочитайте её ещё раз перед подтверждением.",
  "error.shiply.failed": "Не удалось выполнить операцию Shiply.",
  "error.shiply.linkDenied": "Привязка отклонена на странице Shiply.",
  "error.shiply.linkExpired": "Привязка Shiply закончилась. Привяжите учётную запись снова.",
  "error.shiply.linkFailed": "Не удалось сохранить привязку Shiply на этом компьютере.",
  "error.shiply.linkRevoked": "Эта привязка удалена в Shiply. Привяжите учётную запись снова.",
  "error.shiply.notLinked": "Учётная запись Shiply не привязана.",
  "error.shiply.offerOff": "Этот компьютер не предоставляет свои устройства. Включите это в разделе «Устройства».",
  "error.shiply.offerUnsupported": "На этом компьютере нет симуляторов для предоставления.",
  "error.shiply.offline": "Shiply недоступен. Повторите попытку позже.",
  "error.shiply.ownerOnly": "Только владелец этого компьютера может предоставлять его устройства.",
  "error.shiply.refused": "Shiply отклонил запрос ({code}).",
  "error.shiply.replayNotReady": "Запись ещё не готова.",
  "error.shiply.requestEnded": "Этот запрос подтверждения завершён. Запустите устройство снова.",
  "error.shiply.requestNotFound": "Этот запрос подтверждения не найден.",
  "error.shiply.unavailable": "Shiply недоступен на этом сервере.",
} as const satisfies PartialTranslation<typeof source>;
