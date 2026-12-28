// Where the sidebar puts a chat after its work is done: the host decides, for each member and each
// chat (the main chat of an agent and its side threads), so the desktop app, the web client and the
// phones of that member show the same thing (`thread-settlement-v1`).
//
// All times are milliseconds of the host clock. A client never compares its own clock with them: it
// shows what the host says, and the host wakes a chat again when new work comes.

import { isIdentifier } from "./ipc-bounded-values";
import { isDynamicRecord } from "./runtime-values";

/** A device does not show a settle of the host until this time after the member left the chat. */
export const THREAD_VISIT_HOLD_MS = 30 * 60_000;

/** A read chat whose last turn failed or was interrupted settles after this time with no new work. */
export const THREAD_SETTLE_ENDED_MS = 24 * 60 * 60_000;

/** The most chats in one snapshot or one update. */
export const THREAD_SETTLEMENT_LIMIT = 5000;

/** The id of the agent's own chat, as the sidebar names it. */
export const THREAD_SETTLEMENT_MAIN_THREAD_ID = "main";

/** Why a chat is settled: the user did it, the host did it after the idle time, or a linked pull request merged. */
export const THREAD_SETTLED_BY = ["user", "idle", "merged"] as const;
export type ThreadSettledBy = (typeof THREAD_SETTLED_BY)[number];

/** What the host keeps for one chat of one member. */
export interface ThreadSettlementState {
  agentId: string;
  threadId: string;
  pinned?: boolean;
  /** The chat is settled. New work after this time wakes it, but not a chat that the user settled (see the rule). */
  settledAt?: number;
  settledBy?: ThreadSettledBy;
  /** The user reopened the chat. The host settles it again only after a new turn completes. */
  reopenedAt?: number;
  snoozed?: { at: number; until: number };
  /** The end of the last snooze. The idle time starts again there. */
  wokeAt?: number;
}

/** The chats of the signed-in member on one server that have a state. */
export interface ThreadSettlementSnapshot {
  threads: ThreadSettlementState[];
  /** ISO 8601 time of the last change, or `null` when the member has no saved state on this server. */
  updatedAt: string | null;
}

/**
 * One change from a client. A field that is absent does not change. `null` clears it.
 * - `settledAt`: settle the chat. The value is the latest activity that the client showed for the chat.
 *   The host settles through the earlier of that time and its own clock, so work that the client did
 *   not see yet keeps the chat open.
 * - `reopenedAt`: the chat is open again. The host uses the earlier of the value and its own clock.
 * - `snoozed.at`: the latest activity that the client showed, as for `settledAt`.
 */
export interface ThreadSettlementPatch {
  agentId: string;
  threadId: string;
  pinned?: boolean | null;
  settledAt?: number | null;
  reopenedAt?: number | null;
  snoozed?: { at: number; until: number } | null;
}

export interface UpdateThreadSettlementInput {
  patches: ThreadSettlementPatch[];
}

const MAX_TIME = 8.64e15;

/** Sentinel `snoozed.until` value meaning "snoozed until the member wakes it". */
export const THREAD_SNOOZE_INDEFINITE_UNTIL = MAX_TIME;

/** Whether a snooze end time represents an indefinite snooze ("Until I wake it"). */
export function isIndefiniteSnooze(until: number): boolean {
  return until >= THREAD_SNOOZE_INDEFINITE_UNTIL;
}

/** The snooze duration presets offered across desktop, web and mobile. */
export const THREAD_SNOOZE_PRESETS = ["hour", "evening", "tomorrow", "week", "indefinite"] as const;
export type ThreadSnoozePreset = (typeof THREAD_SNOOZE_PRESETS)[number];

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** Computes the snooze end time (ms since epoch) for a preset relative to `now` (local wall clock for evening/tomorrow). */
export function threadSnoozeUntil(preset: ThreadSnoozePreset, now = Date.now()): number {
  if (preset === "hour") return now + HOUR_MS;
  if (preset === "week") return now + 7 * DAY_MS;
  if (preset === "indefinite") return THREAD_SNOOZE_INDEFINITE_UNTIL;
  if (preset === "evening") {
    const evening = new Date(now);
    evening.setHours(18, 0, 0, 0);
    if (evening.getTime() <= now) evening.setDate(evening.getDate() + 1);
    return evening.getTime();
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  return tomorrow.getTime();
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_TIME;
}

function isSnooze(value: unknown): value is { at: number; until: number } {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).every((key) => key === "at" || key === "until") &&
    isTime(value.at) &&
    isTime(value.until)
  );
}

function isSettledBy(value: unknown): value is ThreadSettledBy {
  return THREAD_SETTLED_BY.some((reason) => reason === value);
}

const STATE_KEYS = new Set([
  "agentId",
  "threadId",
  "pinned",
  "settledAt",
  "settledBy",
  "reopenedAt",
  "snoozed",
  "wokeAt",
]);

export function isThreadSettlementState(value: unknown): value is ThreadSettlementState {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).every((key) => STATE_KEYS.has(key)) &&
    isIdentifier(value.agentId) &&
    isIdentifier(value.threadId) &&
    (value.pinned === undefined || typeof value.pinned === "boolean") &&
    (value.settledAt === undefined || isTime(value.settledAt)) &&
    (value.settledBy === undefined || isSettledBy(value.settledBy)) &&
    (value.reopenedAt === undefined || isTime(value.reopenedAt)) &&
    (value.snoozed === undefined || isSnooze(value.snoozed)) &&
    (value.wokeAt === undefined || isTime(value.wokeAt))
  );
}

export function isThreadSettlementSnapshot(value: unknown): value is ThreadSettlementSnapshot {
  return (
    isDynamicRecord(value) &&
    Array.isArray(value.threads) &&
    value.threads.length <= THREAD_SETTLEMENT_LIMIT &&
    value.threads.every(isThreadSettlementState) &&
    (value.updatedAt === null ||
      (typeof value.updatedAt === "string" &&
        value.updatedAt.length > 0 &&
        value.updatedAt.length <= 64 &&
        !Number.isNaN(Date.parse(value.updatedAt))))
  );
}

const PATCH_KEYS = new Set(["agentId", "threadId", "pinned", "settledAt", "reopenedAt", "snoozed"]);

function isThreadSettlementPatch(value: unknown): value is ThreadSettlementPatch {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).every((key) => PATCH_KEYS.has(key)) &&
    isIdentifier(value.agentId) &&
    isIdentifier(value.threadId) &&
    (value.pinned === undefined || value.pinned === null || typeof value.pinned === "boolean") &&
    (value.settledAt === undefined || value.settledAt === null || isTime(value.settledAt)) &&
    (value.reopenedAt === undefined || value.reopenedAt === null || isTime(value.reopenedAt)) &&
    (value.snoozed === undefined || value.snoozed === null || isSnooze(value.snoozed))
  );
}

export function parseUpdateThreadSettlementInput(value: unknown): UpdateThreadSettlementInput {
  if (
    !isDynamicRecord(value) ||
    Object.keys(value).some((key) => key !== "patches") ||
    !Array.isArray(value.patches) ||
    value.patches.length > THREAD_SETTLEMENT_LIMIT ||
    !value.patches.every(isThreadSettlementPatch)
  )
    throw new Error("Invalid thread settlement request.");
  return {
    patches: value.patches.map((patch) => {
      const copy: ThreadSettlementPatch = { agentId: patch.agentId, threadId: patch.threadId };
      if (patch.pinned !== undefined) copy.pinned = patch.pinned;
      if (patch.settledAt !== undefined) copy.settledAt = patch.settledAt;
      if (patch.reopenedAt !== undefined) copy.reopenedAt = patch.reopenedAt;
      if (patch.snoozed !== undefined)
        copy.snoozed = patch.snoozed === null ? null : { at: patch.snoozed.at, until: patch.snoozed.until };
      return copy;
    }),
  };
}

/** The sender id of a host message that wakes a chat for open coding work. No person wrote such a message. */
export const CODING_SENDER_ID = "coding-completion";

/** The key of one chat in a member's state. */
export function threadSettlementKey(agentId: string, threadId: string): string {
  return JSON.stringify([agentId, threadId]);
}

/**
 * What the host knows about one chat, at one moment. Every time is from the host clock.
 * - `status`: `busy` while a turn runs or starts, a message waits in its queue, a plan continues, or
 *   background work or a worker of the chat runs. `needs-user` while a question, an approval or a
 *   browser takeover waits. `failed`, `interrupted` and `limited` for the last turn: a person stopped
 *   it, or a restart cut it. `completed` when the last turn completed. `other` for a chat whose latest
 *   message is a person's message that no turn answered yet.
 * - `activityAt`: the latest message of a person, output that the person reads, queued message or
 *   turn of the chat. Output that does not count as unread (a quiet routine answer, an exchange
 *   between agents) is not activity: it does not wake a settled chat.
 * - `completedAt`: the end of the last turn, when it completed.
 * - `userAt`: the latest message of a person in the chat. A routine run or another agent is not a person.
 * - `askedAt`: while a question, an approval or a browser takeover waits, when the latest one came.
 * - `replacedAt`: for a chat that failed or was interrupted, the time a newer chat of the agent took
 *   over its work and named it. Null when no chat did.
 */
export interface ThreadSettlementFacts {
  verification?: "pending" | "failed" | "verified" | undefined;
  agentId: string;
  threadId: string;
  status: "busy" | "needs-user" | "failed" | "interrupted" | "limited" | "completed" | "other";
  activityAt: number;
  completedAt: number | null;
  userAt: number;
  askedAt?: number | null | undefined;
  replacedAt?: number | null | undefined;
}

/** What the host knows about the reading of one member: when the mark moved, and whether output came after it. */
export interface ThreadSettlementRead {
  readAt: number;
  unread: boolean;
}

/**
 * The pull requests that the chat links, when each one is known as merged or closed and at least one
 * merged. `mergedAt` is the latest merge. Null when a pull request is open or not known.
 */
export interface ThreadSettlementMerge {
  mergedAt: number;
}

export type ThreadSettlementDecision =
  /** Change the stored state to `next`. `reason` names the rule, for the log and the tests. */
  | { kind: "change"; next: ThreadSettlementState | null; reason: "wake" | "snooze-end" | "idle" | "merged" }
  /**
   * No change now. `dueAt` is the next time the rule can settle the chat, or null for an event.
   * `needsMerge`: the rule needs the state of the linked pull requests (`merge`, `pullRequestOpen`).
   */
  | { kind: "none"; dueAt: number | null; needsMerge: boolean };

/** The latest time the idle timer counts from. */
function idleAnchor(state: ThreadSettlementState | undefined, completedAt: number, read: ThreadSettlementRead): number {
  return Math.max(completedAt, read.readAt, state?.wokeAt ?? 0);
}

function withoutSettle(state: ThreadSettlementState): ThreadSettlementState | null {
  const { settledAt: _settledAt, settledBy: _settledBy, ...rest } = state;
  return hasValues(rest) ? rest : null;
}

/** Whether the state keeps anything besides the ids. */
export function hasValues(state: ThreadSettlementState): boolean {
  return (
    state.pinned === true ||
    state.settledAt !== undefined ||
    state.reopenedAt !== undefined ||
    state.snoozed !== undefined ||
    state.wokeAt !== undefined
  );
}

/**
 * The automatic rule for one chat of one member. It is a pure function of what the host knows, so a
 * restart, a second device or a sweep that runs twice gives the same result.
 *
 * 1. A chat that the user settled stays settled until a person writes in it or the agent asks the user
 *    something new. Its own follow-ups, a routine run, a report of another agent and an open plan do not
 *    bring it back. A chat that the host settled wakes on any new work, a running turn or a question.
 * 2. A snooze ends at its time, or at a new message of a person, or when the chat asks for the user.
 * 3. The host settles a chat that is not pinned, snoozed, running, queued, waiting for the user or
 *    limited, and that the member read: the read mark covers all output that counts as unread.
 * 4. A reopened chat settles again only after a new turn.
 * 5. A completed chat settles `idleMs` (the "Close chats after" setting of the server, 1 day by
 *    default) after the later of the completion and the read, and never by time when it is null. It settles at
 *    once when every linked pull request is done, one merged, and the merge came after the person's
 *    latest message.
 * 6. A chat whose last turn failed or was interrupted settles when a newer chat of the agent took over
 *    its work, read or not. A read one settles also after 24 hours with no new work, when no linked
 *    pull request is open and the setting is not off.
 */
export function decideThreadSettlement(input: {
  now: number;
  facts: ThreadSettlementFacts;
  state: ThreadSettlementState | undefined;
  read: ThreadSettlementRead | null;
  /** The idle time after which a completed chat settles, or null when no chat settles by time. */
  idleMs: number | null;
  /** A pin of the agent in the member's pinned chats, for the main chat. */
  legacyPinned?: boolean | undefined;
  /** The checked merge, or undefined when nobody checked it yet. */
  merge?: ThreadSettlementMerge | null | undefined;
  /** A PR the bot opened in this turn. Only the owner can settle before reading. */
  ownedClosedAt?: number | null | undefined;
  checkOwned?: boolean;
  /** Whether a linked pull request is open or not known, or undefined when nobody checked it yet. */
  pullRequestOpen?: boolean | undefined;
}): ThreadSettlementDecision {
  const { now, facts, state, read, idleMs } = input;
  if (state?.settledAt !== undefined) {
    // The user's settle is a decision, so only a person's message or a question that came after it wakes
    // the chat. The host's settle is a guess: any new work wakes it. A turn that runs counts too, so work
    // that came in the same millisecond as the settle is not hidden. A failed or interrupted turn with no
    // new output does not wake a chat: the host settles such chats too.
    const woken =
      state.settledBy === "user"
        ? facts.userAt > state.settledAt || (facts.status === "needs-user" && (facts.askedAt ?? 0) > state.settledAt)
        : facts.activityAt > state.settledAt || facts.status === "busy" || facts.status === "needs-user";
    if (woken) return { kind: "change", next: withoutSettle(state), reason: "wake" };
    return { kind: "none", dueAt: null, needsMerge: false };
  }
  if (state?.snoozed) {
    const snooze = state.snoozed;
    const indefinite = isIndefiniteSnooze(snooze.until);
    const woken = facts.userAt > snooze.at || (facts.status === "needs-user" && facts.activityAt > snooze.at);
    if (woken || (!indefinite && snooze.until <= now)) {
      const { snoozed: _snoozed, ...rest } = state;
      const next = { ...rest, wokeAt: Math.min(now, woken ? now : snooze.until) };
      return { kind: "change", next, reason: "snooze-end" };
    }
    return { kind: "none", dueAt: indefinite ? null : snooze.until, needsMerge: false };
  }
  if (state?.pinned || input.legacyPinned) return { kind: "none", dueAt: null, needsMerge: false };
  const wait = { kind: "none", dueAt: null, needsMerge: false } as const;
  if (facts.verification && facts.verification !== "verified") return wait;
  const ended = facts.status === "failed" || facts.status === "interrupted";
  if (!ended && (facts.status !== "completed" || facts.completedAt === null)) return wait;
  const completedAt = facts.completedAt ?? facts.activityAt;
  if (state?.reopenedAt !== undefined && completedAt <= state.reopenedAt) return wait;
  const settle = (reason: "idle" | "merged"): ThreadSettlementDecision => {
    const { wokeAt: _wokeAt, ...rest } = state ?? { agentId: facts.agentId, threadId: facts.threadId };
    return {
      kind: "change",
      // Settled through the latest work and read that the host knows: anything later wakes the chat.
      next: {
        ...rest,
        agentId: facts.agentId,
        threadId: facts.threadId,
        settledAt: Math.min(now, Math.max(facts.activityAt, completedAt, read?.readAt ?? 0)),
        settledBy: reason,
      },
      reason,
    };
  };
  // A newer chat took over the work of a failed or interrupted chat: nothing in it waits for the person.
  if (ended && facts.replacedAt != null && facts.replacedAt <= now) return settle("idle");
  if (!ended && input.checkOwned && input.ownedClosedAt === undefined)
    return { kind: "none", dueAt: null, needsMerge: true };
  if (
    !ended &&
    input.ownedClosedAt &&
    input.ownedClosedAt > facts.userAt &&
    input.ownedClosedAt <= now &&
    !input.pullRequestOpen &&
    !state?.wokeAt
  )
    return settle("merged");
  // No read mark, or output after it that counts as unread: the member did not read the result. The
  // mark is compared by message, not by time: output that does not count (a quiet routine answer, an
  // exchange between agents) or the end of a reply that the member saw arrive does not keep it unread.
  if (!read || read.unread) return wait;
  if (ended) {
    if (idleMs === null) return wait;
    const endedDue = Math.max(facts.activityAt, read.readAt, state?.wokeAt ?? 0) + THREAD_SETTLE_ENDED_MS;
    if (now < endedDue) return { kind: "none", dueAt: endedDue, needsMerge: false };
    if (input.pullRequestOpen === undefined) return { kind: "none", dueAt: null, needsMerge: true };
    // An open pull request keeps the chat; the next sweeps read it again.
    return input.pullRequestOpen ? wait : settle("idle");
  }
  if (input.merge && input.merge.mergedAt > facts.userAt && input.merge.mergedAt <= now) return settle("merged");
  const dueAt = idleMs === null ? null : idleAnchor(state, completedAt, read) + idleMs;
  if (dueAt !== null && now >= dueAt) return input.pullRequestOpen ? wait : settle("idle");
  return { kind: "none", dueAt, needsMerge: input.merge === undefined };
}

/**
 * Applies one client change to the stored state. `activityAt` is the host's latest activity of the chat,
 * or null when the host does not know the chat. Returns the new state, or null when nothing is kept.
 */
export function applyThreadSettlementPatch(
  state: ThreadSettlementState | undefined,
  patch: ThreadSettlementPatch,
  now: number,
  activityAt: number | null,
): ThreadSettlementState | null {
  const next: ThreadSettlementState = { ...(state ?? { agentId: patch.agentId, threadId: patch.threadId }) };
  if (patch.pinned !== undefined) {
    if (patch.pinned) next.pinned = true;
    else delete next.pinned;
  }
  if (patch.settledAt !== undefined && patch.settledAt !== null) {
    // Settle through what the client saw. Newer work on the host keeps the chat open, and so does a
    // reopen that the client did not see yet: a stale settle never overwrites a newer reopen. A refused
    // settle also leaves the reopen and the snooze that came with it.
    const settledAt = Math.min(now, patch.settledAt);
    const reopenedAt = state?.reopenedAt;
    const stale =
      (activityAt !== null && activityAt > settledAt) || (reopenedAt !== undefined && reopenedAt > settledAt);
    if (stale) return hasValues(next) ? next : null;
    next.settledAt = settledAt;
    next.settledBy = "user";
    delete next.wokeAt;
  } else if (patch.settledAt === null) {
    delete next.settledAt;
    delete next.settledBy;
  }
  if (patch.reopenedAt !== undefined) {
    if (patch.reopenedAt === null) delete next.reopenedAt;
    else next.reopenedAt = Math.min(now, patch.reopenedAt);
  }
  if (patch.snoozed !== undefined) {
    if (patch.snoozed === null) delete next.snoozed;
    else {
      const at = Math.min(now, patch.snoozed.at);
      if (activityAt === null || activityAt <= at) next.snoozed = { at, until: patch.snoozed.until };
    }
  }
  return hasValues(next) ? next : null;
}
