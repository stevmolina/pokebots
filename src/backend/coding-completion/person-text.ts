/**
 * The English text that a person reads in a question of the host. The app gives the engine
 * `sourceText`, and these messages are its fallback for a run without the catalogs.
 */
const MESSAGES = {
  "coding.ask.noPullRequest":
    "The agent stopped, but there is no pull request for this work. The host woke it {attempts} times without progress. Tell it what to do next, or cancel the work.",
  "coding.ask.notMerged":
    "{pullRequests} is not merged into {base}. The host woke the agent {attempts} times without progress. You can merge it on GitHub, or tell the agent what blocks it.",
  "coding.ask.draft":
    "{pullRequests} is still a draft. The host woke the agent {attempts} times without progress. Tell it what is missing, or mark the pull request as ready on GitHub.",
  "coding.ask.checksFailed":
    "The checks of {pullRequests} fail, and the agent could not fix them in {attempts} attempts. Tell it how to continue, or fix the checks on GitHub.",
  "coding.ask.conflict":
    "{pullRequests} has merge conflicts, and the agent could not resolve them in {attempts} attempts. Tell it which changes to keep, or resolve them on GitHub.",
  "coding.ask.changesRequested":
    "A reviewer asked for changes in {pullRequests}, and the agent made no progress in {attempts} attempts. Tell it how to answer the review.",
  "coding.ask.closed":
    "{pullRequests} is closed without a merge. Reopen it on GitHub, tell the agent to open a new one, or cancel the work.",
  "coding.ask.wrongBase":
    "{pullRequests} does not go into {base}, so the work is not there yet. Tell the agent which branch must have the work.",
  "coding.ask.waitingChecks":
    "GitHub still waits for the checks of {pullRequests} after more than {hours} hours. Look at the checks on GitHub, or tell the agent what to do.",
  "coding.ask.waitingReview":
    "GitHub needs an approving review before {pullRequests} can merge. The agent cannot approve its own work. Approve it on GitHub, and the host continues without an answer here.",
  "coding.ask.githubUnreadable":
    "The host could not read {pullRequests} on GitHub for {minutes} minutes. Check that GitHub is connected and that it can open this repository. The host tries again by itself.",
  "coding.ask.deployment":
    "The code of {pullRequests} is merged, but nothing proves that it is deployed. Check the running version, then answer here.",
  "coding.ask.report":
    "The work is complete on GitHub: {pullRequests}. The agent did not report the result to you. Ask it again, or close this work.",
  "coding.ask.tooManyTurns":
    "The host woke the agent {attempts} times since your last message, and the work is still not complete. Missing now: {pullRequests}. Tell the agent how to continue, or cancel the work.",
  "coding.answer.tryAgain": "Try again",
  "coding.answer.checkAgain": "Check again",
  "coding.answer.leaveOpen": "Leave the pull request open",
  "coding.answer.cancel": "Cancel this work",
  "coding.answer.itIsLive": "It is live",
  "coding.answer.markDone": "Close this work as done",
  "coding.value.defaultBranch": "the default branch",
  "coding.value.noPullRequest": "a pull request",
} as const;

export type CodingPersonTextKey = keyof typeof MESSAGES;

/** The placeholders of the messages. Each message uses only some of them. */
export interface CodingPersonTextValues {
  pullRequests: string;
  base: string;
  attempts: number;
  hours: number;
  minutes: number;
}

export type CodingPersonText = (key: CodingPersonTextKey, values: CodingPersonTextValues) => string;

export const codingPersonText: CodingPersonText = (key, values) =>
  MESSAGES[key]
    .replaceAll("{pullRequests}", () => values.pullRequests)
    .replaceAll("{base}", () => values.base)
    .replaceAll("{attempts}", String(values.attempts))
    .replaceAll("{hours}", String(values.hours))
    .replaceAll("{minutes}", String(values.minutes));
