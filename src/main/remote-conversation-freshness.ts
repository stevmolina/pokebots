// Keeps the saved chats of joined servers the same as the host, so a message that another device
// deleted does not stay on this computer. `remote-conversation-cache.ts` holds the copies; this file
// decides when to compare one with the host.
//
// - **An invalidation** names a chat that changed. The chat on show reads its page at once elsewhere.
//   Any other chat with a copy is read here, a moment after its last change: a busy agent changes often.
// - **A connection** starts one comparison of each copy, because the changes made while this app was
//   away had no event. The comparison asks for one message, whose answer has the revision of the chat.
//   Only a chat with another revision is read. The same comparison runs again each hour.
//
// The person never waits for this, so it goes last: one request at a time per server, behind the gate,
// with a pause that is longer on a slow link. Work that is left when the connection ends stays for the
// next one.
import { Effect } from "effect";

/** What a saved copy says about itself. */
export interface SavedCopy {
  agentId: string;
  taskId: string | null;
  threadId: string | null;
  revision: number;
  newestMessageId: string | null;
}

export interface SavedCopyEntry {
  id: string;
  /** Null when the copy is gone or cannot be read. */
  open: () => Effect.Effect<SavedCopy | null>;
}

export interface RemoteConversationFreshnessLimits {
  /** From the last change of a chat to its read. */
  settleMs: number;
  /** The most that a chat that changes all the time waits. */
  maxSettleMs: number;
  /** From the connection to the first comparison: the workspace loads first. */
  connectMs: number;
  /** The shortest pause between two requests. */
  pauseMs: number;
  /** From one comparison of all copies to the next. */
  repeatMs: number;
}

export const REMOTE_CONVERSATION_FRESHNESS_LIMITS: RemoteConversationFreshnessLimits = {
  settleMs: 5_000,
  maxSettleMs: 60_000,
  connectMs: 10_000,
  pauseMs: 1_000,
  repeatMs: 60 * 60_000,
};
/** A request that took this many times longer than the pause makes the pause longer, up to the limit. */
const PAUSE_PER_REQUEST = 2;
const PAUSE_MAX_MS = 30_000;
/** The reads of one change. A host that keeps an older page than it announced ends here. */
const READS_PER_CHANGE = 3;

export interface RemoteConversationFreshnessOptions {
  /** The copies of a server, the newest first. */
  copies: (serverId: string) => Effect.Effect<SavedCopyEntry[]>;
  /** The copy of an agent's own chat. */
  copy: (serverId: string, agentId: string) => Effect.Effect<SavedCopy | null>;
  /** Whether the host still has the revision of the copy. */
  unchanged: (serverId: string, copy: SavedCopy) => Effect.Effect<boolean, unknown>;
  /** Reads the chat, which saves it, and gives its revision. */
  refresh: (serverId: string, copy: SavedCopy) => Effect.Effect<number, unknown>;
  online: (serverId: string) => boolean;
  /** Runs one step for as long as the app runs. */
  background: (step: Effect.Effect<void>) => void;
}

interface ChangedChat {
  revision: number;
  firstAt: number;
  dueAt: number;
  reads: number;
}

interface ServerWork {
  changed: Map<string, ChangedChat>;
  sweep: SavedCopyEntry[];
  /** When the next comparison of all copies starts. */
  sweepAt: number;
  /** The end of the pause after the last request. */
  readyAt: number;
  busy: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export class RemoteConversationFreshness {
  readonly #options: RemoteConversationFreshnessOptions;
  readonly #limits: RemoteConversationFreshnessLimits;
  readonly #servers = new Map<string, ServerWork>();

  constructor(
    options: RemoteConversationFreshnessOptions,
    limits: RemoteConversationFreshnessLimits = REMOTE_CONVERSATION_FRESHNESS_LIMITS,
  ) {
    this.#options = options;
    this.#limits = limits;
  }

  /** An agent's own chat, which no window shows, has this revision now. */
  changed(serverId: string, agentId: string, revision: number): void {
    const work = this.#work(serverId);
    const now = Date.now();
    const firstAt = work.changed.get(agentId)?.firstAt ?? now;
    const dueAt = Math.min(now + this.#limits.settleMs, firstAt + this.#limits.maxSettleMs);
    work.changed.set(agentId, { revision, firstAt, dueAt, reads: 0 });
    this.#arm(serverId, work);
  }

  /** The connection to a server is back. */
  connected(serverId: string): void {
    const work = this.#work(serverId);
    work.sweepAt = Date.now() + this.#limits.connectMs;
    this.#arm(serverId, work);
  }

  forget(serverId: string): void {
    const work = this.#servers.get(serverId);
    if (work?.timer) clearTimeout(work.timer);
    this.#servers.delete(serverId);
  }

  clear(): void {
    for (const serverId of [...this.#servers.keys()]) this.forget(serverId);
  }

  #work(serverId: string): ServerWork {
    const current = this.#servers.get(serverId);
    if (current) return current;
    const created: ServerWork = {
      changed: new Map(),
      sweep: [],
      sweepAt: Number.POSITIVE_INFINITY,
      readyAt: 0,
      busy: false,
      timer: null,
    };
    this.#servers.set(serverId, created);
    return created;
  }

  /** Sets the timer of the next step. Without a connection there is none: `connected` starts it again. */
  #arm(serverId: string, work: ServerWork): void {
    if (work.busy || this.#servers.get(serverId) !== work || !this.#options.online(serverId)) return;
    if (work.timer) clearTimeout(work.timer);
    work.timer = null;
    const next = Math.min(
      work.sweep.length > 0 ? 0 : work.sweepAt,
      ...[...work.changed.values()].map(({ dueAt }) => dueAt),
    );
    if (next === Number.POSITIVE_INFINITY) return;
    const timer = setTimeout(() => this.#step(serverId, work), Math.max(0, Math.max(next, work.readyAt) - Date.now()));
    // The stop of the app does not wait for the next comparison.
    timer.unref();
    work.timer = timer;
  }

  #step(serverId: string, work: ServerWork): void {
    work.timer = null;
    if (this.#servers.get(serverId) !== work || !this.#options.online(serverId)) return;
    const startedAt = Date.now();
    work.busy = true;
    this.#options.background(
      this.#next(serverId, work, startedAt).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const now = Date.now();
            const pause = Math.min(PAUSE_MAX_MS, PAUSE_PER_REQUEST * (now - startedAt));
            work.readyAt = now + Math.max(this.#limits.pauseMs, pause);
            work.busy = false;
            this.#arm(serverId, work);
          }),
        ),
      ),
    );
  }

  #next(serverId: string, work: ServerWork, now: number): Effect.Effect<void> {
    // A chat that is known to have changed goes before a comparison.
    for (const [agentId, change] of work.changed)
      if (change.dueAt <= now) {
        work.changed.delete(agentId);
        return this.#readChanged(serverId, work, agentId, change);
      }
    if (work.sweepAt <= now) {
      work.sweepAt = now + this.#limits.repeatMs;
      return this.#options.copies(serverId).pipe(
        Effect.flatMap((copies) =>
          Effect.sync(() => {
            // What an earlier connection left goes first, so a link that drops often still reaches each copy.
            const left = new Set(work.sweep.map(({ id }) => id));
            work.sweep = [...work.sweep, ...copies.filter(({ id }) => !left.has(id))];
          }),
        ),
      );
    }
    const entry = work.sweep.shift();
    return entry ? this.#compare(serverId, work, entry) : Effect.void;
  }

  #compare(serverId: string, work: ServerWork, entry: SavedCopyEntry): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const copy = yield* entry.open();
      if (!copy || (yield* this.#options.unchanged(serverId, copy))) return;
      yield* this.#options.refresh(serverId, copy);
    }).pipe(
      // The connection ended: the copy keeps its place for the next one. Another failure waits for the
      // next comparison.
      Effect.catch(() =>
        Effect.sync(() => {
          if (!this.#options.online(serverId)) work.sweep.unshift(entry);
        }),
      ),
    );
  }

  #readChanged(serverId: string, work: ServerWork, agentId: string, change: ChangedChat): Effect.Effect<void> {
    const again = () => {
      const reads = change.reads + 1;
      // A newer change took the place of this one, or the host does not give what it announced.
      if (work.changed.has(agentId) || reads >= READS_PER_CHANGE) return;
      work.changed.set(agentId, { ...change, reads, dueAt: Date.now() + this.#limits.maxSettleMs });
    };
    return Effect.gen({ self: this }, function* () {
      const copy = yield* this.#options.copy(serverId, agentId);
      // A read on another device also comes here: it changes the unread count and not the revision.
      if (!copy || copy.revision === change.revision) return;
      if ((yield* this.#options.refresh(serverId, copy)) < change.revision) again();
    }).pipe(Effect.catch(() => Effect.sync(again)));
  }
}
