import {
  CONVERSATION_PLAN_ITEM_TYPE,
  type ConversationMessage,
  latestTurnAnswer,
  PLAN_CONTINUATION_ITEM_TYPE,
} from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Cause, Effect, Schema } from "effect";
import { RequestTimeoutError } from "../agent-client";
import type { AgentStore } from "../agent-store";
import { agentForThread } from "../agent-tasks/thread-runtime";
import { sessionRunOn } from "../agent-threads/session-placement";
import { mergeConversationSnapshots } from "../conversation-snapshots";
import { causeHelpers, reportOriginalFailure } from "../effect-boundary";
import { LineTooLongError } from "../jsonl";
import type { DeliveryContext, MailboxStore } from "../mailbox-store";
import { providerSync } from "../provider-client-effects";
import {
  compactImportedProviderHistory,
  importProviderHistory,
  retiredSessionNeedsHistoryRead,
} from "../provider-history-import";
import { compactThreadEvents } from "../thread-event-compaction-run";
import type { ConversationRuntime } from "./conversation-runtime";
import { conversationContentSignature } from "./delivery-content";
import { markIncompleteMediaGeneration } from "./image-generation";
import type { MailboxSync } from "./mailbox-sync";
import type { PlanContinuation } from "./plan-continuation";
import type { ProviderRuntime } from "./provider-runtime";
import {
  AGENT_RESUME_MAX_ATTEMPTS,
  type AgentResume,
  type RestartEntry,
  type RestartThread,
  restartThreadKey,
} from "./restart-checkpoint";
import { answeredRequestId } from "./routine-quiet-runs";
import type { RunnerThread } from "./runner-handoff";
import { stopRunningSubagents } from "./subagent-updates";
import { isCodexMissingRollout, isCodexRolloutPending } from "./thread-items";
import type { ThreadLifecycle } from "./thread-lifecycle";

type UnresolvedDelivery = DeliveryContext["delivery"];

const logger = createPokebotsLogger("provider-history");
const eventLogger = createPokebotsLogger("thread-event-compaction");

export interface BootRecoveryHooks {
  /** The channel and messaging threads. A channel thread names its channel: its turns run in their own lane. */
  executionThreads?(): Array<{ id: string; threadId: string; channelId?: string }>;
  /** The threads of the agents' tasks. Each runs in its own lane, beside the agent's own chat. */
  taskThreads?(): Array<{ id: string; threadId: string }>;
  deliveryThreadId?(deliveryId: string): string | null;
  /** Tells the external conversation of a delivery that the recovery settled it. */
  deliverySettled?(deliveryId: string, terminal: "completed" | "failed" | "interrupted"): void;
  /** Whether this task is still open, so the note for a stopped teammate request can go to its thread. */
  taskOpen(taskId: string): boolean;
  postAgentTaskResult(delivery: DeliveryContext, text: string): void;
  /**
   * Whether this routine delivery can have ended quiet: a scheduled run, or a run of a deleted
   * routine, whose record is gone. A Test, script or webhook run cannot.
   */
  quietRoutineDelivery(deliveryId: string): boolean;
  /** Whether this routine delivery has a run record that can end quiet, as the turn completion asks. */
  quietRunDelivery(deliveryId: string): boolean;
  /** Whether this thread is a routine's side thread, where a turn can end quiet. */
  isRoutineThread(threadId: string): boolean;
  emitError(code: string, error: unknown, agentId?: string): void;
  /** Shows a failed turn of the agent's own chat in the sidebar and the runtime work. */
  turnFailed?(agentId: string, turnId: string): void;
  /**
   * Puts the task of a channel delivery back in the queue, so its delivery can continue it. True for a
   * delivery of no channel, and false when the task ended or changed.
   */
  requeueChannelWork?(deliveryId: string): boolean;
  /** Waits for the runner of this delivery, when its session runs on one: it left with the previous run. */
  expectRunner?(delivery: UnresolvedDelivery): void;
  /** Whether a turn of the agent's own chat that a provider exit cut may continue, as a plan does. */
  continuesAfterProviderExit?(agentId: string, turnId: string, deliveryIds: readonly string[]): boolean;
}

export interface BootRecoveryOptions {
  store: AgentStore;
  mailbox: MailboxStore;
  providers: ProviderRuntime;
  conversation: ConversationRuntime;
  mailboxSync: MailboxSync;
  threads: ThreadLifecycle;
  planContinuation: PlanContinuation;
  hooks: BootRecoveryHooks;
}

const noEntries: { entries: RestartEntry[]; abandoned: RestartEntry[] } = { entries: [], abandoned: [] };

/** The mailbox key of the continuation of one checkpoint entry, so it queues one time. */
const restartKey = (entryId: string) => `restart-continuation:${entryId}`;

/**
 * Restart recovery: settles what the previous process left mid-flight.
 *
 * - `recoverPersistedTurns` runs at startup before providers start: clears
 *   stale active turns, expires unanswered prompts, marks streaming messages
 *   interrupted.
 * - `reconcileUnresolvedDeliveries` runs once providers are ready: asks the
 *   provider what really happened to each orphaned delivery instead of
 *   assuming, and conservatively keeps `interrupted` on any doubt — never
 *   repeats uncertain side effects. A delivery is orphaned when the process
 *   that ran it is gone: the previous Pokebots run, or a provider CLI that
 *   exited. Any other unsettled delivery is a live turn of this run. A
 *   provider exit that cut the agent's text fails the delivery instead, so
 *   the chat says that the answer is not complete (#9729). After a restart
 *   into an update, the turns that it stopped continue instead: Pokebots
 *   stopped them on purpose, and a note tells the agent to check its work.
 * - `backfillProviderHistory` merges provider-side turns that happened while
 *   Pokebots was down into the persisted conversation. Then it compacts, in small
 *   transactions, the imported Codex and Claude items that a release before
 *   compaction kept in full.
 * - `compactThreadEvents` then removes, also in small transactions, the message
 *   copies that a replay does not need from the thread events of a release
 *   before #8166 and #8794.
 *
 * Reads the store/mailbox/provider and writes the database plus in-memory
 * snapshots; delivery to the renderer goes through `mailboxSync` and
 * `emitError`. Never imports the facade.
 */
export class BootRecovery {
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #providers: ProviderRuntime;
  readonly #conversation: ConversationRuntime;
  readonly #mailboxSync: MailboxSync;
  readonly #threads: ThreadLifecycle;
  readonly #planContinuation: PlanContinuation;
  readonly #hooks: BootRecoveryHooks;
  /**
   * Readiness also follows a provider restart, and startup readiness can come after the user's
   * first message has started on a provider that was ready sooner. Settling every unresolved
   * delivery then read a live turn as finished: its reply arrived in a chat that already showed
   * no active turn, and `markTerminal` cannot correct a terminal status.
   */
  /** The chats whose turns this start took over from `pokebots-runner`. */
  readonly #adoptedThreads = new Set<string>();
  readonly #orphanedDeliveryIds = new Set<string>();
  /** The orphaned deliveries that a restart into an update stopped, so each continues once. */
  readonly #restartedDeliveryIds = new Set<string>();
  /** The checkpoint of this start, and its entries whose continuation the database does not hold yet. */
  #resume: AgentResume | null = null;
  readonly #restartEntries = new Map<string, RestartEntry>();
  /**
   * Do not read again, after the provider restarts, a history that is too large or that the
   * process has no rollout for.
   */
  readonly #unreadableHistory = new Set<string>();
  /** The imported items of earlier releases are compacted once per process. */
  #historyCompacted = false;
  /** The old thread events are compacted once per process too. */
  #threadEventsCompacted = false;

  constructor(options: BootRecoveryOptions) {
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#providers = options.providers;
    this.#conversation = options.conversation;
    this.#mailboxSync = options.mailboxSync;
    this.#threads = options.threads;
    this.#planContinuation = options.planContinuation;
    this.#hooks = options.hooks;
  }

  private threads() {
    const agents = this.#store.list();
    return [
      ...agents,
      ...(this.#hooks.executionThreads?.() ?? []).flatMap((context) => {
        const agent = agents.find((item) => item.id === context.id);
        // A thread that is also the agent's own chat is in the list already.
        if (!agent || agent.threadId === context.threadId) return [];
        if (context.channelId) this.#conversation.registerChannelThread(agent.id, context.threadId, context.channelId);
        else this.#conversation.registerExecutionThread(agent.id, context.threadId);
        return [{ ...agent, threadId: context.threadId }];
      }),
      ...(this.#hooks.taskThreads?.() ?? []).flatMap((context) => {
        const agent = agents.find((item) => item.id === context.id);
        if (!agent || agent.threadId === context.threadId) return [];
        this.#conversation.registerTaskThread(agent.id, context.threadId);
        return [{ ...agent, threadId: context.threadId }];
      }),
    ];
  }

  /** A side task can use a different process from the agent's main chat. */
  orphanDeliveriesOf(owns: (delivery: UnresolvedDelivery) => boolean): void {
    for (const { delivery } of this.#mailbox.unresolvedDeliveries()) {
      if (owns(delivery)) this.#orphanedDeliveryIds.add(delivery.id);
    }
  }

  /**
   * The runner of these turns restarts into an update and comes back, so they continue as after a restart
   * of this process. A delivery with no turn is still starting, and its failed start puts it back.
   */
  continueDeliveriesOf(owns: (delivery: UnresolvedDelivery) => boolean): void {
    for (const { delivery } of this.#mailbox.unresolvedDeliveries()) {
      if (!delivery.turnId || !owns(delivery)) continue;
      this.#orphanedDeliveryIds.add(delivery.id);
      this.#restartedDeliveryIds.add(delivery.id);
    }
  }

  /**
   * The runner of these chats restarts into an update, so their background work stopped there. Each gets
   * one continuation, as from a checkpoint, with no file: this process still runs. Call it after
   * `continueDeliveriesOf`.
   */
  continueRunnerWork(threads: readonly RestartThread[]): void {
    const id = crypto.randomUUID();
    const at = new Date().toISOString();
    for (const thread of threads) {
      if (thread.stopped) {
        // A cut turn that the user stopped ends as usual.
        for (const deliveryId of thread.deliveryIds) this.#restartedDeliveryIds.delete(deliveryId);
        continue;
      }
      if (!thread.background && thread.work.length === 0) continue;
      const entry: RestartEntry = { ...thread, id: `${id}:${thread.threadId}`, at, attempts: 1 };
      this.#markStoppedByUpdate(entry);
      this.#restartEntries.set(entry.id, entry);
    }
  }

  readonly reconcileUnresolvedDeliveries = Effect.fn("BootRecovery.reconcileUnresolvedDeliveries")(function* (
    this: BootRecovery,
  ) {
    const unresolved = yield* recoveryStep(() => this.#mailbox.unresolvedDeliveries());
    // A delivery settled by another path never becomes unresolved again, so its mark goes too.
    const unresolvedIds = new Set(unresolved.map(({ delivery }) => delivery.id));
    for (const id of this.#orphanedDeliveryIds) {
      if (!unresolvedIds.has(id)) this.#orphanedDeliveryIds.delete(id);
    }
    for (const id of this.#restartedDeliveryIds) {
      if (!unresolvedIds.has(id)) this.#restartedDeliveryIds.delete(id);
    }
    // Each lane of an agent (its own chat, one task, or one channel) starts one turn at a time, so the
    // unconfirmed deliveries of a lane are one batch. The turn names only the first of them as its
    // client id, and the others ran in that same turn.
    const laneOf = (delivery: { id: string; recipientAgentId: string }) =>
      `${delivery.recipientAgentId}\u0000${this.#mailbox.laneIdForDelivery(delivery.id) ?? ""}`;
    const unconfirmedStarts = new Map<string, Set<string>>();
    for (const { delivery } of unresolved) {
      if (delivery.status !== "starting" || delivery.turnId) continue;
      const ids = unconfirmedStarts.get(laneOf(delivery)) ?? new Set<string>();
      unconfirmedStarts.set(laneOf(delivery), ids.add(delivery.id));
    }
    for (const { delivery } of unresolved) {
      if (!this.#orphanedDeliveryIds.delete(delivery.id)) continue;
      const restarted = this.#restartedDeliveryIds.delete(delivery.id);
      const batchIds = delivery.turnId ? null : (unconfirmedStarts.get(laneOf(delivery)) ?? null);
      // One delivery that cannot settle must not leave the others of this pass running (#2214).
      yield* (restarted ? this.#continueAfterRestart(delivery, batchIds) : Effect.succeed(false)).pipe(
        Effect.flatMap((continued) => (continued ? Effect.void : this.#reconcileOrphanedDelivery(delivery, batchIds))),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : reportOriginalFailure(cause, (failure) => {
                // Keep the mark, so the next provider readiness tries this delivery again.
                this.#orphanedDeliveryIds.add(delivery.id);
                if (restarted) this.#restartedDeliveryIds.add(delivery.id);
                this.#hooks.emitError("delivery_reconcile_failed", failure, delivery.recipientAgentId);
              }),
        ),
      );
    }
    yield* this.#continueRestartedWork();
  });

  /** Settles each checkpoint entry: its continuation is in the database, or it does not continue. */
  readonly #continueRestartedWork = Effect.fn("BootRecovery.continueRestartedWork")(function* (this: BootRecovery) {
    for (const entry of [...this.#restartEntries.values()]) {
      yield* this.#continueEntry(entry).pipe(
        Effect.flatMap((done) =>
          recoveryStep(() => {
            if (!done) return;
            this.#restartEntries.delete(entry.id);
            this.#resume?.settle([entry.id]);
          }),
        ),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : reportOriginalFailure(cause, (failure) =>
                this.#hooks.emitError("delivery_reconcile_failed", failure, entry.agentId),
              ),
        ),
      );
    }
  });

  /**
   * The background work of one chat whose turns had ended: the request that started it goes back to
   * the queue with a note, in the same session, as after a cut turn. False to try again later.
   */
  readonly #continueEntry = Effect.fn("BootRecovery.continueEntry")(function* (
    this: BootRecovery,
    entry: RestartEntry,
  ) {
    const key = restartKey(entry.id);
    const target = yield* recoveryStep(() => {
      if (this.#mailbox.restartContinued(key)) return true;
      for (const id of entry.deliveryIds) {
        const status = this.#mailbox.getDelivery(id)?.delivery.status;
        if ((status === "starting" || status === "running") && this.#restartedDeliveryIds.has(id)) return false;
        // Its cut turn continues or runs again, or it ended with no continuation.
        if (status !== undefined && status !== "completed") return true;
      }
      // A turn with no request, as one that the provider started itself, continues too.
      if (!entry.background && entry.work.length === 0 && !(entry.cut && entry.deliveryIds.length === 0)) return true;
      const agent = this.#store.list().find((candidate) => candidate.id === entry.agentId);
      if (!agent) return true;
      const threadAgent = agentForThread(this.#store.database, agent, entry.threadId);
      const session = this.#store.database.activeProviderSession(entry.threadId, entry.provider);
      // The providers of this computer say nothing about a session on a runner.
      const onRunner =
        sessionRunOn(this.#store.database, agent.id, entry.threadId === agent.threadId ? null : entry.threadId) !==
        null;
      const sessionGone =
        threadAgent.provider !== entry.provider ||
        !session ||
        (entry.sessionId !== null && session.externalSessionId !== entry.sessionId) ||
        (!onRunner && this.#providers.signInRequired(entry.provider));
      // A provider that is still starting can run it at its next readiness.
      if (!sessionGone && !onRunner && !this.#providers.clientForAgent(threadAgent)) return false;
      const turnIds = [entry.turnId, ...entry.work.map((item) => item.turnId)].filter((id) => id !== null);
      const delivery = sessionGone
        ? null
        : this.#mailbox.lastCompletedDelivery(
            agent.id,
            turnIds,
            (id) => (this.#hooks.deliveryThreadId?.(id) ?? agent.threadId) === entry.threadId,
          );
      if (!delivery || this.#hooks.requeueChannelWork?.(delivery.id) === false) {
        this.#showNotResumed(entry);
        return true;
      }
      // After a restart of this process, the continuation waits for the runner as a cut turn does.
      const request = onRunner ? this.#mailbox.getDelivery(delivery.id)?.delivery : undefined;
      if (request) this.#hooks.expectRunner?.(request);
      return { agent, ...delivery };
    });
    if (typeof target === "boolean") return target;
    yield* this.#mailbox
      .requeueForRestart(target.id, target.turnId, {
        key,
        work: entry.work,
        background: true,
        ...(entry.crashed ? { crashed: true } : {}),
      })
      .pipe(toBootRecoveryFailed);
    yield* recoveryStep(() => {
      const snapshot = structuredClone(this.#conversation.ensureSnapshot(target.agent.id, entry.threadId));
      this.#mailboxSync.syncDeliveryMessage(snapshot, target.id);
      const request = snapshot.messages.find((message) => message.id === target.id);
      snapshot.revision = this.#store.database.persistConversationChanges({
        agentId: target.agent.id,
        threadId: entry.threadId,
        activeTurnId: snapshot.activeTurnId,
        changedMessages: request ? [request] : [],
        eventType: "turn.continued-after-update",
        detail: { turnId: target.turnId },
      });
      this.#conversation.setSnapshot(target.agent.id, snapshot);
      this.#conversation.publishConversation(snapshot);
      this.#mailboxSync.emitQueue(target.agent.id);
    });
    return true;
  });

  /** A line in the chat: work that the update stopped does not continue by itself. */
  #showNotResumed(entry: Pick<RestartEntry, "id" | "agentId" | "threadId" | "turnId" | "crashed">): void {
    if (!this.#store.list().some((agent) => agent.id === entry.agentId)) return;
    const snapshot = structuredClone(this.#conversation.ensureSnapshot(entry.agentId, entry.threadId));
    const line: ConversationMessage = {
      id: `${entry.id}:not-resumed`,
      author: "system",
      source: "system",
      status: "completed",
      createdAt: new Date().toISOString(),
      itemType: PLAN_CONTINUATION_ITEM_TYPE,
      text: sourceText(entry.crashed ? "status.agent.crashWorkNotResumed" : "status.agent.updateWorkNotResumed"),
    };
    if (snapshot.messages.some((message) => message.id === line.id)) return;
    snapshot.messages.push(line);
    snapshot.revision = this.#store.database.persistConversationChanges({
      agentId: entry.agentId,
      threadId: entry.threadId,
      activeTurnId: snapshot.activeTurnId,
      changedMessages: [line],
      eventType: "turn.not-resumed-after-update",
      detail: { turnId: entry.turnId },
    });
    this.#conversation.setSnapshot(entry.agentId, snapshot);
    this.#conversation.publishConversation(snapshot);
  }

  /**
   * The turn of this delivery in the provider history. Null when the history does not have it, and
   * `unread` when there is no history to read, so nothing is known.
   */
  readonly #readDeliveryTurn = Effect.fn("BootRecovery.readDeliveryTurn")(function* (
    this: BootRecovery,
    delivery: UnresolvedDelivery,
    batchIds: ReadonlySet<string> | null,
  ) {
    const { agent, client, session } = yield* recoveryStep(() => {
      const stored = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
      const threadId = this.#hooks.deliveryThreadId?.(delivery.id) ?? stored?.threadId;
      // A side thread with its own provider is read through that provider.
      const agent = stored ? agentForThread(this.#store.database, stored, threadId ?? null) : undefined;
      const client = agent ? this.#providers.clientForAgent(agent) : null;
      const session = agent && threadId ? this.#store.database.activeProviderSession(threadId, agent.provider) : null;
      return { agent, client, session };
    });
    // With no session, no provider got the message.
    if (agent && !session) return null;
    if (!agent || !session || !client) return "unread" as const;
    const historyKey = `${session.provider}:${session.externalSessionId}`;
    if (this.#unreadableHistory.has(historyKey)) return "unread" as const;
    if (!client.readHistory) return "unread" as const;
    let recovered: { turnId: string; status?: string } | undefined;
    yield* client
      .readHistory(
        {
          threadId: session.externalSessionId,
          cwd: agent.workspacePath,
          items: delivery.turnId ? "none" : "full",
        },
        (fragment) =>
          providerSync(() => {
            const matches =
              fragment.turnId === delivery.turnId ||
              fragment.items.some(
                (item) =>
                  item.type === "userMessage" &&
                  !!item.clientId &&
                  (item.clientId === delivery.id || batchIds?.has(item.clientId) === true),
              );
            if (matches) {
              recovered =
                fragment.status === undefined
                  ? { turnId: fragment.turnId }
                  : { turnId: fragment.turnId, status: fragment.status };
            }
            return !matches;
          }),
      )
      .pipe(
        Effect.tapError((failure) =>
          Effect.sync(() => {
            if (unreadableHistory(failure)) this.#unreadableHistory.add(historyKey);
          }),
        ),
        toBootRecoveryFailed,
      );
    return recovered ? { id: recovered.turnId, status: recovered.status } : null;
  });

  /**
   * Continues a turn that a restart into an update stopped: its delivery goes back to its place in the
   * queue, and the drain starts it with a note. Returns false when it does not apply, so the delivery gets
   * the usual recovery. All deliveries of one turn come here and wait together.
   *
   * The history of a provider other than Codex reports each turn as completed, also one that the restart
   * cut, so only Codex can say that the turn ended. The note covers a turn that ended at the same moment.
   *
   * The chat shows nothing about the restart: the user has nothing to do, and the answer comes.
   */
  readonly #continueAfterRestart = Effect.fn("BootRecovery.continueAfterRestart")(function* (
    this: BootRecovery,
    delivery: UnresolvedDelivery,
    batchIds: ReadonlySet<string> | null,
  ) {
    const { agent, threadId, codex } = yield* recoveryStep(() => {
      const stored = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
      const threadId = this.#hooks.deliveryThreadId?.(delivery.id) ?? stored?.threadId ?? null;
      const agent = stored ? agentForThread(this.#store.database, stored, threadId) : undefined;
      return { agent: stored, threadId, codex: agent?.provider === "codex" };
    });
    if (!agent || !threadId || this.#mailbox.agentTaskStopRequested(delivery.id)) return false;
    let turnId = delivery.turnId;
    if (codex || !turnId) {
      const turn = yield* this.#readDeliveryTurn(delivery, batchIds).pipe(
        Effect.catch(() => Effect.succeed("unread" as const)),
      );
      if (codex && turn && turn !== "unread" && (turn.status === "completed" || turn.status === "failed")) return false;
      if (!turnId) {
        // The start was not confirmed, and no history tells whether the agent read the message.
        if (turn === "unread") return false;
        if (turn) {
          yield* this.#mailbox.markRunning(delivery.id, turn.id).pipe(toBootRecoveryFailed);
          turnId = turn.id;
        }
      }
    }
    if (this.#hooks.requeueChannelWork?.(delivery.id) === false) return false;
    if (!turnId) {
      // The message never reached the agent, so it starts as a new one.
      yield* this.#mailbox.requeueRefused(delivery.id).pipe(toBootRecoveryFailed);
      yield* recoveryStep(() => this.#mailboxSync.emitQueue(delivery.recipientAgentId));
      return true;
    }
    const entry = [...this.#restartEntries.values()].find((item) => item.deliveryIds.includes(delivery.id));
    yield* this.#mailbox
      .requeueForRestart(
        delivery.id,
        turnId,
        entry
          ? { key: restartKey(entry.id), work: entry.work, ...(entry.crashed ? { crashed: true as const } : {}) }
          : {},
      )
      .pipe(toBootRecoveryFailed);
    yield* recoveryStep(() => {
      const snapshot = structuredClone(this.#conversation.ensureSnapshot(agent.id, threadId));
      // Only a turn that a runner ran is still open here: a start of this process closed the others.
      const closed = this.#closedMessages(agent.id, threadId, turnId);
      replaceMessages(snapshot, closed);
      // The agent writes a cut answer again from its start, so the chat does not keep the first words of
      // it. In a channel, whose store keeps its own copy, that text becomes a step of the turn.
      const cut = cutAnswers(snapshot.messages.filter((message) => message.turnId === turnId));
      const inChannel = this.#conversation.channelForThread(threadId) !== null;
      const cutIds = inChannel ? [] : cut.map((message) => message.id);
      const steps = inChannel ? cut.map((message) => ({ ...message, itemType: "commentary" })) : [];
      replaceMessages(snapshot, steps);
      snapshot.messages = snapshot.messages.filter((message) => !cutIds.includes(message.id));
      snapshot.activeTurnId = null;
      this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.id);
      const request = snapshot.messages.find((message) => message.id === delivery.id);
      snapshot.revision = this.#store.database.persistConversationChanges({
        agentId: agent.id,
        threadId,
        activeTurnId: null,
        changedMessages: [
          ...closed.filter((message) => message.id !== request?.id && !cut.some(({ id }) => id === message.id)),
          ...steps,
          ...(request ? [request] : []),
        ],
        // Recorded as deleted, so a later import of the provider history does not bring the text back.
        deletedMessageIds: cutIds,
        eventType: "turn.continued-after-update",
        detail: { turnId },
      });
      for (const id of cutIds) this.#conversation.forgetDeletedMessage(agent.id, threadId, id, snapshot.revision);
      this.#conversation.setSnapshot(agent.id, snapshot);
      this.#conversation.publishConversation(snapshot);
      this.#mailboxSync.emitQueue(delivery.recipientAgentId);
    });
    return true;
  });

  /** Asks the provider how one orphaned delivery ended, then records that end. */
  readonly #reconcileOrphanedDelivery = Effect.fn("BootRecovery.reconcileOrphanedDelivery")(function* (
    this: BootRecovery,
    delivery: UnresolvedDelivery,
    batchIds: ReadonlySet<string> | null,
  ) {
    const interrupted = {
      terminal: "interrupted" as const,
      reason: "Pokebots restarted before this delivery reached a confirmed terminal state.",
    };
    const recovered = yield* this.#readDeliveryTurn(delivery, batchIds).pipe(
      Effect.flatMap((turn) =>
        Effect.gen({ self: this }, function* () {
          if (turn && turn !== "unread" && !delivery.turnId)
            yield* this.#mailbox.markRunning(delivery.id, turn.id).pipe(toBootRecoveryFailed);
          const status = turn && turn !== "unread" ? turn.status : undefined;
          if (status === "completed") return { terminal: "completed" as const, reason: null };
          if (status === "failed") return { terminal: "failed" as const, reason: "The recovered Codex turn failed." };
          return interrupted;
        }),
      ),
      Effect.catch(() => Effect.succeed(interrupted)),
    );
    const target = yield* recoveryStep(() => {
      const agent = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
      const threadId = this.#hooks.deliveryThreadId?.(delivery.id) ?? agent?.threadId;
      if (!agent || !threadId) return null;
      const recoveryTurnId =
        delivery.turnId ?? this.#store.database.readConversationRuntime(agent.id, threadId).activeTurnId;
      const streaming = this.#store.database
        .readConversationRecoveryMessages(agent.id, threadId, recoveryTurnId)
        .filter((message) => message.turnId === recoveryTurnId && message.status === "streaming");
      return { agent, threadId, turnId: recoveryTurnId, streaming };
    });
    // Only a provider that exited during this run leaves agent text streaming: a restart marks it
    // interrupted before this. The chat showed the first words of that text as a whole message, with
    // no error (#9729).
    const cut =
      recovered.terminal === "interrupted" &&
      target?.streaming.some((message) => message.author === "assistant" && message.text.trim() !== "") === true;
    const ownChat = cut && target !== null && target.threadId === target.agent.threadId ? target : null;
    // All deliveries of a cut turn end together, as at the end of a turn: only the first one that is
    // reconciled finds the agent's text streaming.
    const deliveryIds = yield* recoveryStep(() => {
      const ids = new Set([delivery.id]);
      if (!cut || !target?.turnId) return [...ids];
      for (const context of this.#mailbox.findDeliveriesByTurn(target.agent.id, target.turnId))
        ids.add(context.delivery.id);
      for (const id of batchIds ?? []) {
        const status = this.#mailbox.getDelivery(id)?.delivery.status;
        if (status === "starting" || status === "running") ids.add(id);
      }
      return [...ids];
    });
    // The agent's own chat continues once with a note, as a failed compaction does, with the checks of a
    // plan continuation: no Stop, no requested new chat, and no other message that waits, which would end
    // the continuation with no error. A second cut shows the error.
    const continuation = yield* recoveryStep(() => {
      if (!ownChat?.turnId || !this.#hooks.continuesAfterProviderExit?.(ownChat.agent.id, ownChat.turnId, deliveryIds))
        return null;
      const { messages } = this.#conversation.ensureSnapshot(ownChat.agent.id, ownChat.threadId);
      return this.#planContinuation.afterProviderExit({
        agentId: ownChat.agent.id,
        taskId: null,
        deliveryIds,
        plan: messages.find((message) => message.id === `${ownChat.turnId}:plan`)?.plan ?? null,
        earlierPlan:
          messages.findLast(
            (message) => message.itemType === CONVERSATION_PLAN_ITEM_TYPE && message.turnId !== ownChat.turnId,
          )?.plan ?? null,
      });
    });
    const { terminal, reason } =
      cut && !continuation
        ? { terminal: "failed" as const, reason: sourceText("error.agent.answerCutOff") }
        : recovered;
    // A teammate's result goes back to the queue once, so the agent that asked continues with it (#11857).
    const requeued = new Set<string>();
    for (const id of deliveryIds) {
      // The drain starts the continuation with these deliveries, as for a plan.
      if (continuation && ownChat?.turnId)
        yield* this.#mailbox.requeueForPlan(id, ownChat.turnId).pipe(toBootRecoveryFailed);
      else if (
        terminal === "interrupted" &&
        target !== null &&
        (yield* this.#mailbox.requeueResultAfterRestart(id).pipe(toBootRecoveryFailed))
      )
        requeued.add(id);
      // Any other delivery keeps the conservative result, also after a failed provider read; never replay
      // its side effects. A result has none of its own, and its new turn gets a note to check what ran.
      else yield* this.#mailbox.markTerminal(id, terminal, reason).pipe(toBootRecoveryFailed);
      // Settled with this one, so the next deliveries of this pass do not run a recovery of their own.
      if (id !== delivery.id) this.#orphanedDeliveryIds.delete(id);
    }
    // No turn sends a result for these requests now, so the agent that asked gets a note and does not
    // wait with no end (#11561). The drains after the recovery start it.
    if (!continuation) {
      for (const id of deliveryIds) {
        if (requeued.has(id)) continue;
        const context = this.#mailbox.getDelivery(id);
        if (context?.agentTaskRequest) {
          const text =
            this.#mailbox.agentTaskStopRequested(id) || terminal === "interrupted"
              ? sourceText("status.agent.agentTaskStopped")
              : terminal === "failed"
                ? sourceText("status.agent.agentTaskFailed")
                : (target &&
                    context.delivery.turnId &&
                    latestTurnAnswer(
                      this.#conversation.ensureSnapshot(target.agent.id, target.threadId).messages,
                      context.delivery.turnId,
                    )?.text) ||
                  sourceText("status.agent.agentTaskNoResult");
          this.#hooks.postAgentTaskResult(context, text);
          continue;
        }
        const requesterId = yield* this.#mailbox
          .answerFailedRequest(
            id,
            (taskId) => this.#hooks.taskOpen(taskId),
            (agentId) => this.#store.list().some((agent) => agent.id === agentId),
            true,
          )
          .pipe(
            Effect.catch((failure) =>
              Effect.sync(() => {
                this.#hooks.emitError("failed_request_answer_failed", failure.cause, delivery.recipientAgentId);
                return null;
              }),
            ),
          );
        if (requesterId) this.#mailboxSync.emitQueue(requesterId);
      }
    }
    // The agent's own chat shows the error above its composer and the failed turn, as other failed turns do.
    if (ownChat && !continuation) {
      this.#hooks.emitError("agent_error", reason, ownChat.agent.id);
      if (ownChat.turnId) this.#hooks.turnFailed?.(ownChat.agent.id, ownChat.turnId);
    }
    yield* recoveryStep(() => {
      if (target) {
        const { agent, threadId } = target;
        const changedMessages = target.streaming.map((message) => {
          const changed = structuredClone(message);
          changed.status = terminal;
          markIncompleteMediaGeneration(changed, terminal);
          return changed;
        });
        // No `turnId`, as the line of a plan continuation: it shows after the cut answer.
        const continuationLine: ConversationMessage | null = continuation
          ? {
              id: `${target.turnId}:plan-continuation`,
              author: "system",
              source: "system",
              status: "completed",
              createdAt: new Date().toISOString(),
              itemType: PLAN_CONTINUATION_ITEM_TYPE,
              text: sourceText("status.agent.providerExitContinues"),
            }
          : null;
        if (continuationLine) changedMessages.push(continuationLine);
        const revision = this.#store.database.persistConversationChanges({
          agentId: agent.id,
          threadId,
          activeTurnId: null,
          changedMessages,
          eventType: "turn.reconciled-after-restart",
          detail: { turnId: delivery.turnId, status: terminal },
        });
        const snapshot = structuredClone(this.#conversation.ensureSnapshot(agent.id, threadId));
        const changedById = new Map(changedMessages.map((message) => [message.id, message]));
        snapshot.messages = snapshot.messages.map((message) => changedById.get(message.id) ?? message);
        if (continuationLine) snapshot.messages.push(continuationLine);
        snapshot.activeTurnId = null;
        snapshot.revision = revision;
        // Clear the cached turn before queue listeners can read or change the agent.
        this.#conversation.setSnapshot(agent.id, snapshot);
        this.#conversation.publishConversation(snapshot);
      }
      this.#mailboxSync.emitQueue(delivery.recipientAgentId);
      if (!continuation)
        for (const id of deliveryIds) if (!requeued.has(id)) this.#hooks.deliverySettled?.(id, terminal);
    });
  });

  /** The messages of a turn that lost its process, as they end: no open question, text or subagent. */
  #closedMessages(agentId: string, threadId: string, turnId: string | null): ConversationMessage[] {
    return this.#store.database.readConversationRecoveryMessages(agentId, threadId, turnId).flatMap((message) => {
      const changed = structuredClone(message);
      if (changed.questionPrompt?.resolution === null) {
        changed.questionPrompt.resolution = { status: "expired" };
        // An ask_ui block is a question prompt; it freezes with its question.
        if (changed.uiBlock?.state.status === "pending") changed.uiBlock.state = { status: "expired" };
      }
      if (turnId && changed.turnId === turnId && changed.status === "streaming") {
        changed.status = "interrupted";
        markIncompleteMediaGeneration(changed, "interrupted");
      }
      // A background subagent ran in the provider process, which ended with the previous run.
      const stopped = stopRunningSubagents(changed.subagents, new Date().toISOString(), { background: true });
      return stopped || changed.questionPrompt?.resolution?.status === "expired" || changed.status === "interrupted"
        ? [changed]
        : [];
    });
  }

  /** `resume`: a restart into an update, or a crash, stopped the turns and background work, so they continue. */
  recoverPersistedTurns(resume?: AgentResume, adopted: readonly RunnerThread[] = []): void {
    // `pokebots-runner` still runs these turns, so they stay open and nothing continues them.
    for (const thread of adopted) this.#adoptedThreads.add(thread.publicThreadId);
    const adoptedTurns = new Set<string | null>(adopted.flatMap((thread) => thread.turnId ?? []));
    const unresolved = this.#mailbox
      .unresolvedDeliveries()
      .filter(({ delivery }) => !adoptedTurns.has(delivery.turnId));
    const restarted = resume ? this.#restartedEntries(resume, unresolved) : noEntries;
    const open = (entry: RestartEntry) => !this.#adoptedThreads.has(entry.threadId);
    const entries = restarted.entries.filter(open);
    const abandoned = restarted.abandoned.filter(open);
    for (const { delivery } of unresolved) {
      this.#orphanedDeliveryIds.add(delivery.id);
      if (!entries.some((entry) => !entry.stopped && entry.deliveryIds.includes(delivery.id))) continue;
      this.#restartedDeliveryIds.add(delivery.id);
      this.#hooks.expectRunner?.(delivery);
    }
    const runningTurns = this.#store.database.readRunningTurnIds();
    const openItems = this.#store.database.readThreadsWithOpenItems();
    for (const agent of this.threads()) {
      if (!agent.threadId || this.#adoptedThreads.has(agent.threadId)) continue;
      const turnId = this.#store.database.readActiveTurnId(agent.id, agent.threadId);
      const stoppedEntry = entries.find((entry) => entry.agentId === agent.id && entry.threadId === agent.threadId);
      if (turnId && stoppedEntry?.turnId === turnId) stoppedEntry.cut = true;
      // A running turn that is not the thread's active turn has no writer left, and no turn of
      // this process runs yet, so the recovery write below closes it too (#2214).
      const staleTurns = (runningTurns.get(agent.threadId) ?? []).filter((candidate) => candidate !== turnId);
      const changedMessages =
        turnId !== null || openItems.has(agent.threadId) ? this.#closedMessages(agent.id, agent.threadId, turnId) : [];
      const changed = turnId !== null || changedMessages.length > 0 || staleTurns.length > 0;
      if (!changed) continue;
      const revision = this.#store.database.persistConversationChanges({
        agentId: agent.id,
        threadId: agent.threadId,
        activeTurnId: null,
        changedMessages,
        eventType: "turn.interrupted-by-restart",
        detail: { turnId },
      });
      const snapshot = structuredClone(this.#conversation.ensureSnapshot(agent.id, agent.threadId));
      replaceMessages(snapshot, changedMessages);
      snapshot.activeTurnId = null;
      snapshot.revision = revision;
      this.#conversation.setSnapshot(agent.id, snapshot);
      // A late provider turn can have neither a checkpoint entry nor an unresolved request.
      // Report it once. An older completed request in the same chat may be unrelated.
      if (turnId && resume?.fresh && !stoppedEntry && !abandoned.some((entry) => entry.threadId === agent.threadId)) {
        this.#showNotResumed({
          id: `${resume.checkpointId}:${agent.threadId}`,
          agentId: agent.id,
          threadId: agent.threadId,
          turnId,
          ...(resume.crashed ? { crashed: true as const } : {}),
        });
      }
    }
    if (!resume) return;
    this.#resume = resume;
    this.#restartEntries.clear();
    for (const entry of entries) {
      if (entry.stopped) continue;
      this.#markStoppedByUpdate(entry);
      this.#restartEntries.set(entry.id, entry);
    }
    // Stored before a provider starts, so a crash from here on reads the same entries again.
    resume.save([...this.#restartEntries.values()]);
    for (const entry of abandoned) this.#showNotResumed(entry);
  }

  /**
   * The checkpoint entries of this start. A first read also takes each turn that is open now: the
   * restart stopped it, also one that began after the checkpoint, and a mark of an older app has no
   * entries at all. A later read takes only what is listed, so a turn that a crash cut stays cut.
   */
  #restartedEntries(
    resume: AgentResume,
    unresolved: readonly DeliveryContext[],
  ): { entries: RestartEntry[]; abandoned: RestartEntry[] } {
    // A copy: this changes the entries before they are stored.
    const byThread = new Map(
      structuredClone(resume.entries).map((entry): [string, RestartEntry] => [restartThreadKey(entry), entry]),
    );
    if (resume.fresh)
      for (const { delivery } of unresolved) {
        const stored = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
        const threadId = this.#hooks.deliveryThreadId?.(delivery.id) ?? stored?.threadId;
        if (!stored || !threadId) continue;
        const key = restartThreadKey({ agentId: stored.id, threadId });
        const provider = agentForThread(this.#store.database, stored, threadId).provider;
        const entry = byThread.get(key) ?? {
          id: `${resume.checkpointId}:${threadId}`,
          at: resume.at,
          attempts: resume.attempts,
          agentId: stored.id,
          threadId,
          provider,
          sessionId: this.#store.database.activeProviderSession(threadId, provider)?.externalSessionId ?? null,
          turnId: delivery.turnId,
          deliveryIds: [],
          work: [],
          ...(resume.crashed ? { crashed: true as const } : {}),
        };
        if (!entry.deliveryIds.includes(delivery.id)) entry.deliveryIds.push(delivery.id);
        byThread.set(key, entry);
      }
    const exhausted = (entry: RestartEntry) => resume.exhausted || entry.attempts > AGENT_RESUME_MAX_ATTEMPTS;
    const all = [...byThread.values()];
    return {
      entries: all.filter((entry) => !exhausted(entry)),
      abandoned: all.filter((entry) => !entry.stopped && exhausted(entry)),
    };
  }

  /** The cards of the subagents that the restart stopped say so, and drop those that ended before it. */
  #markStoppedByUpdate(entry: RestartEntry): void {
    const turnIds = [...new Set(entry.work.flatMap((item) => (item.turnId ? [item.turnId] : [])))];
    if (turnIds.length === 0) return;
    const ended = new Set<string>();
    const changed = this.#store.database
      .readConversationMessages(
        entry.agentId,
        entry.threadId,
        turnIds.map((turnId) => `${turnId}:subagents`),
      )
      .flatMap((message) => {
        const next = structuredClone(message);
        let edited = false;
        for (const subagent of next.subagents ?? []) {
          const item = entry.work.find((work) => work.toolUseId === subagent.id || work.taskId === subagent.id);
          if (!item) continue;
          if (subagent.status === "completed" || subagent.status === "failed") {
            ended.add(item.taskId);
            continue;
          }
          subagent.status = "stopped";
          subagent.endedAt ??= new Date().toISOString();
          if (!entry.crashed) subagent.error = sourceText("error.agent.subagentStoppedByUpdate");
          edited = true;
        }
        return edited ? [next] : [];
      });
    if (ended.size > 0) {
      entry.work = entry.work.filter((item) => !ended.has(item.taskId));
      if (entry.work.length === 0) delete entry.background;
    }
    if (changed.length === 0) return;
    const snapshot = structuredClone(this.#conversation.ensureSnapshot(entry.agentId, entry.threadId));
    replaceMessages(snapshot, changed);
    snapshot.revision = this.#store.database.persistConversationChanges({
      agentId: entry.agentId,
      threadId: entry.threadId,
      activeTurnId: snapshot.activeTurnId,
      changedMessages: changed,
      eventType: "turn.interrupted-by-restart",
      detail: { turnId: entry.turnId },
    });
    this.#conversation.setSnapshot(entry.agentId, snapshot);
  }

  readonly backfillProviderHistory = Effect.fn("BootRecovery.backfillProviderHistory")(function* (this: BootRecovery) {
    for (const agent of yield* recoveryStep(() => this.threads())) {
      const publicThreadId = agent.threadId;
      // An import would add the items of an adopted turn a second time.
      if (!publicThreadId || this.#adoptedThreads.has(publicThreadId)) continue;
      // Inactive sessions still own history after an upgrade or provider switch. A session that
      // was retired before its last complete import has no new turns, so it is not read again.
      const active = this.#store.database.activeProviderSession(publicThreadId, agent.provider);
      for (const session of this.#store.database.listProviderSessions(publicThreadId)) {
        if (
          session.state === "inactive" &&
          !retiredSessionNeedsHistoryRead(this.#store.database.providerHistoryImport(session.id), session.updatedAt)
        )
          continue;
        // The active session is in the folder of the agent's provider account. An account change
        // retires the sessions, so a retired one can be in the folder of an earlier account.
        const client =
          session.externalSessionId === active?.externalSessionId
            ? this.#providers.historyClientForAgent(agent)
            : this.#providers.clientFor(session.provider);
        if (!client) continue;
        const historyKey = `${session.provider}:${session.externalSessionId}`;
        if (this.#unreadableHistory.has(historyKey)) continue;
        yield* Effect.gen({ self: this }, function* () {
          // The full parameters for the session the agent still runs on, and the id alone for the
          // retired ones: a client that loads a session to read it must not reopen a session that
          // was deliberately replaced.
          const params =
            session.externalSessionId === active?.externalSessionId
              ? yield* this.#threads.threadParams(agent, client, session.externalSessionId).pipe(toBootRecoveryFailed)
              : { threadId: session.externalSessionId };
          if (!client.readHistory) return;
          yield* importProviderHistory({
            database: this.#store.database,
            readHistory: client.readHistory.bind(client),
            sessionId: session.id,
            provider: session.provider,
            externalSessionId: session.externalSessionId,
            agentId: agent.id,
            publicThreadId,
            cwd: typeof params.cwd === "string" ? params.cwd : agent.workspacePath,
            findDelivery: (deliveryId) => this.#mailbox.deliveryForProviderMessage(agent.id, deliveryId),
            findMessageDelivery: (messageId) => this.#mailbox.deliveryForMessage(messageId, agent.id),
            quietRoutineDelivery: (deliveryId) => this.#hooks.quietRoutineDelivery(deliveryId),
            quietTeammateThread:
              !this.#conversation.isExecutionThread(publicThreadId) || this.#hooks.isRoutineThread(publicThreadId),
            continuesQuietRun: (delivery) => {
              const requestId = answeredRequestId(delivery);
              const run = requestId ? this.#mailbox.routineDeliveryOfRequest(agent.id, requestId) : null;
              return run !== null && this.#hooks.quietRunDelivery(run.delivery.id);
            },
            requestAnswered: (deliveryId) =>
              this.#mailbox.hasOwnReplyFrom(deliveryId) || this.#mailbox.hasSentResultFor(deliveryId),
          }).pipe(toBootRecoveryFailed);
          yield* recoveryStep(() => this.#refreshBackfilledConversation(agent.id, publicThreadId));
        }).pipe(
          Effect.catch((failure) =>
            Effect.sync(() => {
              if (unreadableHistory(failure)) this.#unreadableHistory.add(historyKey);
              try {
                this.#refreshBackfilledConversation(agent.id, publicThreadId);
              } catch (refreshFailure) {
                this.#hooks.emitError("provider_history_backfill_pending", refreshFailure, agent.id);
              }
              // A provider that did not answer in time, such as Pi on a long chat (#11859), loses
              // nothing: the chat comes from the database, and the import is not complete, so the
              // next start reads it again. The user cannot act on it, so only the log keeps it.
              if (containsCause(failure, (cause) => cause instanceof RequestTimeoutError)) {
                logger.warn("A provider history read timed out.", { provider: session.provider, agentId: agent.id });
                return;
              }
              // No rollout, or none saved yet, means no history to import, so it is not an error to show.
              if (!containsCause(failure, (cause) => isCodexMissingRollout(cause) || isCodexRolloutPending(cause)))
                this.#hooks.emitError("provider_history_backfill_pending", failure.cause, agent.id);
            }),
          ),
        );
      }
    }
    if (this.#historyCompacted) return;
    this.#historyCompacted = true;
    yield* compactImportedProviderHistory(this.#store.database).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result.rows > 0) logger.info("Compacted imported provider history.", toLogValue(result));
        }),
      ),
      // The next start tries again; a failure here loses no data.
      Effect.catch((failure) =>
        Effect.sync(() => {
          this.#historyCompacted = false;
          logger.warn("Could not compact imported provider history.", toLogValue(failure.cause));
        }),
      ),
    );
  });

  readonly compactThreadEvents = Effect.fn("BootRecovery.compactThreadEvents")(function* (this: BootRecovery) {
    if (this.#threadEventsCompacted) return;
    this.#threadEventsCompacted = true;
    yield* compactThreadEvents(this.#store.database).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          // Counts, sizes and error names only: an event payload holds message text.
          if (result.rewritten > 0 || Object.keys(result.failedThreads).length > 0)
            eventLogger.info("Compacted old thread events.", toLogValue(result));
        }),
      ),
      // The next start tries again; a failure here loses no data.
      Effect.catch((failure) =>
        Effect.sync(() => {
          this.#threadEventsCompacted = false;
          const cause = failure.cause;
          eventLogger.warn("Could not compact old thread events.", {
            name: cause instanceof Error ? cause.name : typeof cause,
          });
        }),
      ),
    );
  });

  #refreshBackfilledConversation(agentId: string, threadId: string): void {
    const page = this.#store.database.readConversationPage(agentId, threadId, { type: "latest" }, 100);
    const persisted = {
      agentId: page.agentId,
      threadId: page.threadId,
      activeTurnId: page.activeTurnId,
      revision: page.revision,
      messages: page.messages,
    };
    const live = this.#conversation.loadedSnapshot(agentId);
    const next = live?.activeTurnId ? mergeConversationSnapshots(persisted, live) : persisted;
    const previousSignature = live ? conversationContentSignature(live) : null;
    this.#conversation.setSnapshot(agentId, next);
    const published = this.#conversation.loadedSnapshot(agentId) ?? next;
    const signature = conversationContentSignature(published);
    if (!live || signature !== previousSignature) this.#conversation.publishConversation(published, signature);
  }
}

/**
 * The answers that a stopped turn did not finish. An ACP agent reports its text as complete when its
 * process stops, so the status does not tell: an answer with no step after it counts too.
 */
function cutAnswers(turnMessages: readonly ConversationMessage[]): ConversationMessage[] {
  const last = turnMessages.findLast(
    (message) => message.author !== "user" && message.itemType !== CONVERSATION_PLAN_ITEM_TYPE,
  );
  return turnMessages.filter(
    (message) =>
      isPlainAnswer(message) &&
      (message.id === last?.id || message.status === "interrupted" || message.status === "streaming"),
  );
}

function isPlainAnswer(message: ConversationMessage): boolean {
  return (
    message.author === "assistant" &&
    (!message.itemType || message.itemType === "agentMessage" || message.itemType === "final_answer") &&
    !message.questionPrompt &&
    !message.uiBlock &&
    !message.attachments?.length
  );
}

function replaceMessages(snapshot: { messages: ConversationMessage[] }, changed: readonly ConversationMessage[]): void {
  const changedById = new Map(changed.map((message) => [message.id, message]));
  snapshot.messages = snapshot.messages.map((message) => changedById.get(message.id) ?? message);
}

class BootRecoveryFailed extends Schema.TaggedError<BootRecoveryFailed>()("BootRecoveryFailed", {
  cause: Schema.Defect(),
}) {}

const { sync: recoveryStep, rewrap: toBootRecoveryFailed } = causeHelpers(BootRecoveryFailed);

function unreadableHistory(failure: unknown): boolean {
  return containsCause(failure, (cause) => cause instanceof LineTooLongError || isCodexMissingRollout(cause));
}

function containsCause(value: unknown, matches: (cause: unknown) => boolean): boolean {
  const seen = new Set<unknown>();
  let current = value;
  while (current && (typeof current === "object" || typeof current === "function") && !seen.has(current)) {
    seen.add(current);
    if (matches(current)) return true;
    current = "cause" in current && typeof current === "object" ? current.cause : undefined;
  }
  return false;
}
