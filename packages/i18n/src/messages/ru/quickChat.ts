import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Быстрый чат",
  "quickChat.agent.switch": "Сменить агента. Сейчас: {name}",
  "quickChat.agent.search": "Поиск агентов",
  "quickChat.agent.noMatch": "Нет агента с именем «{query}»",
  "quickChat.agent.none": "На этом сервере пока нет агентов",
  "quickChat.agent.nonePlaceholder": "Напишите агенту",
  "quickChat.openInApp": "Открыть в Pokebots",
  "quickChat.point.start": "Указать и спросить",
  "quickChat.point.stop": "Закончить выбор",
  "quickChat.picks.label": "Выбрано на экране",
  "quickChat.picks.remove": "Убрать: {name}",
  "quickChat.picks.region": "Часть экрана",
  "quickChat.picks.pending": "Делаем снимок…",
  "quickChat.picks.sendsWith": "Уйдёт вместе с сообщением: {parts}",
  "quickChat.picks.picture": "снимок этой части",
  "quickChat.picks.appName": "название приложения",
  "quickChat.picks.windowTitle": "заголовок окна",
  "quickChat.picks.page": "название и адрес страницы",
  "quickChat.picks.selectedText": "выделенный текст",
  "quickChat.pickError.failed": "Не удалось выбрать на экране. Попробуйте ещё раз.",
  "quickChat.pickError.limit": {
    one: "Можно выбрать {count} часть экрана.",
    few: "Можно выбрать до {count} частей экрана.",
    many: "Можно выбрать до {count} частей экрана.",
    other: "Можно выбрать до {count} части экрана.",
  },
  "quickChat.sendFailed": "Сообщение для {name} не отправлено.",
  "quickChat.permission.screen": "Pokebots нужен доступ к записи экрана, чтобы сделать снимок выбранного.",
  "quickChat.permission.accessibility":
    "Включите универсальный доступ, чтобы выбирать отдельные кнопки, картинки или текст. Без него выбираются целые окна.",
  "quickChat.permission.restart": "Если после включения не заработает, перезапустите Pokebots.",
  "quickChat.permission.open": "Открыть Системные настройки",
} as const satisfies PartialTranslation<typeof source>;
