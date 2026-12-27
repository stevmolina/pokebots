import { randomUUID } from "node:crypto";
import { createOpenBotLogger } from "@pokebots/logging";
import { Effect, Option } from "effect";
import { type PullRequestRef, pullRequestKey, threadPullRequests } from "../agent-tasks/thread-pull-requests";
import { codingWakeText } from "./coding-brief";
import { CodingCompletionStore, isFinished } from "./coding-completion-store";
import {
  codeBlockers,
  codingBlockers,
  type DeploymentFact,
  deploymentCommits,
  joinStatus,
  progressOf,
  pullRequestName,
  reportsResult,
  targetBranch,
} from "./coding-evaluation";
import { type CodingHints, readCodingHints, readCodingIntent } from "./coding-request";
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

const logger = createOpenBotLogger("coding-completion");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface CodingLimits {
  /** Wakes without progress before a person is asked. */
  attempts: number;
  /** Wakes since the last message of a person, also with progress. */
  wakesPerMessage: number;
  checksMs: number;
  unreadableMs: number;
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
  lostWakeMs: HOUR,
  callMs: MINUTE,
};

const WAKE_DELAYS_MS: readonly number[] = [30_000, 5 * MINUTE, 15 * MINUTE];
const PULL_REQUEST_LIMIT = 50;
const MESSAGE_LIMIT = 200;
/** The clock of the host and of GitHub can differ by this much. */
const CLOCK_TOLERANCE_MS = 10 * MINUTE;
/** "ok merge it" is about finished work only while the person can still mean it. */
const FOLLOW_UP_MS = 7 * 24 * HOUR;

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

function resetWake(work: CodingWork): void {
  work.attempts = 0;
  if (work.wake) work.wake.settled = true;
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
    const works = this.#ofChat(agentId, taskId);
    if (works.some((work) => work.messages.includes(requestId))) return this.get(agentId, taskId) ?? null;
    const open = works.findLast((work) => !isFinished(work));
    if (!open) return this.#begin(message, works);

    const now = this.#now();
    const intent = readCodingIntent(text);
    const answer = questionAnswer(open, text);
    this.#before.set(requestId, structuredClone(open));
    if (this.#before.size > MESSAGE_LIMIT) {
      const [oldest] = this.#before.keys();
      if (oldest !== undefined) this.#before.delete(oldest);
    }
    const canceled = answer === "cancel" || (answer === undefined && intent.kind === "cancel");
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
      if (answer === "leave-open") work.criteria = { ...work.criteria, finish: "pull-request", draft: true };
      if (answer === "it-is-live" || (answer === undefined && work.criteria.deployment && assertsLive(text)))
        work.deploymentConfirmedBy = "person";
      let changed = false;
      if (answer === undefined && (intent.kind === "implement" || intent.kind === "amend")) {
        const hints = readCodingHints(text);
        changed = applyCriteria(work, intent.kind === "amend" ? intent.change : explicitCriteria(hints));
        if (intent.kind === "implement") {
          changed = true;
          work.explicit ||= intent.explicit;
          if (hints.builds) work.requestedAt = now;
          for (const ref of intent.pullRequests) addPull(work, ref, "person", now);
        }
      }
      if (work.state !== "reporting" || changed) work.state = "open";
    });
    return next && !isFinished(next) ? structuredClone(next) : null;
  }

  /** Starts work for a chat that a person started and that opened a pull request without a coding request. */
  enroll(input: CodingEnrollment): CodingWork | null {
    const { agentId, taskId, text } = input;
    const open = this.get(agentId, taskId);
    if (open) return open;
    // From the first pull request on, a restart must not hide one that opened just before it.
    this.#store.keepStart();
    const openedAt = Math.min(input.openedAt, this.#now());
    if (openedAt < this.#store.enrollAfter) return null;
    if (this.#ofChat(agentId, taskId).some((work) => (work.finishedAt ?? 0) >= openedAt)) return null;
    const hints: CodingHints = text === null ? { readOnly: false, builds: false } : readCodingHints(text);
    if (hints.readOnly || (text !== null && readCodingIntent(text).kind === "cancel")) return null;
    return this.#start({
      agentId,
      taskId,
      requestId: `pull-request:${openedAt}`,
      origin: "pull-request",
      explicit: false,
      criteria: { finish: "merged", base: null, deployment: false, ...explicitCriteria(hints) },
      at: openedAt,
      pullRequests: [],
    });
  }

  /**
   * A person canceled a message that never reached the agent. Work that only this message asked for ends;
   * other work gets back what the message changed. After a restart that earlier state is not known, and the
   * other work stays as it is.
   */
  requestCanceled(agentId: string, taskId: string | null, requestId: string): void {
    const work = this.#ofChat(agentId, taskId).findLast((candidate) => candidate.messages.includes(requestId));
    if (!work) return;
    const before = this.#before.get(requestId);
    this.#before.delete(requestId);
    if (work.requestId !== requestId && work.messages.at(-1) !== requestId) return;
    this.#change(work.id, (next) => {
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
      next.pullRequests = next.pullRequests.filter(
        (pull) =>
          pull.source !== "person" ||
          before.pullRequests.some((known) => pullRequestKey(known) === pullRequestKey(pull)),
      );
      if (isFinished(next)) {
        next.state = "open";
        next.finishedAt = null;
      }
    });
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
    this.#change(work.id, (next) => {
      next.state = "paused";
      next.question = null;
      resetWake(next);
    });
  }

  /** A person pressed Stop. An open question stays, because it still needs its answer. */
  personStopped(agentId: string, taskId: string | null): void {
    const work = this.#unfinished(agentId, taskId);
    if (!work || work.state === "needs-user") return;
    this.#change(work.id, (next) => {
      next.state = "paused";
      resetWake(next);
    });
  }

  /** A message of a person starts its turn. Paused work that this message belongs to goes on. */
  messageStarted(agentId: string, taskId: string | null, requestId: string): void {
    const work = this.#unfinished(agentId, taskId);
    if (work?.state !== "paused" || !work.messages.includes(requestId)) return;
    this.#change(work.id, (next) => {
      next.state = "open";
      resetWake(next);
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

  addPullRequest(agentId: string, taskId: string | null, url: string): Effect.Effect<CodingToolResult> {
    const ref = onePullRequest(url);
    const work = this.#unfinished(agentId, taskId);
    if (!work) return Effect.succeed(NO_WORK);
    if (!ref) return Effect.succeed(BAD_URL);
    if (work.pullRequests.some((pull) => pullRequestKey(pull) === pullRequestKey(ref)))
      return Effect.succeed({ ok: true, work: structuredClone(work) });
    if (work.pullRequests.length >= PULL_REQUEST_LIMIT)
      return Effect.succeed(refuse(`This work already has ${PULL_REQUEST_LIMIT} pull requests, which is the limit.`));
    return this.#readPullRequest(ref).pipe(
      Effect.map((status) => {
        const fresh = this.#active(work.id);
        if (!fresh) return NO_WORK;
        if (status.state === "closed")
          return refuse("GitHub says that this pull request is closed without a merge. Add the one that has the work.");
        if (isOldMerge(fresh, status))
          return refuse(
            "This pull request was merged before the person asked for this work. Add the pull request of this work.",
          );
        return this.#toolChange(fresh.id, (next) => {
          addPull(next, ref, "agent", this.#now());
          const added = next.pullRequests.find((pull) => pullRequestKey(pull) === pullRequestKey(ref));
          if (added) added.status = joinStatus(added.status, status);
        });
      }),
    );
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
        "The person named a pull request, a merge or a repository, so you cannot release this work. Finish it, or ask the person with needs_user.",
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

  /** The caller already verified that a person of this chat wrote `quote`. */
  rescope(agentId: string, taskId: string | null, change: Partial<CodingCriteria>, quote: string): CodingToolResult {
    const work = this.#unfinished(agentId, taskId);
    if (!work) return NO_WORK;
    if (!quote.trim()) return refuse("Quote the exact words of the person that change where this work ends.");
    if (change.base && !/^[\w][\w./-]{0,199}$/u.test(change.base)) return refuse("Give the name of one branch.");
    if (Object.keys(change).length === 0) return refuse("Say what changes: finish, base or deployment.");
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
      const before = self.#host.chat(start.agentId, start.taskId);
      if (!before) {
        self.#leaveChat(start, before === undefined);
        return;
      }
      if (start.state === "paused") return;
      self.#followClock(id);
      self.#adoptOpened(id, before);

      const reads = new Map<string, CodingPullRequestStatus>();
      for (const pull of self.#store.find(id)?.pullRequests ?? []) {
        // A merge is final, so it needs no more reads.
        if (pull.status?.state !== "merged") reads.set(pullRequestKey(pull), yield* self.#readPullRequest(pull));
      }
      // Each await lets a person write, stop or cancel. From here on only the newest record counts.
      if (!self.#active(id)) return;
      self.#takeReads(id, reads);
      const deployment = yield* self.#readDeployment(id);
      const work = self.#active(id);
      if (!work) return;
      if (work.pullRequests.some((pull) => pull.status === null && !reads.has(pullRequestKey(pull)))) {
        self.#again = true;
        return;
      }
      const unread = [...reads.values()].some((status) => status.state === "unknown");
      yield* self.#act(id, self.#recordBlockers(id, reads, deployment, unread));
    });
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
      this.#askAbout(fresh, "waiting-review", blockers);
    } else if (fresh.unreadableSince !== null && now - fresh.unreadableSince >= this.#limits.unreadableMs) {
      this.#askAbout(fresh, "github-unreadable", blockers);
    }
    return Effect.void;
  }

  #actComplete(work: CodingWork, chat: CodingChat, idle: boolean): Effect.Effect<void> {
    const reported = idle && reportsResult(work, chat.lastReply);
    if (work.state === "needs-user") {
      if (work.question?.code === "report" && !reported) {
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
    const spent = work.wakes - work.wakesAtMessage >= this.#limits.wakesPerMessage;
    const lastTurn = Math.max(
      work.askedAt,
      work.wake?.at ?? 0,
      // An answer from the future is from before a clock change.
      chat.lastReply && chat.lastReply.at <= now ? chat.lastReply.at : 0,
    );
    const exhausted = attempts >= this.#limits.attempts || spent;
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
      next.wake = { key, reason, at: now, settled: false };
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
      if (codeBlockers(reported).length > 0) this.#again = true;
      else this.#finish(id);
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
      if (record.wake) record.wake.settled = true;
    });
    if (next) this.#showQuestion(next);
  }

  /** The host shows one key once, so a repeat after a restart only repairs a lost question. */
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
      if (next.wake) next.wake.settled = true;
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
        if (pull.source === "agent" && pull.status === null && isOldMerge(work, read)) return false;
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
      work.blockers = blockers;
      const unreadable = unread || blockers.some((blocker) => blocker.code === "github-unreadable");
      work.unreadableSince = unreadable ? (work.unreadableSince ?? now) : null;
      for (const pull of work.pullRequests) {
        if (isUnread(pullRequestName(pull))) continue;
        const own = blockers.filter((blocker) => blocker.pullRequest === pullRequestName(pull));
        const waits = own.length > 0 && own.every((blocker) => blocker.code === "waiting-checks");
        pull.waitingSince = waits ? (pull.waitingSince ?? now) : null;
      }
    });
    return blockers;
  }

  #readDeployment(id: string): Effect.Effect<DeploymentFact | undefined> {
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

    if (intent.kind === "implement") {
      const onlyLands = !readCodingHints(text).builds && intent.pullRequests.length === 0;
      // "Merge the PR" is about the one that an earlier request left open.
      const left = onlyLands ? (previous?.pullRequests ?? []).filter((pull) => pull.status?.state === "open") : [];
      const { criteria, explicit } = intent;
      const pullRequests = [...intent.pullRequests, ...left];
      return this.#start({ agentId, taskId, requestId, origin, explicit, criteria, at: now, pullRequests });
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
    return this.#start({ agentId, taskId, requestId, origin, explicit: true, criteria, at: now, pullRequests });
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
