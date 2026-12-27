import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Nadzór nad kodem",
  "status.coding.ask.noPullRequest":
    "Agent się zatrzymał, ale nie ma pull requesta dla tej pracy. Host obudził go {attempts} razy bez postępu. Powiedz mu, co ma zrobić dalej, albo anuluj pracę.",
  "status.coding.ask.notMerged":
    "{pullRequests} nie jest scalony z: {base}. Host obudził agenta {attempts} razy bez postępu. Możesz scalić go w GitHubie albo powiedzieć agentowi, co go blokuje.",
  "status.coding.ask.draft":
    "{pullRequests} to nadal wersja robocza. Host obudził agenta {attempts} razy bez postępu. Powiedz mu, czego brakuje, albo oznacz pull request w GitHubie jako gotowy.",
  "status.coding.ask.checksFailed":
    "Testy {pullRequests} kończą się błędem, a agent nie naprawił ich w {attempts} próbach. Powiedz mu, jak kontynuować, albo napraw testy w GitHubie.",
  "status.coding.ask.conflict":
    "{pullRequests} ma konflikty scalania, a agent nie rozwiązał ich w {attempts} próbach. Powiedz mu, które zmiany zachować, albo rozwiąż je w GitHubie.",
  "status.coding.ask.changesRequested":
    "Recenzent poprosił o zmiany w {pullRequests}, a agent nie zrobił postępu w {attempts} próbach. Powiedz mu, jak odpowiedzieć na recenzję.",
  "status.coding.ask.closed":
    "{pullRequests} został zamknięty bez scalenia. Otwórz go ponownie w GitHubie, poleć agentowi otworzyć nowy albo anuluj pracę.",
  "status.coding.ask.wrongBase":
    "{pullRequests} nie trafia do celu: {base}, więc pracy jeszcze tam nie ma. Powiedz agentowi, która gałąź ma zawierać tę pracę.",
  "status.coding.ask.waitingChecks":
    "GitHub nadal czeka na testy {pullRequests} po ponad {hours} godz. Sprawdź testy w GitHubie albo powiedz agentowi, co ma zrobić.",
  "status.coding.ask.waitingReview":
    "GitHub wymaga zatwierdzającej recenzji, zanim {pullRequests} będzie można scalić. Agent nie może zatwierdzić własnej pracy. Zatwierdź ją w GitHubie, a host będzie kontynuować bez odpowiedzi tutaj.",
  "status.coding.ask.githubUnreadable":
    "Host nie mógł odczytać {pullRequests} w GitHubie przez {minutes} min. Sprawdź, czy GitHub jest połączony i może otworzyć to repozytorium. Host sam spróbuje ponownie.",
  "status.coding.ask.deployment":
    "Kod {pullRequests} jest scalony, ale nic nie potwierdza, że został wdrożony. Sprawdź działającą wersję, a potem odpowiedz tutaj.",
  "status.coding.ask.report":
    "Praca jest ukończona w GitHubie: {pullRequests}. Agent nie przekazał ci wyniku. Zapytaj go ponownie albo zamknij tę pracę.",
  "status.coding.ask.tooManyTurns":
    "Host obudził agenta {attempts} razy od twojej ostatniej wiadomości, a praca nadal nie jest ukończona. Teraz brakuje: {pullRequests}. Powiedz agentowi, jak kontynuować, albo anuluj pracę.",
  "status.coding.answer.tryAgain": "Spróbuj ponownie",
  "status.coding.answer.checkAgain": "Sprawdź ponownie",
  "status.coding.answer.leaveOpen": "Zostaw pull request otwarty",
  "status.coding.answer.cancel": "Anuluj tę pracę",
  "status.coding.answer.itIsLive": "Działa na produkcji",
  "status.coding.answer.markDone": "Zamknij tę pracę jako gotową",
  "status.coding.value.defaultBranch": "gałąź domyślna",
  "status.coding.value.noPullRequest": "pull request",
} as const satisfies PartialTranslation<typeof source>;
