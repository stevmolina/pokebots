import { randomUUID } from "node:crypto";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Option } from "effect";
import { type PullRequestRef, pullRequestKey, threadPullRequests } from "../agent-tasks/thread-pull-requests";
import { ALREADY_MERGED, codingWakeText } from "./coding-brief";
import { CodingCompletionStore, isFinished } from "./coding-completion-store";
import {
  codeBlockers,
  codingBlockers,
  type DeploymentFact,
  deploymentCommits,
  joinStatus,
  mergedCount,
  progressOf,
  pullRequestName,
  reportsResult,
  saysPending,
  targetBranch,
} from "./coding-evaluation";
import {
  asksToContinue,
  type CodingHints,
  confirms,
  namedRepositories,
  readCodingHints,
  readCodingIntent,
} from "./coding-request";
import { type CodingPersonText, type CodingPersonTextKey, codingPersonText } from "./person-text";
import type {
  CodingAnswer,
  CodingBlocker,
  CodingBlockerCode,
  CodingChat,
  CodingCriteria,
  CodingGitHub,
  CodingHost,
  CodingPullRequestStatus,
  CodingWork,
  TrackedPullRequest,
} from "./types";

const logger = createPokebotsLogger("coding-completion");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface CodingLimits {
  /** Wakes without progress before a person is asked. */
  attempts: number;
  /** Wakes since the last message of a person, also with progress. */
  wakesPerMessage: number;
  checksMs: number;
  unreadableMs: number;
  /** GitHub also says "blocked" for a moment after the last check, so a missing review must last this long. */
  reviewMs: number;
  /** Paused work, or a question, without a change for this long ends. */
  forgottenMs: number;
  /** A wake that did not start or end for this long, while the chat is idle, is lost. */
  lostWakeMs: number;
  /** How long one GitHub read or one wake call may take. */
  callMs: number;
}

const LIMITS: CodingLimits = {
  attempts: 3,
  wakesPerMessage: 24,
  checksMs: 2 * HOUR,
  unreadableMs: 30 * MINUTE,
  reviewMs: 10 * MINUTE,
  forgottenMs: 60 * 24 * HOUR,
  lostWakeMs: HOUR,
  callMs: MINUTE,
};

const WAKE_DELAYS_MS: readonly number[] = [30_000, 5 * MINUTE, 15 * MINUTE];
const PULL_REQUEST_LIMIT = 50;
const MESSAGE_LIMIT = 200;
const SAID_LIMIT = 20_000;
/** The clock of the host and of GitHub can differ by this much. */
const CLOCK_TOLERANCE_MS = 10 * MINUTE;
/** "ok merge it" is about finished work only while the person can still mean it. */
const FOLLOW_UP_MS = 7 * 24 * HOUR;
/** When the budget stops a read, what GitHub said this long ago still decides. */
const KNOWN_MS = 15 * MINUTE;

const UNREADABLE: CodingPullRequestStatus = {
  state: "unknown",
  draft: false,
  baseRef: null,
  defaultBranch: null,
  headRef: null,
  headSha: null,
  mergeSha: null,
  mergedAt: null,
  autoMerge: false,
  merge: "unknown",
  checks: "unknown",
  review: "unknown",
};

export interface CodingCompletionOptions {
  file: string;
  github: CodingGitHub;
  host: CodingHost;
  /** Text for the person. Default: the English messages of `person-text.ts`. */
  text?: CodingPersonText;
  now?: () => number;
  /** The wait after the last turn before each wake. Default 30 s, 5 min, 15 min. */
  wakeDelaysMs?: readonly number[];
  limits?: Partial<CodingLimits>;
}

export interface CodingPersonMessage {
  agentId: string;
  taskId: string | null;
  requestId: string;
  text: string;
}

export interface CodingEnrollment {
  agentId: string;
  taskId: string | null;
  /** The oldest `openedAt` of the pull requests that no work has yet. */
  openedAt: number;
  /** The last message of the person, or null when the host does not have it. */
  text: string | null;
}

/** `error` is one plain sentence that the agent can act on. */
export type CodingToolResult = { ok: true; work: CodingWork } | { ok: false; error: string };

const refuse = (error: string): CodingToolResult => ({ ok: false, error });
const NO_WORK = refuse("This chat has no open coding work, so there is nothing to change.");
const BAD_URL = refuse("Give the full URL of one GitHub pull request, such as https://github.com/owner/repo/pull/12.");

/** These wait for GitHub or for a person, so a turn of the owner cannot help. */
function isQuiet(blocker: CodingBlocker): boolean {
  return (
    blocker.code === "waiting-checks" ||
    blocker.code === "waiting-review" ||
    blocker.code === "github-unreadable" ||
    (blocker.code === "deployment" && blocker.detail === "verification")
  );
}

/** "It is live", "yes, deployed", "ya está en producción", but not "is it live?" or "it is not live". */
function assertsLive(text: string): boolean {
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").trim();
  return (
    /^(?:(?:yes|yep|ok(?:ay)?|si|confirmed|confirmado)[\s,.!]+)*(?:(?:it(?:'s|’s| is)|this is|that is|esta|ya esta|esto esta) )?(?:now |already |ya )?(?:live|deployed|released|installed|in production|desplegad[oa]|publicad[oa]|instalad[oa]|en produccion)\b[^?\n]{0,40}$/iu.test(
      plain,
    ) && !/\b(?:not|no|but|pero|yet|except|only|broken|soon|when)\b/iu.test(plain)
  );
}

function questionAnswer(work: CodingWork, text: string): CodingAnswer | undefined {
  const { question } = work;
  if (!question) return undefined;
  const plain = (value: string) =>
    value
      .trim()
      .replace(/[.!]+$/u, "")
      .toLowerCase();
  // A client can send the question together with the answer, each on its own line.
  const lines = [text, ...text.split("\n")].map(plain);
  return question.answers.find((_answer, index) => lines.includes(plain(question.options[index] ?? "")));
}

/** The text as a quote of the agent can hold it. Quoted lines are a question of the host, not words of the person. */
function plainWords(text: string): string {
  return text
    .replaceAll(/^\s*>.*$/gmu, "")
    .normalize("NFKC")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

function nameRepositories(work: CodingWork, names: readonly string[]): void {
  const added = names.filter((name) => !work.repositories?.includes(name));
  if (added.length > 0) work.repositories = [...(work.repositories ?? []), ...added].slice(-PULL_REQUEST_LIMIT);
}

/** The option with which agents once asked the person to accept a merge from before the request. */
const RETIRED_OPTION = "Yes, it is already done";

/** What the person allows with a "yes" to a question of the agent that names pull requests. */
function takeConfirmation(work: CodingWork, question: string): void {
  const named = threadPullRequests([question]) ?? [];
  const keys = new Set(named.map(pullRequestKey));
  // The agent can now replace it. The other rules of `replacePullRequest` still hold.
  for (const pull of work.pullRequests) if (keys.has(pullRequestKey(pull))) pull.source = "agent";
  nameRepositories(
    work,
    named.map(({ owner, repo }) => `${owner}/${repo}`.toLowerCase()),
  );
}

/** The end of a report turn still counts after a message, a question or a Stop, so the person gets one report. */
function dropWake(work: CodingWork): void {
  if (work.wake && work.wake.reason !== "report") work.wake.settled = true;
}

function resetWake(work: CodingWork): void {
  work.attempts = 0;
  dropWake(work);
}

function addPull(work: CodingWork, ref: PullRequestRef, source: TrackedPullRequest["source"], addedAt: number): void {
  const key = pullRequestKey(ref);
  const known = work.pullRequests.find((pull) => pullRequestKey(pull) === key);
  if (known) {
    if (source !== "person") return;
    known.source = "person";
    known.addedAt = Math.max(known.addedAt, addedAt);
    return;
  }
  if (source === "opened" && work.replaced.includes(key)) return;
  if (work.pullRequests.length >= PULL_REQUEST_LIMIT) return;
  work.replaced = work.replaced.filter((replaced) => replaced !== key);
  work.pullRequests.push({
    owner: ref.owner,
    repo: ref.repo,
    number: ref.number,
    status: null,
    source,
    addedAt,
    waitingSince: null,
  });
  // The confirmation was about the commits before this one.
  work.deploymentConfirmedBy = null;
}

/** An old pull request that the agent names is not the result of this request. */
function isOldMerge(work: CodingWork, status: CodingPullRequestStatus): boolean {
  return (
    status.state === "merged" && status.mergedAt !== null && status.mergedAt < work.requestedAt - CLOCK_TOLERANCE_MS
  );
}

/** Owns the coding requests that the host holds open. It imports no host and no GitHub client. */
export class CodingCompletion {
  readonly #store: CodingCompletionStore;
  readonly #github: CodingGitHub;
  readonly #host: CodingHost;
  readonly #text: CodingPersonText;
  readonly #now: () => number;
  readonly #delays: readonly number[];
  readonly #limits: CodingLimits;
  /** The record before each message that still waits in the queue of its chat, for a cancel or an edit of it. */
  readonly #before = new Map<string, CodingWork>();
  /** The last messages of people, for a quote of the agent. In memory only: the file keeps no text. */
  readonly #said = new Map<string, { agentId: string; taskId: string | null; text: string }>();
  /** The messages whose turn started, so a repeat does not undo a Stop of that turn. */
  readonly #started = new Set<string>();
  /** When GitHub was last asked about each work, and about each pull request. The oldest one goes first. */
  readonly #readAt = new Map<string, number>();
  /** When GitHub last answered about each pull request. */
  readonly #knownAt = new Map<string, number>();
  readonly #passedAt = new Map<string, number>();
  #running = false;
  #again = false;

  constructor(options: CodingCompletionOptions) {
    this.#now = options.now ?? Date.now;
    this.#store = new CodingCompletionStore(options.file, this.#now);
    this.#github = options.github;
    this.#host = options.host;
    this.#text = options.text ?? codingPersonText;
    this.#delays = options.wakeDelaysMs?.length ? options.wakeDelaysMs : WAKE_DELAYS_MS;
    this.#limits = { ...LIMITS, ...options.limits };
  }

  /**
   * Synchronous and durable before it returns; it throws when the disk refuses the record. Null when the
   * chat has no unfinished work after it.
   */
  personMessage(message: CodingPersonMessage): CodingWork | null {
    const { agentId, taskId, requestId, text } = message;
    if (!this.#store.usable) return null;
    remember(this.#said, requestId, { agentId, taskId, text: text.slice(0, SAID_LIMIT) });
    const works = this.#ofChat(agentId, taskId);
    if (works.some((work) => work.messages.includes(requestId))) return this.get(agentId, taskId) ?? null;
    const open = works.findLast((work) => !isFinished(work));
    if (!open) return this.#begin(message, works);

    const now = this.#now();
    const intent = readCodingIntent(text);
    const answer = questionAnswer(open, text);
    remember(this.#before, requestId, structuredClone(open));
    const canceled = answer === "cancel" || (answer === undefined && intent.kind === "cancel");
    const hints = readCodingHints(text);
    const chat = hints.unmerged ? this.#host.chat(agentId, taskId) : undefined;
    // "Do not merge #12" is about this work when #12 is one of its pull requests, also a new one.
    if (chat) this.#adoptOpened(open.id, chat);
    const agentQuestion = open.question?.code === "agent" ? open.question.explanation : null;
    this.#dropQuestion(open);
    const next = this.#change(open.id, (work) => {
      work.messages = [...work.messages, requestId].slice(-MESSAGE_LIMIT);
      work.askedAt = now;
      work.question = null;
      work.unreadableSince = null;
      work.wakesAtMessage = work.wakes;
      resetWake(work);
      if (canceled || answer === "mark-done") {
        work.state = canceled ? "canceled" : "done";
        work.finishedAt = now;
        return;
      }
      nameRepositories(work, namedRepositories(text));
      if (agentQuestion !== null && confirms(text)) takeConfirmation(work, agentQuestion);
      if (answer === undefined && intent.kind === "pause") {
        applyCriteria(work, explicitCriteria(hints));
        work.state = "paused";
        work.held = true;
        return;
      }
      if (answer === "leave-open") work.criteria = { ...work.criteria, finish: "pull-request", draft: true };
      if (answer === "it-is-live" || (answer === undefined && work.criteria.deployment && assertsLive(text)))
        work.deploymentConfirmedBy = "person";
      let changed = false;
      if (answer === undefined && (intent.kind === "implement" || intent.kind === "amend")) {
        changed = applyCriteria(work, intent.kind === "amend" ? intent.change : explicitCriteria(hints));
        if (intent.kind === "implement") {
          changed = true;
          work.explicit ||= intent.explicit;
          if (hints.builds) {
            work.requestedAt = now;
            delete work.landsOnly;
            // New code gets a report of its own.
            if (work.wake) work.wake.settled = true;
          }
          for (const ref of intent.pullRequests) addPull(work, ref, "person", now);
        }
      }
      if (work.pullRequests.some((pull) => hints.unmerged?.includes(pull.number)))
        changed = applyCriteria(work, { finish: "pull-request" }) || changed;
      if (work.held) {
        const lands = intent.kind === "amend" && (intent.change.finish === "merged" || intent.change.deployment);
        if (intent.kind !== "implement" && !lands && !asksToContinue(text)) return;
        delete work.held;
      }
      if (work.state !== "reporting" || changed) work.state = "open";
    });
    return next && !isFinished(next) ? structuredClone(next) : null;
  }

  /** A successful edit can identify a coding request that the words alone missed. */
  codeEdited(message: CodingPersonMessage, requestedAt: number): void {
    const { agentId, taskId, requestId, text } = message;
    if (!this.#store.usable || this.get(agentId, taskId)) return;
    if (this.#ofChat(agentId, taskId).some((work) => work.messages.includes(requestId))) return;
    const hints = readCodingHints(text);
    if (hints.readOnly || ["cancel", "pause"].includes(readCodingIntent(text).kind)) return;
    this.#start({
      agentId,
      taskId,
      requestId,
      origin: "request",
      explicit: false,
      criteria: { finish: "merged", base: null, deployment: false, ...explicitCriteria(hints) },
      // Include a PR opened earlier in the same turn.
      at: requestedAt || this.#now(),
      pullRequests: [],
      repositories: namedRepositories(text),
    });
  }

  /** Starts work for a chat that a person started and that opened a pull request without a coding request. */
  enroll(input: CodingEnrollment): CodingWork | null {
    const { agentId, taskId, text } = input;
    if (!this.#store.usable) return null;
    const open = this.get(agentId, taskId);
    if (open) return open;
    // From the first pull request on, a restart must not hide one that opened just before it.
    this.#store.keepStart();
    const openedAt = Math.min(input.openedAt, this.#now());
    if (openedAt < this.#store.enrollAfter) return null;
    if (this.#ofChat(agentId, taskId).some((work) => (work.finishedAt ?? 0) >= openedAt)) return null;
    const hints: CodingHints = text === null ? { readOnly: false, builds: false } : readCodingHints(text);
    if (hints.readOnly || (text !== null && ["cancel", "pause"].includes(readCodingIntent(text).kind))) return null;
    return this.#start({
      agentId,
      taskId,
      requestId: `pull-request:${openedAt}`,
      origin: "pull-request",
      explicit: false,
      criteria: { finish: "merged", base: null, deployment: false, ...explicitCriteria(hints) },
      at: openedAt,
      pullRequests: [],
      repositories: namedRepositories(text ?? ""),
    });
  }

  /**
   * A person canceled a message that never reached the agent. Work that only this message asked for ends;
   * other work gets back what the message changed, also its pause or its question. After a restart that
   * earlier state is not known, and the other work stays as it is.
   */
  requestCanceled(agentId: string, taskId: string | null, requestId: string): void {
    const work = this.#ofChat(agentId, taskId).findLast((candidate) => candidate.messages.includes(requestId));
    if (!work) return;
    const before = this.#before.get(requestId);
    this.#before.delete(requestId);
    this.#said.delete(requestId);
    if (work.requestId !== requestId && work.messages.at(-1) !== requestId) return;
    const restored = this.#change(work.id, (next) => {
      next.messages = next.messages.filter((message) => message !== requestId);
      if (next.requestId === requestId) {
        // A later message of the person joined this work, so it goes on for that one.
        if (next.messages.length > 0 || isFinished(next)) return;
        next.state = "canceled";
        next.finishedAt = this.#now();
        return;
      }
      if (!before) return;
      next.criteria = before.criteria;
      next.explicit = before.explicit;
      next.requestedAt = before.requestedAt;
      next.deploymentConfirmedBy = before.deploymentConfirmedBy;
      setOptional(next, "landsOnly", before.landsOnly);
      setOptional(next, "repositories", before.repositories);
      const known = new Map(before.pullRequests.map((pull) => [pullRequestKey(pull), pull]));
      next.pullRequests = next.pullRequests.filter(
        (pull) => pull.source !== "person" || known.has(pullRequestKey(pull)),
      );
      for (const pull of next.pullRequests) {
        const earlier = known.get(pullRequestKey(pull));
        if (!earlier) continue;
        pull.source = earlier.source;
        // The owner can have checked an old merge while the message waited.
        if (!pull.confirmed || earlier.confirmed) pull.addedAt = earlier.addedAt;
      }
      // A question that came after the message is about the work itself, so it stays.
      if (next.question) return;
      next.state = before.state;
      next.finishedAt = null;
      next.question = before.question;
      next.askedAt = before.askedAt;
      next.attempts = before.attempts;
      next.wakesAtMessage = before.wakesAtMessage;
      next.unreadableSince = before.unreadableSince;
      setOptional(next, "held", before.held);
    });
    if (restored?.state === "needs-user") this.#showQuestion(restored);
  }

  /** A person changed a message that still waits in the queue, so its first text does not count. */
  requestEdited(message: CodingPersonMessage): CodingWork | null {
    this.requestCanceled(message.agentId, message.taskId, message.requestId);
    return this.personMessage(message);
  }

  /** A person closed the question without an answer. The next message of a person continues the work. */
  questionSkipped(agentId: string, taskId: string | null): void {
    const work = this.#unfinished(agentId, taskId);
    if (work?.state !== "needs-user") return;
    this.#dropQuestion(work);
    this.#pause(work.id);
  }

  /** A person pressed Stop. An open question stays, because it still needs its answer. */
  personStopped(agentId: string, taskId: string | null): void {
    const work = this.#unfinished(agentId, taskId);
    if (!work || work.state === "needs-user") return;
    this.#pause(work.id);
  }

  /**
   * The turn of a person's message starts. "Send now" on a queued message stops the turn before it, and
   * that Stop is no wish to pause the work that the message continues.
   */
  messageStarted(agentId: string, taskId: string | null, requestId: string): void {
    if (this.#started.has(requestId)) return;
    remember(this.#started, requestId);
    const work = this.#unfinished(agentId, taskId);
    if (work?.state !== "paused" || work.held || !work.messages.includes(requestId)) return;
    this.#change(work.id, (next) => {
      next.state = "open";
    });
  }

  /** The chats that must not read as done: `open` and `reporting`. */
  openChats(): { agentId: string; taskId: string | null; since: number }[] {
    return this.#store
      .works()
      .filter((work) => work.state === "open" || work.state === "reporting")
      .map(({ agentId, taskId, createdAt }) => ({ agentId, taskId, since: createdAt }));
  }

  /** The newest unfinished work of the chat. */
  get(agentId: string, taskId: string | null): CodingWork | undefined {
    const work = this.#unfinished(agentId, taskId);
    return work && structuredClone(work);
  }

  /** All records, newest first. */
  status(): CodingWork[] {
    return this.#store
      .works()
      .map((work) => structuredClone(work))
      .reverse();
  }

  /** The work whose block (`codingBrief`) belongs in the next turn of this chat. */
  needsBrief(agentId: string, taskId: string | null): CodingWork | undefined {
    const work = this.get(agentId, taskId);
    return work?.state === "paused" ? undefined : work;
  }

  /**
   * `alreadyMerged`: the owner checked that a merge from before the request has all of it. GitHub still has
   * to confirm the merge, and the person still gets the report.
   */
  addPullRequest(
    agentId: string,
    taskId: string | null,
    url: string,
    alreadyMerged = false,
  ): Effect.Effect<CodingToolResult> {
    const ref = onePullRequest(url);
    const work = this.#unfinished(agentId, taskId);
    if (!work) return Effect.succeed(NO_WORK);
    if (!ref) return Effect.succeed(BAD_URL);
    const key = pullRequestKey(ref);
    const isTracked = (record: CodingWork) => record.pullRequests.some((pull) => pullRequestKey(pull) === key);
    if (!isTracked(work) && work.pullRequests.length >= PULL_REQUEST_LIMIT)
      return Effect.succeed(refuse(`This work already has ${PULL_REQUEST_LIMIT} pull requests, which is the limit.`));
    return this.#readPullRequest(ref).pipe(
      Effect.map((status) => {
        const fresh = this.#active(work.id);
        if (!fresh) return NO_WORK;
        const answers = isTracked(fresh) && !codeBlockers(fresh).some(({ code }) => code === "no-pull-request");
        if (isOldMerge(fresh, status) && !alreadyMerged && !answers)
          return refuse(`This pull request was merged before the person asked for this work. ${ALREADY_MERGED}`);
        if (!isTracked(fresh)) {
          if (status.state === "closed")
            return refuse(
              "GitHub says that this pull request is closed without a merge. Add the one that has the work.",
            );
          // A wrong URL in an unknown repository would hold the work open for a pull request that is not there.
          if (status.state === "unknown" && !this.#knowsRepository(fresh, ref))
            return refuse("GitHub could not read this pull request now. Check its URL, and try again later.");
        }
        return this.#toolChange(fresh.id, (next) => {
          addPull(next, ref, "agent", this.#now());
          const added = next.pullRequests.find((pull) => pullRequestKey(pull) === key);
          if (!added) return;
          added.status = joinStatus(added.status, status);
          if (!alreadyMerged || status.state !== "merged") return;
          added.addedAt = this.#now();
          added.confirmed = true;
        });
      }),
    );
  }

  #knowsRepository(work: CodingWork, { owner, repo }: PullRequestRef): boolean {
    const name = `${owner}/${repo}`.toLowerCase();
    if (work.repositories?.some((known) => known === name || known === repo.toLowerCase())) return true;
    if (work.replaced.some((key) => key.startsWith(`${name}#`))) return true;
    const opened = this.#host.chat(work.agentId, work.taskId)?.opened ?? [];
    return [...work.pullRequests, ...opened].some((pull) => `${pull.owner}/${pull.repo}`.toLowerCase() === name);
  }

  /**
   * Drops a closed pull request, or one that was merged into another branch, when another required one
   * remains. The remaining ones still have to meet the criteria.
   */
  replacePullRequest(agentId: string, taskId: string | null, url: string): Effect.Effect<CodingToolResult> {
    const ref = onePullRequest(url);
    const work = this.#unfinished(agentId, taskId);
    if (!work) return Effect.succeed(NO_WORK);
    if (!ref) return Effect.succeed(BAD_URL);
    const key = pullRequestKey(ref);
    if (!work.pullRequests.some((pull) => pullRequestKey(pull) === key))
      return Effect.succeed(refuse("This pull request is not a part of the coding work, so nothing changed."));
    return this.#readPullRequest(ref).pipe(
      Effect.map((status) => {
        const fresh = this.#active(work.id);
        if (!fresh) return NO_WORK;
        if (status.state === "unknown")
          return refuse("GitHub could not be read now, so the pull request stays required. Try again later.");
        const target = targetBranch(fresh, status)?.toLowerCase();
        const elsewhere =
          fresh.criteria.finish === "merged" &&
          status.state === "merged" &&
          status.baseRef !== null &&
          target !== undefined &&
          status.baseRef.toLowerCase() !== target;
        if (status.state !== "closed" && !elsewhere)
          return refuse(
            status.state === "open"
              ? "This pull request is still open. Merge it, or close it on GitHub and then replace it."
              : "This pull request is merged into the required branch, so it does not need a replacement.",
          );
        if (!fresh.pullRequests.some((pull) => pullRequestKey(pull) !== key && pull.status?.state !== "closed"))
          return refuse("Open the new pull request and add it first. Then replace this one.");
        if (fresh.pullRequests.some((pull) => pullRequestKey(pull) === key && pull.source === "person"))
          return refuse(
            "The person named this pull request, so only the person can drop it. Ask with needs_user: give its URL in the question, and the options `Yes, replace it` and `No, keep it`. After a yes, call this again.",
          );
        return this.#toolChange(fresh.id, (next) => {
          next.pullRequests = next.pullRequests.filter((pull) => pullRequestKey(pull) !== key);
          if (!next.replaced.includes(key)) next.replaced.push(key);
        });
      }),
    );
  }

  /** The agent says that the request needs no code. */
  release(agentId: string, taskId: string | null, reason: string): CodingToolResult {
    const work = this.#unfinished(agentId, taskId);
    if (!work) return NO_WORK;
    if (!reason.trim()) return refuse("Say in one sentence why this request needs no code change.");
    if (work.pullRequests.length > 0 || work.replaced.length > 0 || work.origin === "pull-request")
      return refuse(
        "This work has a pull request, so it ends on GitHub. Finish it, or ask the person with needs_user.",
      );
    if (work.explicit)
      return refuse(
        `The person named a pull request, a merge or a repository, so you cannot release this work. Finish it. ${ALREADY_MERGED}`,
      );
    const opened = this.#host.chat(agentId, taskId)?.opened;
    if (opened === null || opened?.some((ref) => ref.openedAt !== undefined && ref.openedAt >= work.createdAt))
      return refuse("This chat opened a pull request for this work. Finish it, or ask the person with needs_user.");
    this.#dropQuestion(work);
    return this.#toolChange(work.id, (next) => {
      next.state = "canceled";
      next.question = null;
      next.finishedAt = this.#now();
      resetWake(next);
    });
  }

  needsPerson(agentId: string, taskId: string | null, question: string, options: readonly string[]): CodingToolResult {
    const work = this.#unfinished(agentId, taskId);
    if (!work) return NO_WORK;
    const explanation = question.trim();
    if (!explanation || explanation.length > 2_000)
      return refuse(
        "Ask one precise question of at most 2000 characters. Say what is missing and why only a person can do it.",
      );
    const choices = options.map((option) => option.trim()).filter(Boolean);
    if (choices.length > 6 || choices.some((choice) => choice.length > 200))
      return refuse("Give at most 6 options of at most 200 characters each.");
    // A session from before this rule still has the instruction to ask this.
    if (choices.includes(RETIRED_OPTION)) return refuse(`Do not ask the person this. ${ALREADY_MERGED}`);
    if (work.question?.code === "agent" && work.question.explanation === explanation)
      return { ok: true, work: structuredClone(work) };
    this.#ask(work, "agent", explanation, choices, []);
    return { ok: true, work: structuredClone(this.#store.find(work.id) ?? work) };
  }

  deploymentEvidence(agentId: string, taskId: string | null, url: string): CodingToolResult {
    const work = this.#unfinished(agentId, taskId);
    if (!work) return NO_WORK;
    const run = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/\d+(?:[/?#]\S*)?$/iu.exec(url.trim());
    if (!run || url.length > 500)
      return refuse(
        "Give the URL of the GitHub Actions run that deployed the merged commit. If the deployment has no such run, ask the person with needs_user.",
      );
    return this.#toolChange(work.id, (next) => {
      next.deploymentUrl = url.trim();
    });
  }

  /**
   * The caller already verified that a person of this chat wrote `quote`. The whole message around it must
   * ask for this change, and no later message may say something else.
   */
  rescope(agentId: string, taskId: string | null, change: Partial<CodingCriteria>, quote: string): CodingToolResult {
    const work = this.#unfinished(agentId, taskId);
    if (!work) return NO_WORK;
    if (!quote.trim()) return refuse("Quote the exact words of the person that change where this work ends.");
    if (change.base && !/^[\w][\w./-]{0,199}$/u.test(change.base)) return refuse("Give the name of one branch.");
    if (Object.keys(change).length === 0) return refuse("Say what changes: finish, base or deployment.");
    const said = [...this.#said.values()].filter((message) => message.agentId === agentId && message.taskId === taskId);
    const from = said.findLastIndex(({ text }) => plainWords(text).includes(plainWords(quote)));
    const hints = said.slice(Math.max(from, 0)).map(({ text }) => readCodingHints(text));
    if (from < 0 || !supports(hints, change))
      return refuse(
        "This message of the person does not clearly ask for this change. Ask with needs_user, and give options that say the result in full, such as `Merge it into develop` or `Leave the pull request open`. The answer changes the criteria by itself.",
      );
    return this.#toolChange(work.id, (next) => {
      applyCriteria(next, change);
    });
  }

  /** One pass over all unfinished work. A call during a pass makes that pass run once more. */
  reconcile(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#running) {
        this.#again = true;
        return Effect.void;
      }
      this.#running = true;
      return this.#passes().pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#running = false;
          }),
        ),
      );
    });
  }

  #passes(): Effect.Effect<void> {
    const self = this;
    return Effect.gen(function* () {
      do {
        self.#again = false;
        const unfinished = self.#store.works().filter((work) => !isFinished(work));
        if (unfinished.length === 0) return;
        self.#quietly("sweep", () => self.#github.beginSweep());
        // The budget of a sweep can end before the last one, so the one that waited longest goes first.
        unfinished.sort((a, b) => (self.#readAt.get(a.id) ?? 0) - (self.#readAt.get(b.id) ?? 0));
        for (const { id } of unfinished) {
          yield* self
            .#reconcileWork(id)
            .pipe(
              Effect.catchCause(() =>
                Effect.sync(() => logger.warn("Coding work could not be checked.", { work: id })),
              ),
            );
        }
      } while (self.#again);
    });
  }

  #reconcileWork(id: string): Effect.Effect<void> {
    const self = this;
    return Effect.gen(function* () {
      const start = self.#store.find(id);
      if (!start || isFinished(start)) return;
      if (self.#forget(start)) return;
      const before = self.#host.chat(start.agentId, start.taskId);
      if (!before) {
        self.#leaveChat(start, before === undefined);
        return;
      }
      if (start.state === "paused") return;
      self.#followClock(id);
      self.#adoptOpened(id, before);

      const reads = new Map<string, CodingPullRequestStatus>();
      let limited = false;
      // A merge is final, so it needs no more reads.
      const pulls = (self.#store.find(id)?.pullRequests ?? []).filter((pull) => pull.status?.state !== "merged");
      const lastRead = (pull: TrackedPullRequest) => self.#readAt.get(pullRequestKey(pull)) ?? 0;
      for (const pull of pulls.sort((a, b) => lastRead(a) - lastRead(b))) {
        const key = pullRequestKey(pull);
        const { limited: stopped, ...status } = yield* self.#readPullRequest(pull);
        const now = self.#now();
        if (stopped) {
          // The last facts still decide for a while. After that nothing is known, and that proves nothing.
          if (pull.status === null || now - (self.#knownAt.get(key) ?? 0) > KNOWN_MS) limited = true;
          reads.set(key, status.state === "unknown" ? (pull.status ?? status) : status);
          continue;
        }
        self.#readAt.set(key, now);
        self.#readAt.set(id, now);
        if (status.state !== "unknown") self.#knownAt.set(key, now);
        reads.set(key, status);
      }
      // Each await lets a person write, stop or cancel. From here on only the newest record counts.
      if (!self.#active(id)) return;
      self.#takeReads(id, reads);
      const deployment = limited ? undefined : yield* self.#readDeployment(id);
      const work = self.#active(id);
      if (!work) return;
      const passedAt = self.#passedAt.get(id);
      self.#passedAt.set(id, self.#now());
      if (limited || deployment === "limited") {
        self.#waitForBudget(work, passedAt);
        return;
      }
      if (work.pullRequests.some((pull) => pull.status === null && !reads.has(pullRequestKey(pull)))) {
        self.#again = true;
        return;
      }
      const unread = [...reads.values()].some((status) => status.state === "unknown");
      yield* self.#act(id, self.#recordBlockers(id, reads, deployment, unread));
    });
  }

  /** The budget stopped the reads, so this pass knows nothing: no wake, no new question, no lost time. */
  #waitForBudget(work: CodingWork, passedAt: number | undefined): void {
    if (work.unreadableSince !== null && passedAt !== undefined) {
      const lost = Math.max(0, this.#now() - passedAt);
      this.#change(work.id, (next) => {
        if (next.unreadableSince !== null) next.unreadableSince += lost;
      });
    }
    if (work.state === "needs-user") this.#showQuestion(work);
  }

  /** Ends work that waits for a person who does not come back. */
  #forget(work: CodingWork): boolean {
    if (work.state !== "paused" && work.state !== "needs-user") return false;
    if (this.#now() - work.updatedAt < this.#limits.forgottenMs) return false;
    this.#dropQuestion(work);
    this.#change(work.id, (next) => {
      next.state = "canceled";
      next.question = null;
      next.finishedAt = this.#now();
    });
    return true;
  }

  /** A Stop also counts for the state that a cancel of a queued message gives back. */
  #pause(id: string): void {
    const pause = (work: CodingWork) => {
      work.state = "paused";
      work.question = null;
      resetWake(work);
    };
    this.#change(id, pause);
    for (const before of this.#before.values()) if (before.id === id) pause(before);
  }

  /** Decides what happens now. It reads the chat again, because GitHub took time. */
  #act(id: string, blockers: readonly CodingBlocker[]): Effect.Effect<void> {
    const work = this.#active(id);
    const chat = work && this.#host.chat(work.agentId, work.taskId);
    if (!work || !chat) return Effect.void;
    const idle = chat.status !== "busy" && chat.status !== "needs-user" && chat.status !== "limited";

    if (blockers.length === 0) return this.#actComplete(work, chat, idle);

    const now = this.#now();
    const actionable = blockers.filter((blocker) => !isQuiet(blocker) || this.#checksAreStuck(work, blocker, now));
    if (work.state === "needs-user") {
      if (this.#questionHolds(work, blockers, actionable)) {
        this.#showQuestion(work);
        return Effect.void;
      }
      this.#dropQuestion(work);
    }
    if (work.state !== "open") {
      this.#change(id, (next) => {
        next.state = "open";
        next.question = null;
        resetWake(next);
      });
    }
    const [first] = actionable;
    if (first) return idle ? this.#wakeOrAsk(id, chat, first.code, blockers) : Effect.void;

    if (idle) this.#settleWake(id);
    if (chat.status === "busy" || chat.status === "needs-user") return Effect.void;
    const fresh = this.#active(id);
    if (!fresh) return Effect.void;
    if (blockers.some((blocker) => blocker.code === "waiting-review")) {
      if (!this.#waitsLong(fresh, "waiting-review", blockers, this.#limits.reviewMs)) return Effect.void;
      this.#askAbout(fresh, "waiting-review", blockers);
    } else if (fresh.unreadableSince !== null && now - fresh.unreadableSince >= this.#limits.unreadableMs) {
      this.#askAbout(fresh, "github-unreadable", blockers);
    }
    return Effect.void;
  }

  #actComplete(work: CodingWork, chat: CodingChat, idle: boolean): Effect.Effect<void> {
    const reported = chat.status === "completed" && reportsResult(work, chat.lastReply);
    if (work.state === "needs-user") {
      if (work.question?.code === "report" && !reported && work.wake?.settled !== false) {
        this.#showQuestion(work);
        return Effect.void;
      }
      this.#dropQuestion(work);
    }
    if (work.state !== "reporting") {
      this.#change(work.id, (next) => {
        next.state = "reporting";
        next.question = null;
        resetWake(next);
      });
    }
    if (reported) {
      this.#finish(work.id);
      return Effect.void;
    }
    return idle ? this.#wakeOrAsk(work.id, chat, "report", []) : Effect.void;
  }

  #wakeOrAsk(
    id: string,
    chat: CodingChat,
    reason: CodingBlockerCode,
    blockers: readonly CodingBlocker[],
  ): Effect.Effect<void> {
    const work = this.#active(id);
    if (!work) return Effect.void;
    const now = this.#now();
    if (work.wake && !work.wake.settled) {
      const lost = now - work.wake.at >= this.#limits.lostWakeMs;
      const sameNeed = (work.wake.reason === "report") === (reason === "report");
      // The host knows this key when the send happened before a crash, and starts no second turn.
      if (sameNeed) return this.#sendWake(id, work.wake.key, blockers, lost);
      this.#settleWake(id);
    }
    const progress = progressOf(work);
    const attempts = work.progress === progress ? work.attempts : 0;
    // The person can merge it by hand after the last wake. Then the result is worth one more turn.
    const spent =
      work.wakes - work.wakesAtMessage >= this.#limits.wakesPerMessage &&
      (reason !== "report" || work.wake?.reason === "report");
    const lastTurn = Math.max(
      work.askedAt,
      work.wake?.at ?? 0,
      // An answer from the future is from before a clock change.
      chat.lastReply && chat.lastReply.at <= now ? chat.lastReply.at : 0,
    );
    // A stalled check or release needs recovery, even after the first three attempts.
    // Keep the overall wake budget so a broken integration cannot spin forever.
    // A report turn that ran and says "still pending" again needs a person. A chat with an open wait is busy.
    const stillPending =
      reason === "report" &&
      work.criteria.deployment &&
      work.wake?.reason === "report" &&
      chat.lastReply !== null &&
      chat.lastReply.at >= work.wake.at &&
      saysPending(chat.lastReply.text);
    const recovering =
      attempts >= this.#limits.attempts &&
      !stillPending &&
      (reason === "checks-failed" || reason === "waiting-checks" || reason === "deployment" || reason === "report");
    const exhausted = spent || (attempts >= this.#limits.attempts && !recovering);
    const delay = this.#delays[exhausted ? 0 : Math.min(attempts, this.#delays.length - 1)] ?? 0;
    if (now - lastTurn < delay) return Effect.void;
    if (exhausted) {
      this.#askAbout(work, reason, blockers, spent);
      return Effect.void;
    }
    const key = `coding:${work.id}:${work.wakes + 1}`;
    // The record comes first: after a crash here, the next pass sends the same key again.
    this.#change(id, (next) => {
      next.wakes += 1;
      next.attempts = attempts + 1;
      next.progress = progress;
      next.wake = { key, reason, at: now, settled: false, merged: mergedCount(next) };
    });
    return this.#sendWake(id, key, blockers, false);
  }

  #sendWake(id: string, key: string, blockers: readonly CodingBlocker[], lost: boolean): Effect.Effect<void> {
    const work = this.#active(id);
    if (!work) return Effect.void;
    const { agentId, taskId } = work;
    return Effect.suspend(() => this.#host.wake({ agentId, taskId, key, text: codingWakeText(work, blockers) })).pipe(
      Effect.timeoutOption(this.#limits.callMs),
      Effect.catchCause(() => Effect.succeedNone),
      Effect.map((answer) => this.#takeWakeResult(id, key, Option.getOrNull(answer), lost)),
    );
  }

  #takeWakeResult(
    id: string,
    key: string,
    result: Effect.Success<ReturnType<CodingHost["wake"]>> | null,
    lost: boolean,
  ): void {
    const fresh = this.#active(id);
    // A person can have written or stopped meanwhile. Then this wake does not matter any more.
    if (fresh?.wake?.key !== key || fresh.wake.settled) return;
    const ended = result === "completed" || result === "failed" || result === "refused";
    if (!ended && !lost) return;
    this.#settleWake(id);
    if (result === "completed" && fresh.wake.reason === "report" && fresh.state === "reporting") {
      const chat = this.#host.chat(fresh.agentId, fresh.taskId);
      if (chat) this.#adoptOpened(id, chat);
      const reported = this.#active(id);
      if (!reported) return;
      // The after-merge steps can open one more pull request. Then the work continues.
      // A deployment that nothing confirms is a blocker too.
      if (codingBlockers(reported, undefined).length > 0) this.#again = true;
      // The proof is there, so the words of the report do not matter, except that the delivery is still pending.
      else if (reported.criteria.deployment && saysPending(chat?.lastReply?.text ?? "")) return;
      // A merge after the send is news.
      else if (mergedCount(reported) === (fresh.wake.merged ?? mergedCount(reported))) this.#finish(id);
    }
  }

  #questionHolds(work: CodingWork, blockers: readonly CodingBlocker[], actionable: readonly CodingBlocker[]): boolean {
    const code = work.question?.code;
    if (!code) return false;
    if (code === "agent") return true;
    if (code === "waiting-review" || code === "github-unreadable")
      return actionable.length === 0 && blockers.some((blocker) => blocker.code === code);
    if (work.wakes - work.wakesAtMessage >= this.#limits.wakesPerMessage) return true;
    return work.progress === progressOf(work);
  }

  #checksAreStuck(work: CodingWork, blocker: CodingBlocker, now: number): boolean {
    if (blocker.code !== "waiting-checks") return false;
    const pull = work.pullRequests.find((candidate) => pullRequestName(candidate) === blocker.pullRequest);
    return pull?.waitingSince != null && now - pull.waitingSince >= this.#limits.checksMs;
  }

  /** Whether one of the pull requests has this blocker for `ms`, on the same head commit. */
  #waitsLong(work: CodingWork, code: CodingBlockerCode, blockers: readonly CodingBlocker[], ms: number): boolean {
    const names = new Set(blockers.filter((blocker) => blocker.code === code).map(({ pullRequest }) => pullRequest));
    return work.pullRequests.some(
      (pull) => names.has(pullRequestName(pull)) && pull.waitingSince !== null && this.#now() - pull.waitingSince >= ms,
    );
  }

  #askAbout(work: CodingWork, code: CodingBlockerCode, blockers: readonly CodingBlocker[], spent = false): void {
    const named = blockers.filter((blocker) => spent || blocker.code === code).map((blocker) => blocker.pullRequest);
    const names = [...new Set(named.filter((name) => name !== undefined))];
    const all = work.pullRequests.map(pullRequestName);
    const about = work.pullRequests.find((pull) => pullRequestName(pull) === names[0]);
    const values = {
      pullRequests: "",
      base: "",
      attempts: spent ? work.wakes - work.wakesAtMessage : work.attempts,
      hours: Math.round(this.#limits.checksMs / HOUR),
      minutes: Math.round(this.#limits.unreadableMs / MINUTE),
    };
    values.base = targetBranch(work, about?.status ?? null) ?? this.#text("coding.value.defaultBranch", values);
    values.pullRequests =
      (names.length > 0 ? names : all).join(", ") || this.#text("coding.value.noPullRequest", values);
    const explanation = this.#text(spent && code !== "report" ? "coding.ask.tooManyTurns" : ASK_TEXT[code], values);
    const answers = offeredAnswers(work, code);
    const waits = code === "waiting-review" || code === "github-unreadable";
    const options = answers.map((answer) =>
      this.#text(answer === "try-again" && waits ? "coding.answer.checkAgain" : ANSWER_TEXT[answer], values),
    );
    this.#ask(work, code, explanation, options, answers);
  }

  #ask(
    work: CodingWork,
    code: CodingBlockerCode | "agent",
    explanation: string,
    options: string[],
    answers: CodingAnswer[],
  ): void {
    this.#dropQuestion(work);
    const next = this.#change(work.id, (record) => {
      record.questions += 1;
      record.state = "needs-user";
      record.progress = progressOf(record);
      record.question = {
        key: `coding:${record.id}:question:${record.questions}`,
        code,
        explanation,
        options,
        answers,
      };
      dropWake(record);
    });
    if (next) this.#showQuestion(next);
  }

  /** The host shows one card for a key while it is open, so a repeat only brings back a lost one. */
  #showQuestion(work: CodingWork): void {
    const { agentId, taskId, question } = work;
    if (!question) return;
    this.#quietly("question", () => {
      const { key, explanation, options } = question;
      this.#host.askPerson({ agentId, taskId, key, explanation, options });
    });
  }

  /** Runs before the record changes: after a crash between the two, the next pass closes it again. */
  #dropQuestion(work: CodingWork): void {
    const { agentId, taskId, question } = work;
    if (!question) return;
    this.#quietly("question", () => this.#host.closeQuestion(agentId, taskId, question.key));
  }

  #leaveChat(work: CodingWork, deleted: boolean): void {
    if (!deleted && work.state === "paused") return;
    this.#dropQuestion(work);
    this.#change(work.id, (next) => {
      next.state = deleted ? "canceled" : "paused";
      next.question = null;
      if (deleted) next.finishedAt = this.#now();
      resetWake(next);
    });
  }

  #finish(id: string): void {
    this.#change(id, (next) => {
      next.state = "done";
      next.blockers = [];
      next.question = null;
      next.finishedAt = this.#now();
      if (next.wake) next.wake.settled = true;
    });
  }

  #settleWake(id: string): void {
    this.#change(id, (next) => {
      if (!next.wake) return;
      next.wake.settled = true;
      // The store asks again about a report without this number, and once is enough.
      next.wake.merged ??= mergedCount(next);
    });
  }

  /** A clock that went back must not hold a wake or a deadline for hours. */
  #followClock(id: string): void {
    const now = this.#now();
    this.#change(id, (work) => {
      work.createdAt = Math.min(work.createdAt, now);
      work.requestedAt = Math.min(work.requestedAt, now);
      work.askedAt = Math.min(work.askedAt, now);
      if (work.wake) work.wake.at = Math.min(work.wake.at, now);
      if (work.unreadableSince !== null) work.unreadableSince = Math.min(work.unreadableSince, now);
      for (const pull of work.pullRequests)
        if (pull.waitingSince !== null) pull.waitingSince = Math.min(pull.waitingSince, now);
    });
  }

  #adoptOpened(id: string, chat: CodingChat): void {
    this.#change(id, (work) => {
      for (const ref of chat.opened ?? []) {
        if (ref.openedAt !== undefined && ref.openedAt >= work.createdAt) addPull(work, ref, "opened", ref.openedAt);
      }
    });
  }

  #takeReads(id: string, reads: ReadonlyMap<string, CodingPullRequestStatus>): void {
    this.#change(id, (work) => {
      work.pullRequests = work.pullRequests.filter((pull) => {
        const read = reads.get(pullRequestKey(pull));
        if (!read) return true;
        // The agent added it while GitHub was away, so this is the first look at it.
        if (pull.source === "agent" && !pull.confirmed && pull.status === null && isOldMerge(work, read)) return false;
        if (pull.status && read.headSha !== null && pull.status.headSha !== read.headSha) pull.waitingSince = null;
        pull.status = joinStatus(pull.status, read);
        return true;
      });
    });
  }

  #recordBlockers(
    id: string,
    reads: ReadonlyMap<string, CodingPullRequestStatus>,
    deployment: DeploymentFact | undefined,
    unread: boolean,
  ): CodingBlocker[] {
    const now = this.#now();
    let blockers: CodingBlocker[] = [];
    this.#change(id, (work) => {
      // The old facts stay in the record for the next comparison, but they decide nothing now.
      const isUnread = (name: string | undefined) =>
        work.pullRequests.some(
          (pull) => pullRequestName(pull) === name && reads.get(pullRequestKey(pull))?.state === "unknown",
        );
      const known = codingBlockers(work, deployment).filter((blocker) => !isUnread(blocker.pullRequest));
      const missing = work.pullRequests
        .map(pullRequestName)
        .filter(isUnread)
        .map((pullRequest): CodingBlocker => ({ code: "github-unreadable", pullRequest }));
      blockers = [...known, ...missing];
      const waitedFor = new Map(work.blockers.map((blocker) => [blocker.pullRequest, blocker.code]));
      work.blockers = blockers;
      const unreadable = unread || blockers.some((blocker) => blocker.code === "github-unreadable");
      work.unreadableSince = unreadable ? (work.unreadableSince ?? now) : null;
      for (const pull of work.pullRequests) {
        if (isUnread(pullRequestName(pull))) continue;
        const own = blockers.filter((blocker) => blocker.pullRequest === pullRequestName(pull));
        const [code] = own.map((blocker) => blocker.code);
        const waits = code !== undefined && WAITING.has(code) && own.every((blocker) => blocker.code === code);
        const last = waitedFor.get(pullRequestName(pull));
        // The time of the checks does not count for the review after them.
        if (last !== undefined && WAITING.has(last) && last !== code) pull.waitingSince = null;
        pull.waitingSince = waits ? (pull.waitingSince ?? now) : null;
      }
    });
    return blockers;
  }

  #readDeployment(id: string): Effect.Effect<DeploymentFact | "limited" | undefined> {
    const self = this;
    return Effect.gen(function* () {
      const work = self.#active(id);
      if (!work || codeBlockers(work).length > 0) return undefined;
      const verification = self.#host.verification(work.agentId, work.taskId);
      if (verification !== undefined && verification !== "verified") return "verification";
      if (!work.criteria.deployment || work.deploymentConfirmedBy) return undefined;
      if (verification === "verified") {
        self.#change(id, (next) => {
          next.deploymentConfirmedBy = "verified-completion";
        });
        return "yes";
      }
      const commits = deploymentCommits(work);
      if (commits.length === 0) return "unknown";
      let fact: DeploymentFact = "yes";
      for (const { pull, sha } of commits) {
        const answer = yield* Effect.suspend(() => self.#github.deployed(pull, sha, work.deploymentUrl)).pipe(
          Effect.timeoutOption(self.#limits.callMs),
          Effect.map(Option.getOrElse(() => "unknown" as const)),
          Effect.catchCause(() => Effect.succeed("unknown" as const)),
        );
        if (answer === "limited") return answer;
        self.#readAt.set(id, self.#now());
        if (answer === "no") fact = "no";
        else if (answer === "unknown" && fact === "yes") fact = "unknown";
      }
      if (fact !== "yes") return fact;
      const shas = (record: CodingWork) => deploymentCommits(record).map((commit) => commit.sha);
      const fresh = self.#active(id);
      // Another pull request joined during the read, so the answer is about older commits.
      if (!fresh || String(shas(fresh)) !== String(shas(work))) return "no";
      self.#change(id, (next) => {
        next.deploymentConfirmedBy = "github";
      });
      return fact;
    });
  }

  #readPullRequest(ref: PullRequestRef): Effect.Effect<CodingPullRequestStatus> {
    const { owner, repo, number } = ref;
    return Effect.suspend(() => this.#github.pullRequest({ owner, repo, number })).pipe(
      Effect.timeoutOption(this.#limits.callMs),
      Effect.map(Option.getOrElse(() => UNREADABLE)),
      Effect.catchCause(() => Effect.succeed(UNREADABLE)),
    );
  }

  #begin(message: CodingPersonMessage, works: readonly CodingWork[]): CodingWork | null {
    const { agentId, taskId, requestId, text } = message;
    const intent = readCodingIntent(text);
    if (intent.kind !== "implement" && intent.kind !== "amend") return null;
    const now = this.#now();
    const last = works.findLast((work) => work.pullRequests.length > 0);
    const previous = last && now - (last.finishedAt ?? 0) <= FOLLOW_UP_MS ? last : undefined;
    const origin = "request";

    const repositories = namedRepositories(text);
    if (intent.kind === "implement") {
      const landsOnly = !readCodingHints(text).builds;
      const onlyLands = landsOnly && intent.pullRequests.length === 0;
      // "Merge the PR" is about the one that an earlier request left open.
      const left = onlyLands ? (previous?.pullRequests ?? []).filter((pull) => pull.status?.state === "open") : [];
      const { criteria, explicit } = intent;
      const pullRequests = [...intent.pullRequests, ...left];
      return this.#start({
        agentId,
        taskId,
        requestId,
        origin,
        explicit,
        criteria,
        at: now,
        pullRequests,
        landsOnly,
        repositories,
      });
    }

    if (!previous) return null;
    const { finish, base, deployment } = intent.change;
    const merges = finish === "merged" && (previous.criteria.finish !== "merged" || previous.state === "canceled");
    const moves = finish === "merged" && base !== undefined && base !== previous.criteria.base;
    const deploys = deployment === true && !previous.criteria.deployment;
    if (!merges && !moves && !deploys) return null;
    const criteria: CodingCriteria = { ...previous.criteria, ...intent.change };
    if (criteria.finish === "merged") delete criteria.draft;
    // A merge into another branch than before needs its own pull request when the old one is merged.
    const pullRequests = previous.pullRequests.filter(
      (pull) => pull.status?.state !== "closed" && !(moves && pull.status?.state === "merged"),
    );
    return this.#start({
      agentId,
      taskId,
      requestId,
      origin,
      explicit: true,
      criteria,
      at: now,
      pullRequests,
      landsOnly: true,
      repositories,
    });
  }

  #start(input: {
    agentId: string;
    taskId: string | null;
    requestId: string;
    origin: CodingWork["origin"];
    explicit: boolean;
    criteria: CodingCriteria;
    at: number;
    pullRequests: readonly PullRequestRef[];
    landsOnly?: boolean;
    repositories: readonly string[];
  }): CodingWork {
    const { agentId, taskId, requestId, origin, explicit, criteria, at } = input;
    const work: CodingWork = {
      id: randomUUID(),
      agentId,
      taskId,
      requestId,
      messages: [requestId],
      requestedAt: at,
      askedAt: at,
      origin,
      explicit,
      ...(input.landsOnly ? { landsOnly: true as const } : {}),
      criteria: { ...criteria },
      createdAt: at,
      updatedAt: this.#now(),
      state: "open",
      pullRequests: [],
      replaced: [],
      blockers: [],
      deploymentUrl: null,
      deploymentConfirmedBy: null,
      progress: "",
      attempts: 0,
      wake: null,
      wakes: 0,
      wakesAtMessage: 0,
      unreadableSince: null,
      questions: 0,
      question: null,
      finishedAt: null,
    };
    for (const ref of input.pullRequests) addPull(work, ref, "person", at);
    nameRepositories(work, input.repositories);
    this.#store.add(work);
    this.#quietly("change", () => this.#host.changed(agentId));
    return structuredClone(work);
  }

  /** Applies a change to the newest record, and tells the host when the state of the chat changed. */
  #change(id: string, change: (work: CodingWork) => void): CodingWork | undefined {
    const before = this.#store.find(id);
    const after = this.#store.update(id, change);
    if (before && after && before.state !== after.state)
      this.#quietly("change", () => this.#host.changed(after.agentId));
    return after;
  }

  #toolChange(id: string, change: (work: CodingWork) => void): CodingToolResult {
    const work = this.#change(id, change);
    return work ? { ok: true, work: structuredClone(work) } : NO_WORK;
  }

  #ofChat(agentId: string, taskId: string | null): CodingWork[] {
    return this.#store.works().filter((work) => work.agentId === agentId && work.taskId === taskId);
  }

  #unfinished(agentId: string, taskId: string | null): CodingWork | undefined {
    return this.#ofChat(agentId, taskId).findLast((work) => !isFinished(work));
  }

  /** The record while it is neither finished nor paused. */
  #active(id: string): CodingWork | undefined {
    const work = this.#store.find(id);
    return work && !isFinished(work) && work.state !== "paused" ? work : undefined;
  }

  #quietly(step: string, run: () => void): void {
    try {
      run();
    } catch {
      logger.warn("A host step of coding work failed.", { step });
    }
  }
}

const WAITING: ReadonlySet<CodingBlockerCode> = new Set(["waiting-checks", "waiting-review"]);

const ASK_TEXT: Record<CodingBlockerCode, CodingPersonTextKey> = {
  "no-pull-request": "coding.ask.noPullRequest",
  "not-merged": "coding.ask.notMerged",
  draft: "coding.ask.draft",
  "checks-failed": "coding.ask.checksFailed",
  conflict: "coding.ask.conflict",
  "changes-requested": "coding.ask.changesRequested",
  closed: "coding.ask.closed",
  "wrong-base": "coding.ask.wrongBase",
  deployment: "coding.ask.deployment",
  report: "coding.ask.report",
  "waiting-checks": "coding.ask.waitingChecks",
  "waiting-review": "coding.ask.waitingReview",
  "github-unreadable": "coding.ask.githubUnreadable",
};

const ANSWER_TEXT: Record<CodingAnswer, CodingPersonTextKey> = {
  "try-again": "coding.answer.tryAgain",
  "leave-open": "coding.answer.leaveOpen",
  cancel: "coding.answer.cancel",
  "it-is-live": "coding.answer.itIsLive",
  "mark-done": "coding.answer.markDone",
};

function offeredAnswers(work: CodingWork, code: CodingBlockerCode): CodingAnswer[] {
  if (code === "report") return ["try-again", "mark-done"];
  if (code === "deployment") return ["it-is-live", "try-again", "cancel"];
  const helps =
    code !== "no-pull-request" && code !== "closed" && code !== "wrong-base" && code !== "github-unreadable";
  return helps && work.criteria.finish === "merged" ? ["try-again", "leave-open", "cancel"] : ["try-again", "cancel"];
}

/** Only what the text says. A second request must not reset what an earlier one asked for. */
function explicitCriteria(hints: CodingHints): Partial<CodingCriteria> {
  const change: Partial<CodingCriteria> = {};
  if (hints.finish !== undefined) change.finish = hints.finish;
  if (hints.base !== undefined) change.base = hints.base;
  if (hints.deployment !== undefined) change.deployment = hints.deployment;
  if (hints.draft) change.draft = true;
  return change;
}

/** Whether the first of these messages asks for each part of the change, and no later one for another. */
function supports(messages: readonly CodingHints[], change: Partial<CodingCriteria>): boolean {
  const [source, ...later] = messages;
  const same = (hints: CodingHints | undefined, field: "finish" | "base" | "deployment") =>
    hints?.[field] === change[field];
  return (["finish", "base", "deployment"] as const).every(
    (field) =>
      change[field] === undefined ||
      (same(source, field) && later.every((hints) => hints[field] === undefined || same(hints, field))),
  );
}

function setOptional<Field extends "landsOnly" | "held" | "repositories">(
  work: CodingWork,
  field: Field,
  value: CodingWork[Field],
): void {
  if (value === undefined) delete work[field];
  else work[field] = value;
}

/** Keeps the last `MESSAGE_LIMIT` entries. */
function remember<Value>(map: Map<string, Value>, key: string, value: Value): void;
function remember(set: Set<string>, key: string): void;
function remember<Value>(kept: Map<string, Value> | Set<string>, key: string, value?: Value): void {
  if (kept instanceof Set) kept.add(key);
  else if (value !== undefined) kept.set(key, value);
  const [oldest] = kept.keys();
  if (kept.size > MESSAGE_LIMIT && oldest !== undefined) kept.delete(oldest);
}

function applyCriteria(work: CodingWork, change: Partial<CodingCriteria>): boolean {
  const before = JSON.stringify(work.criteria);
  work.criteria = { ...work.criteria, ...change };
  if (work.criteria.finish === "merged") delete work.criteria.draft;
  return JSON.stringify(work.criteria) !== before;
}

function onePullRequest(url: string): PullRequestRef | undefined {
  const found = threadPullRequests([url.slice(0, 500)]);
  return found?.length === 1 ? found[0] : undefined;
}
