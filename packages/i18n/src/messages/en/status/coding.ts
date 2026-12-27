import { defineMessages } from "../../../message";

export const messages = defineMessages("status.coding", {
  // Coding work that the host keeps open until it is merged. A person reads these in a question.
  "status.coding.sender": "Coding follow-up",
  "status.coding.ask.noPullRequest":
    "The agent stopped, but there is no pull request for this work. The host woke it {attempts} times without progress. Tell it what to do next, or cancel the work.",
  "status.coding.ask.notMerged":
    "{pullRequests} is not merged into {base}. The host woke the agent {attempts} times without progress. You can merge it on GitHub, or tell the agent what blocks it.",
  "status.coding.ask.draft":
    "{pullRequests} is still a draft. The host woke the agent {attempts} times without progress. Tell it what is missing, or mark the pull request as ready on GitHub.",
  "status.coding.ask.checksFailed":
    "The checks of {pullRequests} fail, and the agent could not fix them in {attempts} attempts. Tell it how to continue, or fix the checks on GitHub.",
  "status.coding.ask.conflict":
    "{pullRequests} has merge conflicts, and the agent could not resolve them in {attempts} attempts. Tell it which changes to keep, or resolve them on GitHub.",
  "status.coding.ask.changesRequested":
    "A reviewer asked for changes in {pullRequests}, and the agent made no progress in {attempts} attempts. Tell it how to answer the review.",
  "status.coding.ask.closed":
    "{pullRequests} is closed without a merge. Reopen it on GitHub, tell the agent to open a new one, or cancel the work.",
  "status.coding.ask.wrongBase":
    "{pullRequests} does not go into {base}, so the work is not there yet. Tell the agent which branch must have the work.",
  "status.coding.ask.waitingChecks":
    "GitHub still waits for the checks of {pullRequests} after more than {hours} hours. Look at the checks on GitHub, or tell the agent what to do.",
  "status.coding.ask.waitingReview":
    "GitHub needs an approving review before {pullRequests} can merge. The agent cannot approve its own work. Approve it on GitHub, and the host continues without an answer here.",
  "status.coding.ask.githubUnreadable":
    "The host could not read {pullRequests} on GitHub for {minutes} minutes. Check that GitHub is connected and that it can open this repository. The host tries again by itself.",
  "status.coding.ask.deployment":
    "The code of {pullRequests} is merged, but nothing proves that it is deployed. Check the running version, then answer here.",
  "status.coding.ask.report":
    "The work is complete on GitHub: {pullRequests}. The agent did not report the result to you. Ask it again, or close this work.",
  "status.coding.ask.tooManyTurns":
    "The host woke the agent {attempts} times since your last message, and the work is still not complete. Missing now: {pullRequests}. Tell the agent how to continue, or cancel the work.",
  "status.coding.answer.tryAgain": "Try again",
  "status.coding.answer.checkAgain": "Check again",
  "status.coding.answer.leaveOpen": "Leave the pull request open",
  "status.coding.answer.cancel": "Cancel this work",
  "status.coding.answer.itIsLive": "It is live",
  "status.coding.answer.markDone": "Close this work as done",
  "status.coding.value.defaultBranch": "the default branch",
  "status.coding.value.noPullRequest": "a pull request",
});
