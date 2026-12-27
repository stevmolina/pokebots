import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Контроль кода",
  "status.coding.ask.noPullRequest":
    "Агент остановился, но для этой работы нет pull request. Хост будил его {attempts} раз без результата. Скажите ему, что делать дальше, или отмените работу.",
  "status.coding.ask.notMerged":
    "{pullRequests}: слияние не выполнено, цель: {base}. Хост будил агента {attempts} раз без результата. Вы можете выполнить слияние на GitHub или сказать агенту, что мешает.",
  "status.coding.ask.draft":
    "{pullRequests} всё ещё черновик. Хост будил агента {attempts} раз без результата. Скажите ему, чего не хватает, или отметьте pull request на GitHub как готовый.",
  "status.coding.ask.checksFailed":
    "Проверки {pullRequests} не проходят, и агент не смог исправить их за {attempts} попыток. Скажите ему, как продолжить, или исправьте проверки на GitHub.",
  "status.coding.ask.conflict":
    "В {pullRequests} есть конфликты слияния, и агент не смог решить их за {attempts} попыток. Скажите ему, какие изменения оставить, или решите конфликты на GitHub.",
  "status.coding.ask.changesRequested":
    "Рецензент запросил изменения в {pullRequests}, и агент не продвинулся за {attempts} попыток. Скажите ему, как ответить на рецензию.",
  "status.coding.ask.closed":
    "{pullRequests} закрыт без слияния. Откройте его снова на GitHub, попросите агента открыть новый или отмените работу.",
  "status.coding.ask.wrongBase":
    "{pullRequests} идёт не туда, куда нужно ({base}), поэтому работы там ещё нет. Скажите агенту, в какой ветке должна быть работа.",
  "status.coding.ask.waitingChecks":
    "GitHub всё ещё ждёт проверок {pullRequests}, прошло больше {hours} ч. Посмотрите проверки на GitHub или скажите агенту, что делать.",
  "status.coding.ask.waitingReview":
    "GitHub требует одобряющую рецензию перед слиянием {pullRequests}. Агент не может одобрить свою работу. Одобрите её на GitHub, и хост продолжит без ответа здесь.",
  "status.coding.ask.githubUnreadable":
    "Хост не мог прочитать {pullRequests} на GitHub в течение {minutes} мин. Проверьте, что GitHub подключён и может открыть этот репозиторий. Хост попробует снова сам.",
  "status.coding.ask.deployment":
    "Код {pullRequests} слит, но ничто не подтверждает, что он развёрнут. Проверьте работающую версию и ответьте здесь.",
  "status.coding.ask.report":
    "Работа на GitHub завершена: {pullRequests}. Агент не сообщил вам результат. Спросите его ещё раз или закройте эту работу.",
  "status.coding.ask.tooManyTurns":
    "Хост будил агента {attempts} раз после вашего последнего сообщения, а работа всё ещё не завершена. Сейчас не хватает: {pullRequests}. Скажите агенту, как продолжить, или отмените работу.",
  "status.coding.answer.tryAgain": "Попробовать снова",
  "status.coding.answer.checkAgain": "Проверить снова",
  "status.coding.answer.leaveOpen": "Оставить pull request открытым",
  "status.coding.answer.cancel": "Отменить эту работу",
  "status.coding.answer.itIsLive": "Уже работает",
  "status.coding.answer.markDone": "Закрыть эту работу как готовую",
  "status.coding.value.defaultBranch": "ветка по умолчанию",
  "status.coding.value.noPullRequest": "pull request",
} as const satisfies PartialTranslation<typeof source>;
