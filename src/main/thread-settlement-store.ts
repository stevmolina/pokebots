import {
  hasValues,
  isThreadSettlementState,
  THREAD_SETTLEMENT_LIMIT,
  type ThreadSettlementSnapshot,
  type ThreadSettlementState,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { Effect, Result, Semaphore } from "effect";
import { isMissingFileError } from "../backend/file-errors";
import { type PreferenceFileFailure, readPreferenceFile, writePreferenceFile } from "./preference-file";

/** The key of the person who uses this computer, as `sidebar-pin-store.ts` names it. */
export const OWNER_SETTLEMENT_KEY = "owner";

interface MemberStates {
  threads: Readonly<Record<string, ThreadSettlementState>>;
  updatedAt: string;
}

/** One change for one member: the new state of a chat, or null to forget it. */
export interface ThreadSettlementWrite {
  key: string;
  agentId: string;
  threadId: string;
  next: ThreadSettlementState | null;
}

/**
 * Where the sidebar puts each chat, for each person on this server (`thread-settlement-v1`): the owner
 * of this computer, and each member by member ID. The host sweep and the clients both write here, and
 * each device of that person shows the same states.
 *
 * A file that is missing or unreadable as JSON reads as no states, and a state that is not valid is
 * left out. Writes are chained, and each change reads the states inside the write permit, so a sweep
 * and a click that come at once both keep their result.
 */
export class ThreadSettlementStore {
  readonly #path: string;
  #members: Readonly<Record<string, MemberStates>> = {};
  readonly #writes = Semaphore.makeUnsafe(1);
  readonly #listeners = new Set<(key: string) => void>();

  constructor(path: string) {
    this.#path = path;
  }

  load(): Effect.Effect<void, PreferenceFileFailure> {
    return Effect.gen({ self: this }, function* () {
      const loaded = yield* Effect.result(readPreferenceFile(this.#path, decodeFile));
      if (Result.isSuccess(loaded)) {
        if (loaded.success) this.#members = loaded.success;
      } else if (!isMissingFileError(loaded.failure.cause) && !(loaded.failure.cause instanceof SyntaxError))
        return yield* loaded.failure;
    });
  }

  /** Calls `listener` with the key of a person after each saved change of their states. */
  subscribe(listener: (key: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The keys of the people that have saved states. */
  keys(): string[] {
    return Object.keys(this.#members);
  }

  /** The saved state of one chat of one person. */
  state(key: string, agentId: string, threadId: string): ThreadSettlementState | undefined {
    return this.#members[key]?.threads[threadSettlementKey(agentId, threadId)];
  }

  /** The states of one person, without the agents in `hidden`, which that person cannot see. */
  snapshot(key: string, hidden: ReadonlySet<string> = new Set()): ThreadSettlementSnapshot {
    const member = this.#members[key];
    return {
      threads: Object.values(member?.threads ?? {})
        .filter((state) => !hidden.has(state.agentId))
        .map((state) => ({ ...state })),
      updatedAt: member?.updatedAt ?? null,
    };
  }

  /**
   * Saves the changes that `change` gives, in one write. The change reads the current states inside the
   * write permit. People whose states changed get one notice each.
   */
  readonly update = Effect.fn("ThreadSettlement.update")(function* (
    this: ThreadSettlementStore,
    change: (
      read: (key: string, agentId: string, threadId: string) => ThreadSettlementState | undefined,
    ) => readonly ThreadSettlementWrite[],
  ) {
    const changed = yield* this.#writes.withPermit(
      Effect.uninterruptible(
        Effect.suspend(() => {
          const writes = change((key, agentId, threadId) => this.state(key, agentId, threadId));
          const members: Record<string, MemberStates> = { ...this.#members };
          const keys = new Set<string>();
          const updatedAt = new Date().toISOString();
          for (const write of writes) {
            const id = threadSettlementKey(write.agentId, write.threadId);
            const current = members[write.key];
            const before = current?.threads[id];
            const next = write.next && hasValues(write.next) ? write.next : null;
            if (sameState(before, next ?? undefined)) continue;
            const threads = { ...current?.threads };
            if (next) threads[id] = { ...next, agentId: write.agentId, threadId: write.threadId };
            else delete threads[id];
            if (Object.keys(threads).length > THREAD_SETTLEMENT_LIMIT) continue;
            members[write.key] = { threads, updatedAt };
            keys.add(write.key);
          }
          if (keys.size === 0) return Effect.succeed(keys);
          return this.#save(members).pipe(Effect.as(keys));
        }),
      ),
    );
    for (const key of changed) for (const listener of this.#listeners) listener(key);
    return changed;
  });

  /** A removed member keeps no states on this computer. */
  readonly removeMember = Effect.fn("ThreadSettlement.removeMember")(function* (
    this: ThreadSettlementStore,
    key: string,
  ) {
    yield* this.#writes.withPermit(
      Effect.uninterruptible(
        Effect.suspend(() => {
          if (!this.#members[key]) return Effect.void;
          const { [key]: _removed, ...rest } = this.#members;
          return this.#save(rest);
        }),
      ),
    );
  });

  #save(members: Readonly<Record<string, MemberStates>>): Effect.Effect<void, PreferenceFileFailure> {
    return writePreferenceFile(this.#path, { version: 1, members }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          this.#members = members;
        }),
      ),
    );
  }
}

function sameState(left: ThreadSettlementState | undefined, right: ThreadSettlementState | undefined): boolean {
  if (!left || !right) return left === right;
  return (
    left.pinned === right.pinned &&
    left.settledAt === right.settledAt &&
    left.settledBy === right.settledBy &&
    left.reopenedAt === right.reopenedAt &&
    left.snoozed?.at === right.snoozed?.at &&
    left.snoozed?.until === right.snoozed?.until &&
    left.wokeAt === right.wokeAt
  );
}

function decodeFile(parsed: unknown): Record<string, MemberStates> | null {
  if (!isDynamicRecord(parsed) || parsed.version !== 1 || !isDynamicRecord(parsed.members)) return null;
  return Object.fromEntries(
    Object.entries(parsed.members).flatMap(([key, value]): [string, MemberStates][] => {
      if (!isDynamicRecord(value) || !isDynamicRecord(value.threads) || !isString(value.updatedAt)) return [];
      const threads = Object.fromEntries(
        Object.values(value.threads)
          .filter(isThreadSettlementState)
          .filter(hasValues)
          .slice(0, THREAD_SETTLEMENT_LIMIT)
          .map((state) => [threadSettlementKey(state.agentId, state.threadId), state]),
      );
      return [[key, { threads, updatedAt: value.updatedAt }]];
    }),
  );
}
