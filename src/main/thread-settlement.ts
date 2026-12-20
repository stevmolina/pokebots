import {
  applyThreadSettlementPatch,
  decideThreadSettlement,
  type ThreadSettlementFacts,
  type ThreadSettlementMerge,
  type ThreadSettlementPatch,
  type ThreadSettlementRead,
  type ThreadSettlementSnapshot,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import { createOpenBotLogger } from "@pokebots/logging";
import { Effect, Fiber } from "effect";
import type { PullRequestRef } from "../backend/agent-tasks/thread-pull-requests";
import type { PullRequestDetails } from "./thread-auto-archive";
import type { ThreadSettlementStore, ThreadSettlementWrite } from "./thread-settlement-store";

const logger = createOpenBotLogger("thread-settlement");

/** The sweep that catches what no event announced, such as the end of the idle time. */
const SWEEP_INTERVAL_MS = 60_000;
/** Events come in bursts while a turn writes. One sweep follows the last of them. */
const EVENT_DELAY_MS = 500;
/** The first sweep after start waits for the agents to load. */
const FIRST_SWEEP_DELAY_MS = 5_000;

export type SettlementFacts = ThreadSettlementFacts & { storageThreadId: string };

export interface ThreadSettlementServiceOptions {
  store: ThreadSettlementStore;
  /** What the host knows now about the chats, of some agents or all. */
  facts: (agentIds?: ReadonlySet<string>) => readonly SettlementFacts[];
  /** The stored read marks of a thread. It creates no mark. */
  readMarks: (storageThreadId: string) => readonly { memberId: string; readAt: string; unread: boolean }[];
  /** The key of the person who owns a read mark, or null for a reader that has no state here. */
  keyForReader: (readerId: string) => string | null;
  /** The pin of an agent in the person's pinned chats, which also pins its main chat. */
  legacyPinned?: ((key: string, agentId: string) => boolean) | undefined;
  /** The pull requests that a thread links, or null when it links too many. */
  pullRequests?: ((storageThreadId: string, activityAt: number) => readonly PullRequestRef[] | null) | undefined;
  /** What GitHub says about a pull request. Absent when the host does not check pull requests. */
  pullRequestDetails?: ((ref: PullRequestRef) => Effect.Effect<PullRequestDetails>) | undefined;
  /** Starts the GitHub budget of one sweep. */
  beginPullRequestSweep?: (() => void) | undefined;
  now?: () => number;
  intervalMs?: number;
}

function latest(facts: readonly SettlementFacts[]): Map<string, SettlementFacts> {
  return new Map(facts.map((fact) => [threadSettlementKey(fact.agentId, fact.threadId), fact]));
}

function sameFacts(left: SettlementFacts, right: SettlementFacts): boolean {
  return (
    left.status === right.status &&
    left.activityAt === right.activityAt &&
    left.completedAt === right.completedAt &&
    left.userAt === right.userAt &&
    (left.replacedAt ?? null) === (right.replacedAt ?? null)
  );
}

/** What the linked pull requests of a chat say: the merge, and whether one is open or not known. */
interface PullRequestCheck {
  merge: ThreadSettlementMerge | null;
  open: boolean;
}

/**
 * Settles and wakes the chats of each person on this host (`thread-settlement-v1`). It reads what the
 * host knows, decides with `decideThreadSettlement`, and saves the result, so every device of the
 * person shows the same shelf after a restart too. It sweeps at start, after agent events, every
 * minute, and at the next time a chat comes due. One sweep runs at a time.
 */
export class ThreadSettlementService {
  readonly #options: ThreadSettlementServiceOptions;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #dueTimer: ReturnType<typeof setTimeout> | null = null;
  #dueAt: number | null = null;
  #eventTimer: ReturnType<typeof setTimeout> | null = null;
  #running: Fiber.Fiber<unknown> | null = null;
  /** Agents named by events since the last sweep; null means all agents. */
  #pendingAgents: Set<string> | null | undefined;
  #closed = false;

  constructor(options: ThreadSettlementServiceOptions) {
    this.#options = options;
  }

  start(): void {
    if (this.#closed || this.#timer) return;
    const interval = this.#options.intervalMs ?? SWEEP_INTERVAL_MS;
    const tick = (delay: number) => {
      this.#timer = setTimeout(() => {
        this.#timer = null;
        if (this.#closed) return;
        this.#request(null);
        tick(interval);
      }, delay);
      this.#timer.unref?.();
    };
    tick(Math.min(FIRST_SWEEP_DELAY_MS, interval));
  }

  /** New activity: a sweep of these agents follows soon. No agent means all agents. */
  notify(agentId?: string): void {
    if (this.#closed) return;
    if (agentId === undefined) this.#pendingAgents = null;
    else this.#addPending([agentId]);
    if (this.#eventTimer) return;
    this.#eventTimer = setTimeout(() => {
      this.#eventTimer = null;
      const agents = this.#pendingAgents;
      this.#pendingAgents = undefined;
      if (agents !== undefined) this.#request(agents);
    }, EVENT_DELAY_MS);
    this.#eventTimer.unref?.();
  }

  /** Adds agents to the next sweep, unless it already sweeps all agents. */
  #addPending(agentIds: Iterable<string>): void {
    if (this.#pendingAgents === null) return;
    const pending = this.#pendingAgents ?? new Set<string>();
    for (const id of agentIds) pending.add(id);
    this.#pendingAgents = pending;
  }

  #request(agents: Set<string> | null): void {
    if (this.#closed) return;
    if (this.#running) {
      // Run again after the current sweep, with all that came in meanwhile.
      if (agents === null) this.#pendingAgents = null;
      else this.#addPending(agents);
      return;
    }
    const fiber = Effect.runFork(
      this.sweepNow(agents ?? undefined).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => logger.warn("The thread settle sweep failed.", { cause: String(cause) })),
        ),
      ),
    );
    this.#running = fiber;
    fiber.addObserver(() => {
      if (this.#running === fiber) this.#running = null;
      const pending = this.#pendingAgents;
      if (pending !== undefined && !this.#eventTimer) {
        this.#pendingAgents = undefined;
        this.#request(pending);
      }
    });
  }

  /** Sets the timer for the next due chat. A sweep of some agents only moves it earlier. */
  #scheduleDue(dueAt: number | null, all: boolean): void {
    if (!all && (dueAt === null || (this.#dueAt !== null && this.#dueAt <= dueAt))) return;
    if (this.#dueTimer) clearTimeout(this.#dueTimer);
    this.#dueTimer = null;
    this.#dueAt = dueAt;
    if (dueAt === null || this.#closed) return;
    const delay = Math.max(1_000, Math.min(dueAt - this.#now(), 2_147_000_000));
    this.#dueTimer = setTimeout(() => {
      this.#dueTimer = null;
      this.#dueAt = null;
      this.#request(null);
    }, delay);
    this.#dueTimer.unref?.();
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  /**
   * One sweep. It reads the facts once, decides for each chat and each person who read it or has a
   * state for it, checks pull requests only for chats that wait for the idle time, and saves all changes
   * in one write. A full sweep also forgets the states of chats that are gone.
   */
  readonly sweepNow = Effect.fn("ThreadSettlement.sweep")(function* (
    this: ThreadSettlementService,
    agentIds?: ReadonlySet<string>,
    /** The time of this sweep, for a check on a fake clock. Sweeps from events and timers use the clock. */
    at?: number,
  ) {
    const options = this.#options;
    const facts = options.facts(agentIds);
    const known = latest(facts);
    const keys = options.store.keys();
    options.beginPullRequestSweep?.();
    const merges = new Map<string, PullRequestCheck>();
    let nextDue: number | null = null;
    const now = at ?? this.#now();
    // Decisions that need a pull request check, read before the write permit.
    const plans: { key: string; fact: SettlementFacts; read: ThreadSettlementRead | null }[] = [];
    for (const fact of facts) {
      const reads = this.#reads(fact);
      // A chat that a newer worker took over settles for each person, also one who never opened it.
      const replaced = fact.replacedAt != null && (fact.status === "failed" || fact.status === "interrupted");
      const people = new Set([
        ...reads.keys(),
        ...(replaced ? keys : keys.filter((key) => options.store.state(key, fact.agentId, fact.threadId))),
      ]);
      for (const key of people) plans.push({ key, fact, read: reads.get(key) ?? null });
    }
    for (const plan of plans) {
      const decision = decideThreadSettlement({
        now,
        facts: plan.fact,
        state: options.store.state(plan.key, plan.fact.agentId, plan.fact.threadId),
        read: plan.read,
        legacyPinned: plan.fact.threadId === "main" && options.legacyPinned?.(plan.key, plan.fact.agentId),
      });
      if (decision.kind === "none" && decision.needsMerge) {
        const id = threadSettlementKey(plan.fact.agentId, plan.fact.threadId);
        if (!merges.has(id)) merges.set(id, yield* this.#merge(plan.fact));
      }
    }
    const changed = yield* options.store.update((read) => {
      // A pull request check can take seconds, and new work can come meanwhile. The decision reads the
      // facts again here, inside the write, so a sweep never settles a chat on facts older than its write.
      const current = merges.size > 0 ? latest(options.facts(agentIds)) : known;
      const freshReads = new Map<string, Map<string, ThreadSettlementRead>>();
      const writes: ThreadSettlementWrite[] = [];
      for (const plan of plans) {
        const id = threadSettlementKey(plan.fact.agentId, plan.fact.threadId);
        const fact = current.get(id);
        if (!fact) continue;
        let reads = plan.read;
        if (fact !== plan.fact && !sameFacts(fact, plan.fact)) {
          const held = freshReads.get(id) ?? this.#reads(fact);
          freshReads.set(id, held);
          reads = held.get(plan.key) ?? null;
        }
        const state = read(plan.key, fact.agentId, fact.threadId);
        const check = merges.get(threadSettlementKey(fact.agentId, fact.threadId));
        const decision = decideThreadSettlement({
          now,
          facts: fact,
          state,
          read: reads,
          legacyPinned: fact.threadId === "main" && options.legacyPinned?.(plan.key, fact.agentId),
          merge: check?.merge ?? null,
          pullRequestOpen: check?.open,
        });
        if (decision.kind === "change") {
          writes.push({ key: plan.key, agentId: fact.agentId, threadId: fact.threadId, next: decision.next });
          logger.debug("Settled or woke a chat.", { reason: decision.reason });
          // A woken chat can settle again later; the next sweep decides.
          if (decision.reason === "wake" || decision.reason === "snooze-end") nextDue = Math.min(nextDue ?? now, now);
        } else if (decision.dueAt !== null) nextDue = Math.min(nextDue ?? decision.dueAt, decision.dueAt);
      }
      if (!agentIds) {
        // Forget the states of chats that the host no longer has: a deleted agent or a closed thread.
        for (const key of keys) {
          for (const state of options.store.snapshot(key).threads) {
            if (!current.has(threadSettlementKey(state.agentId, state.threadId)))
              writes.push({ key, agentId: state.agentId, threadId: state.threadId, next: null });
          }
        }
      }
      return writes;
    });
    this.#scheduleDue(nextDue === null ? null : Math.max(nextDue, now + 1_000), !agentIds);
    return { changed: changed.size, nextDue };
  });

  /**
   * The read of each person of a chat, by key. Only a chat whose last turn ended can settle by itself,
   * so only its marks are read.
   */
  #reads(fact: SettlementFacts): Map<string, ThreadSettlementRead> {
    const reads = new Map<string, ThreadSettlementRead>();
    if (fact.status !== "completed" && fact.status !== "failed" && fact.status !== "interrupted") return reads;
    for (const mark of this.#options.readMarks(fact.storageThreadId)) {
      const key = this.#options.keyForReader(mark.memberId);
      if (key === null) continue;
      const readAt = Date.parse(mark.readAt) || 0;
      const held = reads.get(key);
      // The owner can read as two readers; the newest read that saw all output counts.
      if (!held || (held.unread && !mark.unread) || (held.unread === mark.unread && readAt > held.readAt))
        reads.set(key, { readAt, unread: mark.unread });
    }
    return reads;
  }

  /**
   * The pull requests that the chat links: the latest merge when every one is done and one merged, and
   * whether one is open or not known now. A chat that links too many is a review or a list: no rule
   * reads them.
   */
  #merge(fact: SettlementFacts): Effect.Effect<PullRequestCheck> {
    const none: PullRequestCheck = { merge: null, open: false };
    const { pullRequests, pullRequestDetails } = this.#options;
    if (!pullRequests || !pullRequestDetails) return Effect.succeed(none);
    return Effect.gen(function* () {
      const refs = pullRequests(fact.storageThreadId, fact.activityAt);
      if (!refs || refs.length === 0) return none;
      let mergedAt: number | null = null;
      for (const ref of refs) {
        const details = yield* pullRequestDetails(ref);
        if (details.state === "merged" && details.mergedAt !== null)
          mergedAt = Math.max(mergedAt ?? 0, details.mergedAt);
        else if (details.state !== "closed") return { merge: null, open: true };
      }
      return { merge: mergedAt === null ? null : { mergedAt }, open: false };
    });
  }

  /**
   * Applies the changes of one person. Each change reads the host's latest activity of its chat, so a
   * settle from a client that did not see new work keeps the chat open.
   */
  readonly update = Effect.fn("ThreadSettlement.updatePerson")(function* (
    this: ThreadSettlementService,
    key: string,
    patches: readonly ThreadSettlementPatch[],
    hidden: ReadonlySet<string> = new Set(),
    seed = false,
  ) {
    const visible = patches.filter((patch) => !hidden.has(patch.agentId));
    const facts = new Map(
      this.#options
        .facts(new Set(visible.map((patch) => patch.agentId)))
        .map((fact) => [threadSettlementKey(fact.agentId, fact.threadId), fact]),
    );
    const now = this.#now();
    yield* this.#options.store.update((read) => {
      if (seed && this.#options.store.snapshot(key).updatedAt !== null) return [];
      return visible.map((patch) => ({
        key,
        agentId: patch.agentId,
        threadId: patch.threadId,
        next: applyThreadSettlementPatch(
          read(key, patch.agentId, patch.threadId),
          patch,
          now,
          facts.get(threadSettlementKey(patch.agentId, patch.threadId))?.activityAt ?? null,
        ),
      }));
    });
    // A reopen or a wake can make a chat due again.
    this.notify();
    return this.snapshot(key, hidden);
  });

  snapshot(key: string, hidden: ReadonlySet<string> = new Set()): ThreadSettlementSnapshot {
    return this.#options.store.snapshot(key, hidden);
  }

  /** Calls `listener` with the key of a person after each saved change of their states. */
  subscribe(listener: (key: string) => void): () => void {
    return this.#options.store.subscribe(listener);
  }

  removeMember(key: string) {
    return this.#options.store.removeMember(key);
  }

  readonly close = Effect.fn("ThreadSettlement.close")(function* (this: ThreadSettlementService) {
    this.#closed = true;
    for (const timer of [this.#timer, this.#dueTimer, this.#eventTimer]) if (timer) clearTimeout(timer);
    this.#timer = null;
    this.#dueTimer = null;
    this.#eventTimer = null;
    const running = this.#running;
    this.#running = null;
    if (running) yield* Fiber.interrupt(running);
  });
}
