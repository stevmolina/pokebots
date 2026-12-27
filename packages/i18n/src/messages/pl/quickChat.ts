import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Szybki czat",
  "quickChat.agent.switch": "Zmień agenta. Teraz: {name}",
  "quickChat.agent.search": "Szukaj agentów",
  "quickChat.agent.noMatch": "Brak agenta o nazwie „{query}”",
  "quickChat.agent.none": "Ten serwer nie ma jeszcze agentów",
  "quickChat.agent.nonePlaceholder": "Napisz do swojego agenta",
  "quickChat.openInApp": "Otwórz w Pokebots",
  "quickChat.point.start": "Wskaż i czatuj",
  "quickChat.point.stop": "Zakończ wskazywanie",
  "quickChat.picks.label": "Wybrane z ekranu",
  "quickChat.picks.remove": "Usuń: {name}",
  "quickChat.picks.region": "Część ekranu",
  "quickChat.picks.pending": "Robienie zdjęcia…",
  "quickChat.picks.sendsWith": "Zostanie wysłane z wiadomością: {parts}",
  "quickChat.picks.picture": "obraz tej części",
  "quickChat.picks.appName": "nazwa aplikacji",
  "quickChat.picks.windowTitle": "tytuł okna",
  "quickChat.picks.page": "tytuł i adres strony",
  "quickChat.picks.selectedText": "zaznaczony tekst",
  "quickChat.pickError.failed": "Nie udało się wybrać z ekranu. Spróbuj ponownie.",
  "quickChat.pickError.limit": {
    one: "Możesz wybrać {count} część ekranu.",
    few: "Możesz wybrać maksymalnie {count} części ekranu.",
    many: "Możesz wybrać maksymalnie {count} części ekranu.",
    other: "Możesz wybrać maksymalnie {count} części ekranu.",
  },
  "quickChat.sendFailed": "Wiadomość do {name} nie została wysłana.",
  "quickChat.permission.screen": "Pokebots potrzebuje nagrywania ekranu, aby zrobić obraz wybranego miejsca.",
  "quickChat.permission.accessibility":
    "Włącz dostępność, aby wybrać pojedynczy przycisk, obraz lub tekst. Bez niej wybierasz całe okna.",
  "quickChat.permission.restart": "Jeśli po włączeniu nadal nie działa, uruchom Pokebots ponownie.",
  "quickChat.permission.open": "Otwórz Ustawienia systemowe",
} as const satisfies PartialTranslation<typeof source>;
