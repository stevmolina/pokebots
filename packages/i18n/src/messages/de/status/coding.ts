import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Coding-Nachverfolgung",
  "status.coding.ask.noPullRequest":
    "Der Agent hat aufgehört, aber für diese Arbeit gibt es keinen Pull Request. Der Host hat ihn {attempts}-mal ohne Fortschritt geweckt. Sag ihm, was er als Nächstes tun soll, oder brich die Arbeit ab.",
  "status.coding.ask.notMerged":
    "{pullRequests} ist nicht in {base} gemergt. Der Host hat den Agenten {attempts}-mal ohne Fortschritt geweckt. Du kannst auf GitHub mergen oder dem Agenten sagen, was im Weg steht.",
  "status.coding.ask.draft":
    "{pullRequests} ist noch ein Entwurf. Der Host hat den Agenten {attempts}-mal ohne Fortschritt geweckt. Sag ihm, was fehlt, oder markiere den Pull Request auf GitHub als bereit.",
  "status.coding.ask.checksFailed":
    "Die Checks von {pullRequests} schlagen fehl, und der Agent konnte sie in {attempts} Versuchen nicht beheben. Sag ihm, wie es weitergeht, oder behebe die Checks auf GitHub.",
  "status.coding.ask.conflict":
    "{pullRequests} hat Merge-Konflikte, und der Agent konnte sie in {attempts} Versuchen nicht lösen. Sag ihm, welche Änderungen bleiben sollen, oder löse sie auf GitHub.",
  "status.coding.ask.changesRequested":
    "Ein Reviewer hat Änderungen in {pullRequests} verlangt, und der Agent kam in {attempts} Versuchen nicht weiter. Sag ihm, wie er auf das Review antworten soll.",
  "status.coding.ask.closed":
    "{pullRequests} wurde ohne Merge geschlossen. Öffne ihn auf GitHub wieder, lass den Agenten einen neuen öffnen oder brich die Arbeit ab.",
  "status.coding.ask.wrongBase":
    "{pullRequests} geht nicht in {base}, also ist die Arbeit dort noch nicht angekommen. Sag dem Agenten, in welchen Branch die Arbeit gehört.",
  "status.coding.ask.waitingChecks":
    "GitHub wartet nach mehr als {hours} Stunden noch auf die Checks von {pullRequests}. Sieh dir die Checks auf GitHub an oder sag dem Agenten, was er tun soll.",
  "status.coding.ask.waitingReview":
    "GitHub braucht ein genehmigendes Review, bevor {pullRequests} gemergt werden kann. Der Agent kann seine eigene Arbeit nicht genehmigen. Genehmige sie auf GitHub, dann macht der Host ohne Antwort hier weiter.",
  "status.coding.ask.githubUnreadable":
    "Der Host konnte {pullRequests} auf GitHub {minutes} Minuten lang nicht lesen. Prüfe, ob GitHub verbunden ist und dieses Repository öffnen kann. Der Host versucht es von selbst erneut.",
  "status.coding.ask.deployment":
    "Der Code von {pullRequests} ist gemergt, aber nichts belegt, dass er bereitgestellt ist. Prüfe die laufende Version und antworte dann hier.",
  "status.coding.ask.report":
    "Die Arbeit ist auf GitHub fertig: {pullRequests}. Der Agent hat dir das Ergebnis nicht gemeldet. Frag ihn noch einmal oder schließ diese Arbeit ab.",
  "status.coding.ask.tooManyTurns":
    "Der Host hat den Agenten seit deiner letzten Nachricht {attempts}-mal geweckt, und die Arbeit ist noch nicht fertig. Jetzt fehlt: {pullRequests}. Sag dem Agenten, wie es weitergeht, oder brich die Arbeit ab.",
  "status.coding.answer.tryAgain": "Erneut versuchen",
  "status.coding.answer.checkAgain": "Erneut prüfen",
  "status.coding.answer.leaveOpen": "Pull Request offen lassen",
  "status.coding.answer.cancel": "Diese Arbeit abbrechen",
  "status.coding.answer.itIsLive": "Es ist live",
  "status.coding.answer.markDone": "Diese Arbeit als erledigt schließen",
  "status.coding.value.defaultBranch": "den Standard-Branch",
  "status.coding.value.noPullRequest": "ein Pull Request",
} as const satisfies PartialTranslation<typeof source>;
