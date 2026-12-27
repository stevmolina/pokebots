import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Code-opvolging",
  "status.coding.ask.noPullRequest":
    "De agent is gestopt, maar er is geen pull request voor dit werk. De host heeft hem {attempts} keer gewekt zonder vooruitgang. Vertel hem wat hij nu moet doen of annuleer het werk.",
  "status.coding.ask.notMerged":
    "{pullRequests} is niet gemerged in {base}. De host heeft de agent {attempts} keer gewekt zonder vooruitgang. Je kunt hem op GitHub mergen of de agent vertellen wat hem tegenhoudt.",
  "status.coding.ask.draft":
    "{pullRequests} is nog een concept. De host heeft de agent {attempts} keer gewekt zonder vooruitgang. Vertel hem wat er ontbreekt of markeer de pull request op GitHub als klaar.",
  "status.coding.ask.checksFailed":
    "De controles van {pullRequests} mislukken en de agent kon ze in {attempts} pogingen niet herstellen. Vertel hem hoe hij verder moet of herstel de controles op GitHub.",
  "status.coding.ask.conflict":
    "{pullRequests} heeft mergeconflicten en de agent kon ze in {attempts} pogingen niet oplossen. Vertel hem welke wijzigingen moeten blijven of los ze op GitHub op.",
  "status.coding.ask.changesRequested":
    "Een reviewer vroeg om wijzigingen in {pullRequests} en de agent kwam in {attempts} pogingen niet verder. Vertel hem hoe hij op de review moet reageren.",
  "status.coding.ask.closed":
    "{pullRequests} is gesloten zonder merge. Heropen hem op GitHub, laat de agent een nieuwe openen of annuleer het werk.",
  "status.coding.ask.wrongBase":
    "{pullRequests} gaat niet naar {base}, dus het werk staat daar nog niet. Vertel de agent welke branch het werk moet bevatten.",
  "status.coding.ask.waitingChecks":
    "GitHub wacht na meer dan {hours} uur nog op de controles van {pullRequests}. Bekijk de controles op GitHub of vertel de agent wat hij moet doen.",
  "status.coding.ask.waitingReview":
    "GitHub heeft een goedkeurende review nodig voordat {pullRequests} kan worden gemerged. De agent kan zijn eigen werk niet goedkeuren. Keur het goed op GitHub, dan gaat de host verder zonder antwoord hier.",
  "status.coding.ask.githubUnreadable":
    "De host kon {pullRequests} op GitHub {minutes} minuten lang niet lezen. Controleer of GitHub verbonden is en deze repository kan openen. De host probeert het vanzelf opnieuw.",
  "status.coding.ask.deployment":
    "De code van {pullRequests} is gemerged, maar niets bewijst dat die is uitgerold. Controleer de draaiende versie en antwoord dan hier.",
  "status.coding.ask.report":
    "Het werk is klaar op GitHub: {pullRequests}. De agent heeft je het resultaat niet gemeld. Vraag het hem opnieuw of sluit dit werk.",
  "status.coding.ask.tooManyTurns":
    "De host heeft de agent sinds je laatste bericht {attempts} keer gewekt en het werk is nog niet klaar. Dit ontbreekt nu: {pullRequests}. Vertel de agent hoe hij verder moet of annuleer het werk.",
  "status.coding.answer.tryAgain": "Opnieuw proberen",
  "status.coding.answer.checkAgain": "Opnieuw controleren",
  "status.coding.answer.leaveOpen": "Pull request open laten",
  "status.coding.answer.cancel": "Dit werk annuleren",
  "status.coding.answer.itIsLive": "Het staat live",
  "status.coding.answer.markDone": "Dit werk als klaar sluiten",
  "status.coding.value.defaultBranch": "de standaardbranch",
  "status.coding.value.noPullRequest": "een pull request",
} as const satisfies PartialTranslation<typeof source>;
