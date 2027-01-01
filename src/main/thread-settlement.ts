import {
  applyThreadSettlementPatch,
  decideThreadSettlement,
  THREAD_SETTLEMENT_LIMIT,
  type ThreadAutoArchiveSetting,
  type ThreadSettlementFacts,
  type ThreadSettlementMerge,
  type ThreadSettlementPatch,
  type ThreadSettlementRead,
  type ThreadSettlementSnapshot,
  type ThreadSettlementState,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Fiber } from "effect";
import {
  type PullRequestClosure,
  type PullRequestRef,
  pullRequestKey,
} from "../backend/agent-tasks/thread-pull-requests";
import type { PullRequestDetails } from "./thread-auto-archive";
import type { ThreadSettlementStore, ThreadSettlementWrite } from "./thread-settlement-store";

const logger = createPokebotsLogger("thread-settlement");

/** The sweep that catches what no event announced, such as the end of the idle time. */
const SWEEP_INTERVAL_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** Events come in bursts while a turn writes. One sweep follows the last of them. */
const EVENT_DELAY_MS = 500;
/** The first sweep after start waits for the agents to load. */
const FIRST_SWEEP_DELAY_MS = 5_000;

export type SettlementFacts = ThreadSettlementFacts & {
  storageThreadId: string;
  parentStorageId?: string | undefined;
  launchedAt?: number | undefined;
  descendants?: SettlementFacts[];
};

/** A detached task stays linked after it ends. Only follow launches of this same bot. */
function taskTrees(facts: readonly SettlementFacts[]): SettlementFacts[] {
  const byId = new Map<string, SettlementFacts>(
    facts.map((fact) => [fact.storageThreadId, { ...fact, descendants: [] }]),
  );
  for (const child of byId.values()) {
    const seen = new Set([child.storageThreadId]);
    let branch = child;
    let id = child.parentStorageId;
    while (id && !seen.has(id)) {
      seen.add(id);
      const parent = byId.get(id);
      if (!parent || parent.agentId !== child.agentId) break;
      // A new request in either chat starts independent work.
      if (branch.userAt > 0 || (branch.launchedAt ?? 0) < parent.userAt) break;
      parent.descendants?.push(child);
      branch = parent;
      id = parent.parentStorageId;
    }
  }
  for (const fact of byId.values())
    if (
      fact.status === "completed" &&
      fact.descendants?.some(
        (child) => child.status === "busy" || child.status === "needs-user" || child.status === "limited",
      )
    )
      fact.status = "busy";
  return [...byId.values()];
}

function sameTree(left: SettlementFacts, right: SettlementFacts): boolean {
  const after = right.descendants ?? [];
  return (
    sameFacts(left, right) &&
    left.descendants?.length === after.length &&
    (left.descendants ?? []).every((child, index) => {
      const current = after[index];
      return current?.storageThreadId === child.storageThreadId && sameFacts(child, current);
    })
  );
}

/** An archived side thread. It reads as settled (`thread-settlement-archived-v1`). */
interface ArchivedSettlementThread {
  agentId: string;
  /** The task id of the side thread. */
  threadId: string;
  /** The time of the archive, in milliseconds of the host clock. */
  archivedAt: number;
}

/** A side thread that the host settles by itself, as its automatic archive did. */
export interface AutoSettleThread {
  agentId: string;
  /** The task id of the side thread. */
  threadId: string;
  /** The thread that keeps the messages and the read marks. */
  storageThreadId: string;
  /** The latest activity of the thread. A person who reopened the thread after it keeps it open. */
  activityAt: number;
  reason: "idle" | "merged";
}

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
  /**
   * The archived side threads (`thread-settlement-archived-v1`). Each one reads as settled for each
   * person. Absent on a host that does not read archived threads as settled.
   */
  archived?: ((agentIds?: ReadonlySet<string>) => readonly ArchivedSettlementThread[]) | undefined;
  /** Restores an archived side thread, for an unsettle or a reopen of it. */
  restoreArchived?:
    | ((agentId: string, threadId: string) => Effect.Effect<void, { readonly cause: unknown }>)
    | undefined;
  /**
   * The keys of the people who can read the states: the owner and each member. A change of the archived
   * threads goes to each of them. The automatic settle settles a thread for the owner always.
   */
  personKeys?: (() => readonly string[]) | undefined;
  /** The key of the person who owns this host. */
  ownerKey?: string | undefined;
  /** The settle setting of the server, read at each sweep: the idle days, and the merged pull requests. */
  preference: () => ThreadAutoArchiveSetting;
  /** A shorter idle time in place of the idle days, for a development build or a check. */
  idleMs?: number | undefined;
  now?: () => number;
  intervalMs?: number;
}

function latest(facts: readonly SettlementFacts[]): Map<string, SettlementFacts> {
  return new Map(facts.map((fact) => [threadSettlementKey(fact.agentId, fact.threadId), fact]));
}

function sameFacts(left: SettlementFacts, right: SettlementFacts): boolean {
  return (
    left.verification === right.verification &&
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
  ownedClosedAt?: number | null;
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
  /** The listeners of `subscribe`, for a change that the store does not save: an archive or a restore. */
  readonly #listeners = new Set<(key: string) => void>();
  /** The archived side threads of each agent at the last sweep, to see an archive or a restore. */
  #archivedSeen: Map<string, string> | null = null;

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
    const facts = taskTrees(options.facts(agentIds));
    const known = latest(facts);
    const keys = options.store.keys();
    options.beginPullRequestSweep?.();
    const merges = new Map<string, PullRequestCheck>();
    let nextDue: number | null = null;
    const { mergedPullRequests } = options.preference();
    const idleMs = this.#idleMs();
    const now = at ?? this.#now();
    // Decisions that need a pull request check, read before the write permit.
    const plans: { key: string; fact: SettlementFacts; read: ThreadSettlementRead | null }[] = [];
    for (const fact of facts) {
      const reads = this.#reads(fact);
      // A chat that a newer worker took over settles for each person, also one who never opened it.
      const replaced = fact.replacedAt != null && (fact.status === "failed" || fact.status === "interrupted");
      const people = new Set([
        ...reads.keys(),
        ...(mergedPullRequests && options.ownerKey && fact.status === "completed" ? [options.ownerKey] : []),
        ...(replaced ? keys : keys.filter((key) => options.store.state(key, fact.agentId, fact.threadId))),
      ]);
      for (const key of people) plans.push({ key, fact, read: reads.get(key) ?? null });
    }
    for (const plan of plans) {
      const decision = decideThreadSettlement({
        now,
        facts: plan.fact,
        checkOwned: mergedPullRequests && plan.key === options.ownerKey,
        state: options.store.state(plan.key, plan.fact.agentId, plan.fact.threadId),
        read: plan.read,
        idleMs,
        legacyPinned: plan.fact.threadId === "main" && options.legacyPinned?.(plan.key, plan.fact.agentId),
      });
      if (decision.kind === "none" && decision.needsMerge && (mergedPullRequests || plan.fact.status !== "completed")) {
        const id = threadSettlementKey(plan.fact.agentId, plan.fact.threadId);
        if (!merges.has(id)) {
          const check = yield* this.#merge(plan.fact, !!plan.read && !plan.read.unread);
          if (check) merges.set(id, check);
        }
      }
    }
    const changed = yield* options.store.update((read) => {
      // A pull request check can take seconds, and new work can come meanwhile. The decision reads the
      // facts again here, inside the write, so a sweep never settles a chat on facts older than its write.
      const current = merges.size > 0 ? latest(taskTrees(options.facts(agentIds))) : known;
      const enabled = mergedPullRequests && options.preference().mergedPullRequests;
      const freshReads = new Map<string, Map<string, ThreadSettlementRead>>();
      const writes: ThreadSettlementWrite[] = [];
      for (const plan of plans) {
        const id = threadSettlementKey(plan.fact.agentId, plan.fact.threadId);
        const fact = current.get(id);
        if (!fact) continue;
        if (merges.has(id) && !sameTree(plan.fact, fact)) continue;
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
          idleMs,
          legacyPinned: fact.threadId === "main" && options.legacyPinned?.(plan.key, fact.agentId),
          merge: enabled ? (check?.merge ?? null) : null,
          ownedClosedAt:
            enabled && (plan.key === options.ownerKey || (reads && !reads.unread)) ? check?.ownedClosedAt : null,
          pullRequestOpen: check?.open ?? false,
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
    this.#checkArchived(agentIds);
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

  /** Child reports can identify a PR even when the parent never repeats its URL. */
  #merge(fact: SettlementFacts, includeLinks: boolean): Effect.Effect<PullRequestCheck | null> {
    const { pullRequests, pullRequestDetails } = this.#options;
    if (!pullRequests || !pullRequestDetails) return Effect.succeed(null);
    return Effect.gen(function* () {
      const refs = new Map<string, PullRequestRef>();
      const actions = new Map<string, PullRequestClosure>();
      let owned = false;
      for (const chat of [fact, ...(fact.descendants ?? [])]) {
        const links = pullRequests(chat.storageThreadId, chat.activityAt);
        if (!links) return null;
        const hasCurrent = links.some(
          (ref) => ref.openedAt !== undefined && ref.openedAt >= Math.max(fact.userAt, chat.userAt),
        );
        for (const ref of links) {
          // A linked child can close a PR opened by its parent or a sibling.
          if (ref.closure && ref.closure.at >= Math.max(fact.userAt, chat.userAt))
            actions.set(pullRequestKey(ref), ref.closure);
          const current = ref.openedAt !== undefined && ref.openedAt >= Math.max(fact.userAt, chat.userAt);
          if (!current && ((chat !== fact && !hasCurrent) || ref.openedAt !== undefined)) continue;
          const key = pullRequestKey(ref);
          if (current) owned = true;
          if (current || !refs.has(key)) refs.set(key, ref);
        }
      }
      if (!refs.size || (!owned && !includeLinks)) return null;
      if (refs.size > 10) return { merge: null, open: true };
      let mergedAt: number | null = null;
      let ownedClosedAt: number | null = null;
      for (const ref of refs.values()) {
        const details = yield* pullRequestDetails(ref);
        const endedAt =
          details.state === "merged" ? details.mergedAt : details.state === "closed" ? details.closedAt : null;
        if (!endedAt) return { merge: null, open: true };
        if (details.state === "merged" && !owned) mergedAt = Math.max(mergedAt ?? 0, endedAt);
        if (ref.openedAt !== undefined) {
          const action = actions.get(pullRequestKey(ref));
          // GitHub timestamps have second precision. Reject a later re-close by someone else.
          if (
            !action ||
            action.state !== details.state ||
            action.at < ref.openedAt ||
            endedAt > action.at + 5_000 ||
            action.at - endedAt > 120_000
          )
            return { merge: null, open: true };
          ownedClosedAt = Math.max(ownedClosedAt ?? 0, endedAt);
        }
      }
      return { merge: mergedAt === null ? null : { mergedAt }, ownedClosedAt, open: false };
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
    // An unsettle or a reopen of an archived side thread restores it, so archived and settled stay one state.
    const restore = this.#options.restoreArchived;
    if (restore && !seed) {
      const archived = this.#archivedKeys(new Set(visible.map((patch) => patch.agentId)));
      for (const patch of visible) {
        const unsettles = patch.settledAt === null || (patch.reopenedAt !== undefined && patch.reopenedAt !== null);
        if (unsettles && archived.has(threadSettlementKey(patch.agentId, patch.threadId)))
          yield* restore(patch.agentId, patch.threadId);
      }
      if (archived.size > 0) this.#checkArchived(new Set(visible.map((patch) => patch.agentId)));
    }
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

  /**
   * The states of one person. On a host that reads archived side threads as settled, each archived
   * thread is settled (`settledBy: "user"`, at the time of the archive), so archived and settled show as
   * one state. The newest archived threads come first when the list is full.
   */
  snapshot(key: string, hidden: ReadonlySet<string> = new Set()): ThreadSettlementSnapshot {
    const stored = this.#options.store.snapshot(key, hidden);
    const archived = this.#options.archived?.();
    if (!archived || archived.length === 0) return stored;
    const states = new Map(stored.threads.map((state) => [threadSettlementKey(state.agentId, state.threadId), state]));
    const added: ThreadSettlementState[] = [];
    for (const thread of [...archived].sort((left, right) => right.archivedAt - left.archivedAt)) {
      if (hidden.has(thread.agentId)) continue;
      const id = threadSettlementKey(thread.agentId, thread.threadId);
      const held = states.get(id);
      const settled = { settledAt: thread.archivedAt, settledBy: "user" as const };
      if (held) {
        if (held.settledAt === undefined) {
          const { snoozed: _snoozed, reopenedAt: _reopenedAt, wokeAt: _wokeAt, ...rest } = held;
          states.set(id, { ...rest, ...settled });
        }
      } else added.push({ agentId: thread.agentId, threadId: thread.threadId, ...settled });
    }
    return { threads: [...states.values(), ...added].slice(0, THREAD_SETTLEMENT_LIMIT), updatedAt: stored.updatedAt };
  }

  /** Whether a person settled a chat. A settled side thread does not count toward the open thread limit. */
  settledByAnyone(agentId: string, threadId: string): boolean {
    const store = this.#options.store;
    return store.keys().some((key) => store.state(key, agentId, threadId)?.settledAt !== undefined);
  }

  /** The idle time of the setting, or null when no chat settles by time. */
  #idleMs(): number | null {
    const { idleDays } = this.#options.preference();
    return idleDays === 0 ? null : (this.#options.idleMs ?? idleDays * DAY_MS);
  }

  /**
   * The people for whom the automatic settle settles a thread: the owner, and each person who has a state
   * for it or a read mark in it. Pinned, snoozed or settled threads, and threads that the person reopened
   * after their latest activity, stay as they are. So does an idle thread that the person read less than
   * the idle time ago: an old result that they read now does not settle right after.
   */
  #autoSettlePeople(thread: AutoSettleThread): string[] {
    const { store, ownerKey, keyForReader, readMarks } = this.#options;
    const people = new Set<string>(ownerKey ? [ownerKey] : []);
    const recentReaders = new Set<string>();
    const idleMs = thread.reason === "idle" ? this.#idleMs() : null;
    for (const key of store.keys()) if (store.state(key, thread.agentId, thread.threadId)) people.add(key);
    for (const mark of readMarks(thread.storageThreadId)) {
      const key = keyForReader(mark.memberId);
      if (key === null) continue;
      people.add(key);
      if (idleMs !== null && this.#now() < Date.parse(mark.readAt) + idleMs) recentReaders.add(key);
    }
    return [...people].filter((key) => {
      if (recentReaders.has(key)) return false;
      const state = store.state(key, thread.agentId, thread.threadId);
      if (!state) return true;
      if (state.settledAt !== undefined || state.pinned || state.snoozed) return false;
      return state.reopenedAt === undefined || state.reopenedAt < thread.activityAt;
    });
  }

  /** Whether the automatic settle would settle the thread for a person who did not settle it yet. */
  autoSettlePending(thread: AutoSettleThread): boolean {
    return this.#autoSettlePeople(thread).length > 0;
  }

  /**
   * Settles side threads for each person, as the automatic archive archived them for everyone. New work
   * wakes them, as after any settle. Answers the keys (`threadSettlementKey`) of the threads that it
   * settled for at least one person.
   */
  readonly settleThreads = Effect.fn("ThreadSettlement.settleThreads")(function* (
    this: ThreadSettlementService,
    threads: readonly AutoSettleThread[],
  ) {
    const settled = new Set<string>();
    const now = this.#now();
    const options = this.#options;
    yield* this.#options.store.update((read) => {
      const trees = latest(taskTrees(options.facts(new Set(threads.map((thread) => thread.agentId)))));
      const writes: ThreadSettlementWrite[] = [];
      for (const thread of threads) {
        // The older archive timer has no tree-wide GitHub check. Leave bot PRs to sweepNow.
        const fact = trees.get(threadSettlementKey(thread.agentId, thread.threadId));
        if (fact?.verification && fact.verification !== "verified") continue;
        if (
          options.preference().mergedPullRequests &&
          fact &&
          [fact, ...(fact.descendants ?? [])].some((chat) =>
            options
              .pullRequests?.(chat.storageThreadId, chat.activityAt)
              ?.some((ref) => ref.openedAt !== undefined && ref.openedAt >= Math.max(fact.userAt, chat.userAt)),
          )
        )
          continue;
        for (const key of this.#autoSettlePeople(thread)) {
          const { wokeAt: _wokeAt, ...rest } = read(key, thread.agentId, thread.threadId) ?? {
            agentId: thread.agentId,
            threadId: thread.threadId,
          };
          writes.push({
            key,
            agentId: thread.agentId,
            threadId: thread.threadId,
            next: { ...rest, settledAt: now, settledBy: thread.reason },
          });
          settled.add(threadSettlementKey(thread.agentId, thread.threadId));
        }
      }
      return writes;
    });
    return settled;
  });

  /** The keys (`threadSettlementKey`) of the archived side threads of these agents. */
  #archivedKeys(agentIds?: ReadonlySet<string>): Set<string> {
    return new Set(
      (this.#options.archived?.(agentIds) ?? []).map((thread) => threadSettlementKey(thread.agentId, thread.threadId)),
    );
  }

  /**
   * Sends the states again to each person when an archive or a restore changed the archived side threads
   * of these agents: the store saves no change for them. The first check only records them.
   */
  #checkArchived(agentIds?: ReadonlySet<string>): void {
    const read = this.#options.archived;
    if (!read) return;
    const current = new Map<string, string[]>();
    for (const thread of read(agentIds)) {
      const ids = current.get(thread.agentId) ?? [];
      ids.push(`${thread.threadId}@${thread.archivedAt}`);
      current.set(thread.agentId, ids);
    }
    const signatures = new Map([...current].map(([agentId, ids]) => [agentId, ids.sort().join(",")]));
    const seen = this.#archivedSeen;
    if (!seen) {
      if (!agentIds) this.#archivedSeen = signatures;
      return;
    }
    let changed = false;
    const agents = agentIds ?? new Set([...seen.keys(), ...signatures.keys()]);
    for (const agentId of agents) {
      const next = signatures.get(agentId) ?? "";
      if ((seen.get(agentId) ?? "") === next) continue;
      changed = true;
      if (next) seen.set(agentId, next);
      else seen.delete(agentId);
    }
    if (!changed) return;
    const keys = new Set([...this.#options.store.keys(), ...(this.#options.personKeys?.() ?? [])]);
    if (this.#options.ownerKey) keys.add(this.#options.ownerKey);
    for (const key of keys) for (const listener of this.#listeners) listener(key);
  }

  /** Calls `listener` with the key of a person after each change of their states. */
  subscribe(listener: (key: string) => void): () => void {
    this.#listeners.add(listener);
    const stop = this.#options.store.subscribe(listener);
    return () => {
      this.#listeners.delete(listener);
      stop();
    };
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
