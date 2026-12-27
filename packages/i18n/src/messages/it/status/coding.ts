import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Controllo del codice",
  "status.coding.ask.noPullRequest":
    "L’agente si è fermato, ma non c’è nessuna pull request per questo lavoro. L’host lo ha riattivato {attempts} volte senza progressi. Digli cosa fare adesso o annulla il lavoro.",
  "status.coding.ask.notMerged":
    "{pullRequests} non è unita in {base}. L’host ha riattivato l’agente {attempts} volte senza progressi. Puoi unirla su GitHub o dire all’agente cosa la blocca.",
  "status.coding.ask.draft":
    "{pullRequests} è ancora una bozza. L’host ha riattivato l’agente {attempts} volte senza progressi. Digli cosa manca o segna la pull request come pronta su GitHub.",
  "status.coding.ask.checksFailed":
    "I controlli di {pullRequests} falliscono e l’agente non è riuscito a correggerli in {attempts} tentativi. Digli come continuare o correggi i controlli su GitHub.",
  "status.coding.ask.conflict":
    "{pullRequests} ha conflitti di unione e l’agente non è riuscito a risolverli in {attempts} tentativi. Digli quali modifiche tenere o risolvili su GitHub.",
  "status.coding.ask.changesRequested":
    "Un revisore ha chiesto modifiche in {pullRequests} e l’agente non ha fatto progressi in {attempts} tentativi. Digli come rispondere alla revisione.",
  "status.coding.ask.closed":
    "{pullRequests} è stata chiusa senza unione. Riaprila su GitHub, chiedi all’agente di aprirne una nuova o annulla il lavoro.",
  "status.coding.ask.wrongBase":
    "{pullRequests} non va in {base}, quindi il lavoro non è ancora lì. Di’ all’agente quale ramo deve contenere il lavoro.",
  "status.coding.ask.waitingChecks":
    "GitHub aspetta ancora i controlli di {pullRequests} dopo più di {hours} ore. Guarda i controlli su GitHub o di’ all’agente cosa fare.",
  "status.coding.ask.waitingReview":
    "GitHub richiede una revisione di approvazione prima di unire {pullRequests}. L’agente non può approvare il proprio lavoro. Approvalo su GitHub e l’host continuerà senza una risposta qui.",
  "status.coding.ask.githubUnreadable":
    "L’host non è riuscito a leggere {pullRequests} su GitHub per {minutes} minuti. Controlla che GitHub sia collegato e possa aprire questo repository. L’host riprova da solo.",
  "status.coding.ask.deployment":
    "Il codice di {pullRequests} è unito, ma nulla dimostra che sia distribuito. Controlla la versione in esecuzione, poi rispondi qui.",
  "status.coding.ask.report":
    "Il lavoro è completo su GitHub: {pullRequests}. L’agente non ti ha comunicato il risultato. Chiediglielo di nuovo o chiudi questo lavoro.",
  "status.coding.ask.tooManyTurns":
    "L’host ha riattivato l’agente {attempts} volte dal tuo ultimo messaggio e il lavoro non è ancora completo. Ora manca: {pullRequests}. Di’ all’agente come continuare o annulla il lavoro.",
  "status.coding.answer.tryAgain": "Riprova",
  "status.coding.answer.checkAgain": "Controlla di nuovo",
  "status.coding.answer.leaveOpen": "Lascia aperta la pull request",
  "status.coding.answer.cancel": "Annulla questo lavoro",
  "status.coding.answer.itIsLive": "È online",
  "status.coding.answer.markDone": "Chiudi questo lavoro come fatto",
  "status.coding.value.defaultBranch": "il ramo predefinito",
  "status.coding.value.noPullRequest": "una pull request",
} as const satisfies PartialTranslation<typeof source>;
