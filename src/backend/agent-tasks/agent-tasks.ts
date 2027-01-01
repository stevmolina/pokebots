import { createHash } from "node:crypto";
import { agentProviderDescriptor } from "@pokebots/contracts/agent-providers";
import { expandAttachmentReferences } from "@pokebots/contracts/attachment-references";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_EXCHANGE_ITEM_TYPE,
  AGENT_PROVIDERS,
  AGENT_REASONING_EFFORTS,
  AGENT_TASK_QUEUED_PREVIEW,
  type AgentAccessLevel,
  type AgentEvent,
  type AgentSummary,
  type AgentTask,
  type AgentTaskActivity,
  type AgentTaskBranch,
  type AgentTaskHold,
  type AgentTaskParent,
  type AgentTaskRuntime,
  type AgentTasksSnapshot,
  type AttachmentSummary,
  agentAccessRank,
  agentComputerUseEnabled,
  agentTaskLimit,
  type BranchAgentTaskInput,
  CODING_SENDER_ID,
  type ConversationMessage,
  type ConversationSnapshot,
  isAgentTaskActivity,
  type QueuedMessageReceipt,
  workspaceAccessEnforced,
} from "@pokebots/contracts/ipc";
import { labelScreenQuotes } from "@pokebots/contracts/screen-context";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Deferred, Effect, Result, Schema, Semaphore } from "effect";
import { z } from "zod";
import { isAutomaticSender } from "../agent/automatic-senders";
import type { ConversationRuntime } from "../agent/conversation-runtime";
import type { TaskLanes } from "../agent/drain-scheduler";
import { type PokebotsToolResponse, pokebotsToolFailure, pokebotsToolResult } from "../agent/routine-tools";
import {
  type AgentThreadLink,
  type AgentThreadOrigin,
  type AgentThreadParent,
  type AgentThreadRecord,
  type AgentThreadStore,
  copyBranchMessages,
  type ThreadListPosition,
} from "../agent-threads/agent-thread-store";
import { isOwnerThread, newThreadId } from "../agent-threads/owner-thread";
import { deliverySender } from "../conversation-snapshots";
import {
  AGENT_TASK_START_KEY_PREFIX,
  type AgentTaskRequest,
  type DeliveryContext,
  interruptedByRestart,
  launchResultId,
  type MailboxStore,
} from "../mailbox-store";
import type { DynamicToolCallParams } from "../protocol";
import { readSharedRoomLaunchMark } from "../shared-room-proposals";
import { storedSync } from "../stored-state-effects";
import type { CodingJobs, ScopedCodingComputer } from "./coding-jobs";
import {
  REMOTE_CODING_BRIEF_HEADER,
  RUN_CODING_TASK_TOOL,
  remoteCodingBrief,
  runCodingTaskToolSchema,
} from "./remote-coding-task";
import { taskTitle } from "./task-title";
import type { PullRequestTextOptions } from "./thread-pull-requests";

const logger = createPokebotsLogger("agent-tasks");

/**
 * The most unfinished tasks that an agent can have when it starts one more itself. A finished task does
 * not count. The user can have up to `INPUT_LIMITS.agentTasks` open tasks.
 */
const AGENT_STARTED_UNFINISHED_TASKS = 8;

/**
 * The finished tasks that the agent started and that stay open when it starts one more. The older ones
 * are archived, so a routine that starts a task each run does not fill the task list.
 */
const AGENT_STARTED_FINISHED_KEPT = 8;

export const START_TASK_TOOL = "start_task";
export const START_AGENT_TASK_TOOL = "start_agent_task";
export const WORKER_TAKEOVER_TOOL = "worker_takeover";
export const STOP_AGENT_TASK_TOOL = "stop_agent_task";

const identifier = z.string().trim().min(1).max(INPUT_LIMITS.identifier);

const threadOptions = {
  machine: identifier
    .optional()
    .describe(
      'Leave out: Pokebots chooses the machine (Auto). Name one only when the work needs its files, programs or sign-ins: "home" (the only machine with your workspace files) or a server\'s name, such as OVH. All are equal choices.',
    ),
  provider: z.enum(AGENT_PROVIDERS).optional(),
  model: z.string().trim().min(1).max(INPUT_LIMITS.modelName).optional(),
  reasoningEffort: z.enum(AGENT_REASONING_EFFORTS).optional(),
};

export const startTaskToolSchema = z.strictObject({
  ...threadOptions,
  title: z.string().trim().min(1).max(INPUT_LIMITS.agentTaskTitle),
  brief: z.string().trim().min(1).max(INPUT_LIMITS.messageText),
});

export const startAgentTaskToolSchema = z.strictObject({
  ...threadOptions,
  brief: startTaskToolSchema.shape.brief,
  agentId: identifier.optional(),
});

export const workerTakeoverToolSchema = z.strictObject({
  threadId: identifier,
  withdraw: z.strictObject({ handle: z.uuid(), alternateCompletionVerified: z.literal(true) }).optional(),
});

export const stopAgentTaskToolSchema = z.strictObject({ threadId: identifier });

type BackgroundWorkCheck = (task: AgentThreadRecord) => boolean;

export interface AgentTasksHooks {
  emit(event: AgentEvent): void;
  /** The agent, for its provider and its task limit. */
  agent(agentId: string): AgentSummary | undefined;
  personAgentLevel?(personId: string, agentId: string): AgentAccessLevel;
  autoApproves?(agentId: string): boolean;
  /** The task limit of an agent that has no limit of its own on this host. */
  defaultTaskLimit(): number;
  resolveRuntime?(agent: AgentSummary, input: Partial<AgentTaskRuntime>): Effect.Effect<AgentTaskRuntime, string>;
  applyRuntime?(task: AgentThreadRecord, runtime: AgentTaskRuntime): Effect.Effect<void, string>;
  /** Puts a new thread on the machine that the tool call named. Without this hook, no machine can be named. */
  applyMachine?(task: AgentThreadRecord, machine: string): Effect.Effect<void, string>;
  /** Why the drain holds the next message of this task, as the drain names it, or null. Read late. */
  hold(agentId: string, taskId: string): string | null;
  /** A message is queued in a task: the queue and the drain take it. */
  queued(agentId: string): void;
  /** The stored active turn of a thread, also when its conversation is not loaded. */
  turnActive(agentId: string, threadId: string): boolean;
  /** Pokebots archived finished tasks of one agent: their memory reviews start, and a waiting task lane can start. */
  archived(agentId: string, tasks: readonly AgentThreadRecord[]): Effect.Effect<void>;
  /**
   * Runs `archived` follow-up after a capacity check without holding up thread creation.
   */
  archivedInBackground?(agentId: string, tasks: readonly AgentThreadRecord[]): void;
  /** Whether a question, an approval or a browser takeover waits for a person in this thread. */
  waitsForPerson?(agentId: string, threadId: string): boolean;
  /** Whether this thread is still needed by the user or a scheduled routine. */
  neededForUserOrRoutine?(task: AgentThreadRecord): boolean;
  /** Starts a check for tracked work. Use it only within one synchronous scan. */
  backgroundWorkCheck?(): BackgroundWorkCheck;
  /** Queries the live provider session for work that may have outlasted its turn. */
  backgroundWorkRunning?(threadId: string): Effect.Effect<boolean>;
  /** A side thread updated the agent's last-used timestamp, so agent lists should refresh. */
  agentActivityChanged?(agentId: string): void;
  appendLaunchResult?(agentId: string, request: AgentTaskRequest, result: ConversationMessage, wake: boolean): void;
  /** Whether this conversation of the agent stores the message. */
  showsMessage?(agentId: string, threadId: string, messageId: string): boolean;
  /**
   * The settle state of each person on a host that settles side threads instead of archiving them
   * (`thread-settlement-archived-v1`), or null. Read late: the host connects it after the service starts.
   */
  threadSettlement?(): AgentThreadSettlement | null;
}

/** Why the host settles a side thread by itself: the idle time, or its linked pull requests merged. */
export type AgentThreadSettleReason = "idle" | "merged";

/**
 * The settle state that the host keeps for each person (`thread-settlement-archived-v1`). On such a
 * host nothing archives a side thread by itself: the host settles it, and a settled thread does not
 * count toward the open thread limit.
 */
export interface AgentThreadSettlement {
  /** Whether a person settled the side thread. Then it does not count toward the open thread limit. */
  settled(agentId: string, taskId: string): boolean;
  /** Whether the automatic settle would settle the side thread for a person who did not settle it yet. */
  pending(task: AgentThreadRecord): boolean;
  /** Settles side threads for each person who uses them. Answers the task ids that it settled for a person. */
  settle(
    entries: readonly { task: AgentThreadRecord; reason: AgentThreadSettleReason }[],
  ): Effect.Effect<ReadonlySet<string>>;
}

/** Where `start_task` was called, as the tool router knows it. */
export interface AgentTaskCaller {
  agentId: string;
  /** The conversation that starts the task. */
  threadId?: string;
  computer?: () => ScopedCodingComputer | undefined;
  requesterIds?: () => string[];
  fromExternalChat?: () => boolean;
  /** A channel, messaging or task turn: only the agent's own chat starts a task. */
  inExecutionThread: boolean;
}

/** Why a branch was not made. The cause holds the localized message for the person. */
export class AgentTaskBranchFailed extends Schema.TaggedError<AgentTaskBranchFailed>()("AgentTaskBranchFailed", {
  reason: Schema.Literals(["source-not-found", "source-busy", "message-not-found", "thread-limit", "storage"]),
  cause: Schema.Defect(),
}) {}

type BranchFailure = AgentTaskBranchFailed["reason"];

/** The agent has the most open threads that it can have. The message tells the person what to do. */
export class AgentThreadLimitError extends Error {
  constructor() {
    super(sourceText("error.backend.threadOpenLimitReached", { count: INPUT_LIMITS.agentTasks }));
  }
}

function branchStep<A>(reason: BranchFailure, run: () => A): Effect.Effect<A, AgentTaskBranchFailed> {
  return Effect.try({ try: run, catch: (cause) => new AgentTaskBranchFailed({ reason, cause }) });
}

export interface AgentTasksOptions {
  store: AgentThreadStore;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
  hooks: AgentTasksHooks;
  codingJobs?: CodingJobs;
}

/**
 * Owns the tasks of each agent: conversations with their own thread and provider session that run
 * beside the agent's own chat. It gives the drain one lane per open task, keeps the events of task
 * threads out of the agent's own chat, and builds the task list that the Tasks tab of the side panel shows.
 *
 * It never imports the agent service facade.
 */
export class AgentTasks implements TaskLanes {
  /** The last check of the plan of each side thread, by thread id, for `unfinishedPlans`. */
  readonly #planChecks = new Map<string, { updatedAt: string; open: boolean }>();
  readonly #codingJobs: CodingJobs | undefined;
  readonly #store: AgentThreadStore;
  readonly #mailbox: MailboxStore;
  readonly #conversation: ConversationRuntime;
  readonly #hooks: AgentTasksHooks;
  /** The last progress line of each running task turn, by task id. */
  readonly #progress = new Map<string, { turnId: string; detail: string | null; activity: AgentTaskActivity }>();
  /** The last turn of each task that the user stopped, by task id. */
  readonly #stoppedTurns = new Map<string, string>();
  /** Who waits for the running turn of a task to end, by task id. */
  readonly #turnEndWaiters = new Map<string, Set<Deferred.Deferred<void>>>();
  /** One branch is made at a time, so a retry that arrives during the first call finds its branch. */
  readonly #branches = Semaphore.makeUnsafe(1);
  /** One `start_task` call runs at a time, so parallel calls in one turn cannot pass the task limits. */
  readonly #starts = Semaphore.makeUnsafe(1);
  /** Keep the capacity check and the creation or restore together across provider queries. */
  readonly #admissions = Semaphore.makeUnsafe(1);

  constructor(options: AgentTasksOptions) {
    this.#codingJobs = options.codingJobs;
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#conversation = options.conversation;
    this.#hooks = options.hooks;
  }

  threadId(taskId: string): string | null {
    const task = this.#store.task(taskId);
    return task && task.closedAt === null ? task.threadId : null;
  }

  openTaskIds(agentId: string): readonly string[] {
    return this.#store.openTaskIds(agentId);
  }

  pendingRuntimeTaskIds(agentId: string): readonly string[] {
    return this.#store.openTaskIds(agentId, true);
  }

  /** The archived side threads of this agent, with the time of each archive. It builds no task view. */
  archivedTasks(agentId: string): Array<{ taskId: string; archivedAt: string }> {
    return this.#store.archivedTasks(agentId);
  }

  /**
   * Read open threads for one synchronous settlement pass. The mailbox covers all agents. Only
   * threads with an active delivery can have queued messages or a turn starting in the mailbox.
   * Include threads beyond the task list limit so they keep their settlement state.
   */
  openTaskReader(): (agentId: string) => AgentTask[] {
    const awaited = this.#mailbox.awaitedThreadRequests();
    const busy = this.#mailbox.busyTaskIds();
    return (agentId) =>
      this.#store
        .openTaskIds(agentId)
        .flatMap((taskId) => this.#store.task(taskId) ?? [])
        .map((task) => this.#publicTask(task, awaited, busy.has(task.taskId)));
  }

  /** One open side thread of this agent. */
  openTask(agentId: string, taskId: string): AgentTask | null {
    const task = this.#store.task(taskId);
    return task?.agentId === agentId && task.closedAt === null ? this.#publicTask(task) : null;
  }

  /** The threads that a running worker of this agent works for. It reads only the threads with a message that runs. */
  parentsOfRunningWorkers(agentId: string): Set<string> {
    const busy = this.#mailbox.busyTaskIds();
    if (busy.size === 0) return busy;
    return new Set(
      this.#store.openTaskIds(agentId).flatMap((taskId) => {
        const worker = busy.has(taskId) ? this.openTask(agentId, taskId)?.worker : null;
        return worker ? [worker.parentThreadId] : [];
      }),
    );
  }

  /** The end of a thread, as `settlementThread` reads it, without its times. */
  lastReply(threadId: string) {
    return this.#store.lastReply(threadId);
  }

  /** Every task thread of this agent, open or closed. */
  taskThreadIds(agentId: string): string[] {
    return this.#store.taskIdsForAgent(agentId).flatMap((taskId) => {
      const task = this.#store.task(taskId);
      return task ? [task.threadId] : [];
    });
  }

  limit(agentId: string): number {
    const agent = this.#hooks.agent(agentId);
    return agent ? agentTaskLimit(agent, this.#hooks.defaultTaskLimit()) : 1;
  }

  /** Whether the agent's provider runs one turn at a time, across its own chat and its tasks. */
  oneTurnAtATime(agentId: string): boolean {
    const agent = this.#hooks.agent(agentId);
    return agent !== undefined && !agentProviderDescriptor(agent.provider).concurrentTurns;
  }

  /** The error of a task turn, redacted by the caller. The panel shows it until the next turn starts. */
  failed(taskId: string, message: string): void {
    const task = this.#store.task(taskId);
    if (!task) return;
    this.#store.setError(taskId, message.slice(0, INPUT_LIMITS.agentTaskError));
    this.changed(task.agentId);
  }

  /**
   * A message of the task did not start, so no turn ends to record it. The thread shows the reason as
   * for a failed turn: without it, the chat shows the message and nothing else.
   */
  startFailed(taskId: string, message: string): void {
    const task = this.#store.task(taskId);
    if (!task) return;
    this.#store.setOutcome(taskId, "failed");
    this.failed(taskId, message);
    this.#hooks.agentActivityChanged?.(task.agentId);
  }

  /** Latest open side-thread activity time per agent id. */
  latestUpdatedAtByAgent(): Map<string, string> {
    return this.#store.latestUpdatedAtByAgent();
  }

  /**
   * Open side threads that are not routine runs, newest first. `list_agents` and `read_agent`
   * return this so another session can be named by `taskId`. A thread for the owner only is not in it:
   * any member can ask an agent for the list.
   */
  openThreadSummaries(
    agentId: string,
    limit = 20,
  ): Array<{ taskId: string; title: string; state: "running" | "queued" | "idle"; updatedAt: string }> {
    const queued = new Set(this.#mailbox.queuedTaskIds(agentId));
    return this.#store
      .list(agentId)
      .filter((task) => task.closedAt === null && task.routineId === null && !isOwnerThread(task.threadId))
      .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
      .slice(0, limit)
      .map((task) => ({
        taskId: task.taskId,
        title: task.title,
        state: this.#mailbox.laneActive(agentId, task.taskId) ? "running" : queued.has(task.taskId) ? "queued" : "idle",
        updatedAt: task.updatedAt,
      }));
  }

  snapshot(agentId: string): AgentTasksSnapshot {
    return this.snapshots()(agentId);
  }

  /**
   * Reads the lists of many agents in one go. The scan of all deliveries for the awaited requests runs once,
   * so use the result at once and do not keep it.
   */
  snapshots(): (agentId: string) => AgentTasksSnapshot {
    const awaited = this.#mailbox.awaitedThreadRequests();
    return (agentId) => ({
      agentId,
      tasks: this.#listed(agentId).map((task) => this.#publicTask(task, awaited)),
      limit: this.limit(agentId),
    });
  }

  /**
   * The threads that the task list shows: at most `INPUT_LIMITS.agentTasks`, open ones first, newest
   * first. On a host that settles side threads, open threads can be more than the list holds, so the
   * threads that nobody settled come first: a settled thread never pushes an open one out of the list.
   */
  #listed(agentId: string): AgentThreadRecord[] {
    const settlement = this.#hooks.threadSettlement?.();
    if (!settlement) return this.#store.list(agentId);
    const open = this.#store.openTaskIds(agentId).flatMap((taskId) => this.#store.task(taskId) ?? []);
    if (open.length < INPUT_LIMITS.agentTasks) return this.#store.list(agentId);
    const settled = new Set(open.filter((task) => settlement.settled(agentId, task.taskId)).map((task) => task.taskId));
    return open
      .sort(
        (left, right) =>
          Number(settled.has(left.taskId)) - Number(settled.has(right.taskId)) ||
          right.updatedAt.localeCompare(left.updatedAt) ||
          left.taskId.localeCompare(right.taskId),
      )
      .slice(0, INPUT_LIMITS.agentTasks);
  }

  /** The task's conversation. Its thread loads here, also for a task that no turn has used since boot. */
  read(agentId: string, taskId: string): ConversationSnapshot {
    const task = this.#store.task(taskId);
    if (!task || task.agentId !== agentId) throw new Error(sourceText("error.backend.threadNotFound"));
    this.#conversation.registerTaskThread(agentId, task.threadId);
    return this.#conversation.ensureSnapshot(agentId, task.threadId);
  }

  scopedCodingCreator(agentId: string, taskId: string): string | null | undefined {
    const agent = this.#hooks.agent(agentId);
    return agent ? this.#codingJobs?.scopedCreator(agent.id, agent.workspacePath, taskId) : undefined;
  }

  /** The open task of this agent, ready for a message. */
  requireOpen(agentId: string, taskId: string): AgentThreadRecord {
    const task = this.#store.task(taskId);
    if (!task || task.agentId !== agentId) throw new Error(sourceText("error.backend.threadNotFound"));
    if (task.closedAt !== null) throw new Error(sourceText("error.backend.threadArchived"));
    this.#conversation.registerTaskThread(agentId, task.threadId);
    return task;
  }

  /** The task of this agent, restored first when archived so a user message can land in it. */
  readonly ensureOpen = Effect.fn("AgentTasks.ensureOpen")(function* (
    this: AgentTasks,
    agentId: string,
    taskId: string,
  ) {
    const task = yield* storedSync(() => this.require(agentId, taskId));
    if (task.closedAt !== null) return yield* this.reopen(task);
    this.#conversation.registerTaskThread(agentId, task.threadId);
    return task;
  }).bind(this);

  /**
   * Validates that `taskId` is an open, non-routine side thread owned by `agentId`, and registers it
   * with the conversation runtime. Returns an error string when not usable for `send_message`.
   */
  validateMessageTarget(
    agentId: string,
    taskId: string,
  ): { ok: true; task: AgentThreadRecord } | { ok: false; error: string } {
    const task = this.#store.task(taskId);
    if (!task || task.agentId !== agentId) return { ok: false, error: sourceText("error.backend.threadNotFound") };
    if (task.closedAt !== null) return { ok: false, error: sourceText("error.backend.threadArchived") };
    if (task.routineId !== null) return { ok: false, error: "Cannot send a direct message into a routine thread." };
    this.#conversation.registerTaskThread(agentId, task.threadId);
    return { ok: true, task };
  }

  /**
   * Opens one new agent-started side thread per recipient that does not already have an idempotent
   * delivery, under the shared start permit so concurrent `start_task`, `start_agent_task` and
   * `send_message` calls cannot bypass unfinished or open thread limits. Enqueue runs inside the
   * permit so every created thread is busy before the next caller checks limits.
   */
  readonly runWithNewMessageThreads = Effect.fn("AgentTasks.runWithNewMessageThreads")(function* <E>(
    this: AgentTasks,
    recipients: readonly { agentId: string; idempotencyKey: string }[],
    title: string,
    enqueue: (recipient: {
      agentId: string;
      idempotencyKey: string;
      taskId: string;
    }) => Effect.Effect<QueuedMessageReceipt, E>,
    ownerOnly = false,
    link?: AgentThreadLink,
  ): Effect.fn.Return<
    | { ok: true; results: Array<{ agentId: string; taskId: string; receipt: QueuedMessageReceipt }> }
    | { ok: false; error: string },
    E
  > {
    return yield* this.#starts.withPermit(
      Effect.gen({ self: this }, function* () {
        const resolvedTitle = taskTitle(title) || title.trim().slice(0, INPUT_LIMITS.agentTaskTitle);
        if (!resolvedTitle) return { ok: false as const, error: sourceText("error.backend.threadTitleRequired") };

        const existingByAgent = new Map<string, { taskId: string; receipt: QueuedMessageReceipt }>();
        const pending: Array<{ agentId: string; idempotencyKey: string }> = [];
        for (const recipient of recipients) {
          const receipt = this.#mailbox.receiptForKey(recipient.idempotencyKey);
          const taskId = receipt ? this.#mailbox.taskIdForKey(recipient.idempotencyKey) : null;
          if (receipt && taskId) {
            existingByAgent.set(recipient.agentId, { taskId, receipt });
          } else {
            pending.push(recipient);
          }
        }

        const admitted = yield* this.#admitAgentThreads(pending, resolvedTitle, ownerOnly, link);
        if (!admitted.ok) return admitted;
        const created = admitted.threads.map((item) => ({ ...item, enqueued: false }));
        for (const item of created) {
          if (item.archived.length > 0) yield* this.#hooks.archived(item.agentId, item.archived);
        }

        const createdByAgent = new Map(created.map((item) => [item.agentId, item]));
        const results: Array<{ agentId: string; taskId: string; receipt: QueuedMessageReceipt }> = [];
        yield* Effect.gen({ self: this }, function* () {
          for (const recipient of recipients) {
            const existing = existingByAgent.get(recipient.agentId);
            if (existing) {
              results.push({ agentId: recipient.agentId, taskId: existing.taskId, receipt: existing.receipt });
              continue;
            }
            const item = createdByAgent.get(recipient.agentId);
            if (!item) continue;
            const receipt = yield* enqueue({
              agentId: item.agentId,
              idempotencyKey: item.idempotencyKey,
              taskId: item.task.taskId,
            });
            item.enqueued = true;
            this.changed(item.agentId);
            results.push({ agentId: item.agentId, taskId: item.task.taskId, receipt });
          }
        }).pipe(
          Effect.onError(() =>
            Effect.sync(() => {
              for (const item of created) {
                if (!item.enqueued) this.discard(item.task);
                if (item.archived.length > 0) this.changed(item.agentId);
              }
            }),
          ),
        );

        return { ok: true as const, results };
      }),
    );
  });

  /**
   * The side threads of this agent, open and archived, with activity at or after `after`. The latest
   * first, without the threads for the owner only: any person can ask the agent about its chats.
   * With `last`, the next page of a list that ended with `last`.
   */
  recent(agentId: string, after: string | null, limit: number, last?: ThreadListPosition | null): AgentThreadRecord[] {
    return this.#store.recent(agentId, after, limit, last);
  }

  /** Whether this agent has the task, open or closed. */
  has(agentId: string, taskId: string): boolean {
    return this.#store.task(taskId)?.agentId === agentId;
  }

  /** A task of this agent, open or closed. */
  require(agentId: string, taskId: string): AgentThreadRecord {
    const task = this.#store.task(taskId);
    if (!task || task.agentId !== agentId) throw new Error(sourceText("error.backend.threadNotFound"));
    return task;
  }

  /** The title is the first line of the message that starts the task. */
  create(agentId: string, text: string, origin: AgentThreadOrigin, reservedId?: string) {
    return this.#admissions.withPermit(
      Effect.gen({ self: this }, function* () {
        const title = yield* storedSync(() => {
          const resolved = taskTitle(text);
          if (!resolved) throw new Error(sourceText("error.backend.threadTitleRequired"));
          return resolved;
        });
        yield* this.#requireRoom(agentId);
        return yield* storedSync(() => this.#create(agentId, title, origin, false, undefined, reservedId));
      }),
    );
  }

  #create(
    agentId: string,
    title: string,
    origin: AgentThreadOrigin,
    ownerOnly = false,
    link?: AgentThreadLink,
    reservedId?: string,
  ): AgentThreadRecord {
    const titleSource = origin === "agent" ? "agent" : "auto";
    const task = this.#store.create({ agentId, origin, title, titleSource, ownerOnly, link, reservedId });
    this.#store.defaultToAuto(task.threadId);
    this.#conversation.registerTaskThread(agentId, task.threadId);
    this.#hooks.agentActivityChanged?.(agentId);
    return task;
  }

  /**
   * The open thread that takes the runs of this routine. It is made at the first run and restored when
   * it was archived. Null when the task list has no room: the run then goes to the agent's own chat.
   */
  routineThread(agentId: string, routineId: string, routineName: string) {
    return this.#admissions.withPermit(
      Effect.gen({ self: this }, function* () {
        const existing = yield* storedSync(() => this.#store.threadForRoutine(agentId, routineId));
        const title = taskTitle(routineName);
        if ((!existing || existing.closedAt !== null) && !(yield* this.#makeRoom(agentId))) return null;
        return yield* storedSync(() => {
          if (existing) {
            const current = this.#store.task(existing.taskId);
            if (!current) return null;
            const open = current.closedAt === null ? current : this.#reopen(current);
            this.#conversation.registerTaskThread(agentId, open.threadId);
            return this.#followRoutineName(open, title);
          }
          if (!title) return null;
          const task = this.#store.create({ agentId, origin: "agent", title, titleSource: "agent", routineId });
          // A routine can depend on state files in its home workspace.
          this.#conversation.registerTaskThread(agentId, task.threadId);
          this.changed(agentId);
          this.#hooks.agentActivityChanged?.(agentId);
          return task;
        });
      }),
    );
  }

  /** A routine thread takes the routine's new name, unless a person renamed the thread. */
  #followRoutineName(thread: AgentThreadRecord, title: string | null): AgentThreadRecord {
    if (!title || thread.title === title || thread.titleSource === "user") return thread;
    this.#store.retitle(thread.threadId, title);
    this.changed(thread.agentId);
    return this.#store.task(thread.taskId) ?? thread;
  }

  /** Replaces an auto-generated title with a better one (e.g. from background AI), unless renamed by the user. */
  retitleAuto(taskId: string, title: string): boolean {
    const task = this.#store.task(taskId);
    if (task?.titleSource !== "auto" || task.title === title) return false;
    this.#store.retitle(task.threadId, title);
    this.changed(task.agentId);
    return true;
  }

  /** Recent auto-titled threads for an agent, used to backfill raw first-message titles on startup. */
  listAutoTitled(agentId: string, limit: number): readonly AgentThreadRecord[] {
    return this.#store
      .list(agentId)
      .filter((task) => task.titleSource === "auto")
      .slice(0, limit);
  }

  /** The thread belongs to a routine: each run of the routine starts a new session in it. */
  isRoutineThread(taskId: string): boolean {
    return (this.#store.task(taskId)?.routineId ?? null) !== null;
  }

  /** The thread of this routine, open or archived, or null before its first run. */
  threadOfRoutine(agentId: string, routineId: string): AgentThreadRecord | null {
    return this.#store.threadForRoutine(agentId, routineId);
  }

  /**
   * Makes a branch: a new side thread with a copy of a conversation of the agent, through the turn of
   * the chosen message. The files of the copied messages are copied as files of the branch, so they
   * stay when the source is deleted. No turn starts. A retry with the same request id returns the
   * branch that the first call made, also with no new copies of the files.
   */
  branch(input: BranchAgentTaskInput): Effect.Effect<AgentThreadRecord, AgentTaskBranchFailed> {
    return this.#branches.withPermit(this.#branch(input));
  }

  readonly #branch = Effect.fn("AgentTasks.branch")(function* (
    this: AgentTasks,
    input: BranchAgentTaskInput,
  ): Effect.fn.Return<AgentThreadRecord, AgentTaskBranchFailed> {
    const earlier = this.#store.branchFor(input.agentId, input.requestId);
    if (earlier) {
      this.#conversation.registerTaskThread(earlier.agentId, earlier.threadId);
      return earlier;
    }
    const source = yield* branchStep("source-not-found", () => this.#branchSource(input));
    yield* branchStep("source-busy", () => {
      if (source.running) throw new Error(sourceText("error.backend.branchSourceBusy"));
    });
    const messages = yield* branchStep("message-not-found", () => {
      const rows = this.#store.branchSource(source.threadId, input.messageId);
      if (!rows) throw new Error(sourceText("error.backend.branchMessageNotFound"));
      return rows;
    });
    const title =
      source.title === null
        ? taskTitle(messages.findLast((message) => message.author === "user")?.text ?? "") ||
          sourceText("status.agent.branchTitle")
        : branchTitle(source.title, this.#store.titles(input.agentId));
    const threadId = newThreadId(isOwnerThread(source.threadId));
    const staged: string[] = [];
    const record = yield* Effect.gen({ self: this }, function* () {
      const files = new Map<string, AttachmentSummary>();
      for (const attachment of branchFiles(messages)) {
        if (files.has(attachment.id)) continue;
        // A file that is gone keeps its card as it is in the source.
        const file = yield* this.#mailbox.resolveAttachment(attachment.id);
        if (!file) continue;
        const copy = yield* this.#mailbox.stageGeneratedCopy({
          sourcePath: file.path,
          name: file.name,
          mimeType: file.mimeType,
          ownerAgentId: input.agentId,
          ownerThreadId: threadId,
        });
        staged.push(copy.id);
        files.set(attachment.id, copy);
      }
      return yield* this.#admissions.withPermit(
        Effect.gen({ self: this }, function* () {
          yield* this.#requireRoom(input.agentId).pipe(
            Effect.mapError(({ cause }) => new AgentTaskBranchFailed({ reason: "thread-limit", cause })),
          );
          return yield* branchStep("storage", () =>
            this.#mailbox.persistGeneratedAttachmentsWith(staged, "attachment.branch-copied", () =>
              this.#store.branch({
                agentId: input.agentId,
                requestId: input.requestId,
                threadId,
                title,
                sourceThreadId: source.threadId,
                sourceMessageId: input.messageId,
                messages: copyBranchMessages(messages, files),
              }),
            ),
          );
        }),
      );
    }).pipe(
      Effect.mapError((failure) =>
        failure instanceof AgentTaskBranchFailed
          ? failure
          : new AgentTaskBranchFailed({ reason: "storage", cause: failure.cause }),
      ),
      // Copies that no committed branch names are removed.
      Effect.onError(() => this.#mailbox.discardStagedGeneratedAttachments(staged).pipe(Effect.ignore)),
    );
    this.#store.defaultToAuto(record.threadId);
    this.#conversation.registerTaskThread(record.agentId, record.threadId);
    this.#hooks.agentActivityChanged?.(record.agentId);
    return record;
  });

  /** The thread that a branch copies, its title for a side thread, and whether a turn runs in it. */
  #branchSource(input: BranchAgentTaskInput): { threadId: string; title: string | null; running: boolean } {
    if (input.taskId === null) {
      const threadId = this.#hooks.agent(input.agentId)?.threadId;
      if (!threadId) throw new Error(sourceText("error.backend.threadNotFound"));
      const chat = this.#conversation.loadedSnapshot(input.agentId);
      return {
        threadId,
        title: null,
        running: chat?.threadId === threadId && chat.activeTurnId !== null,
      };
    }
    const task = this.require(input.agentId, input.taskId);
    return {
      threadId: task.threadId,
      // The " #N" of a branch title came from a branch. A title that a person wrote keeps its number.
      title: task.branch && task.titleSource === "auto" ? task.title.replace(/ #\d+$/, "") : task.title,
      running:
        Boolean(this.#conversation.loadedExecutionSnapshot(task.threadId)?.activeTurnId) ||
        this.#mailbox.laneActive(task.agentId, task.taskId),
    };
  }

  readonly #requireRoom = Effect.fn("AgentTasks.requireRoom")(function* (this: AgentTasks, agentId: string) {
    if (yield* this.#makeRoom(agentId)) return;
    yield* storedSync(() => {
      throw new AgentThreadLimitError();
    });
  });

  /** Tries the oldest eligible thread first when the list is full. */
  readonly #makeRoom = Effect.fn("AgentTasks.makeRoom")(function* (this: AgentTasks, agentId: string) {
    if (this.#countedOpenIds(agentId).length < INPUT_LIMITS.agentTasks) return true;
    const settlement = this.#hooks.threadSettlement?.() ?? null;
    for (const candidate of this.autoArchivable(agentId)) {
      if (settlement?.settled(agentId, candidate.taskId)) continue;
      const task = yield* this.#checkAutoArchive(candidate);
      if (this.#countedOpenIds(agentId).length < INPUT_LIMITS.agentTasks) return true;
      if (!task) continue;
      if (settlement) {
        // A host that settles does not archive: the settled thread stops counting toward the limit.
        const settled = yield* settlement.settle([{ task, reason: "idle" }]);
        if (!settled.has(task.taskId)) continue;
        logger.info("Settled the oldest eligible thread to make room for a new thread.", { agentId });
        return true;
      }
      yield* storedSync(() => {
        this.#closeQuietly(task);
        this.changed(agentId);
        this.#hooks.archivedInBackground?.(agentId, [task]);
        logger.info("Archived the oldest eligible thread to make room for a new thread.", { agentId });
      });
      return true;
    }
    this.#logNoRoom(agentId);
    return false;
  });

  #logNoRoom(agentId: string): void {
    logger.info("The open thread limit was reached and no thread was eligible for automatic archive.", { agentId });
  }

  /**
   * The open side threads that count toward the open thread limit. On a host that settles side threads,
   * a settled thread does not count.
   */
  #countedOpenIds(agentId: string): readonly string[] {
    const open = this.#store.openTaskIds(agentId);
    const settlement = this.#hooks.threadSettlement?.();
    return settlement ? open.filter((taskId) => !settlement.settled(agentId, taskId)) : open;
  }

  /**
   * Settles the chosen threads that still pass the host checks, as `autoArchive` archives them, on a
   * host that settles side threads. Answers the task ids that it settled.
   */
  readonly autoSettle = Effect.fn("AgentTasks.autoSettle")(function* (
    this: AgentTasks,
    agentId: string,
    chosen: readonly { task: AgentThreadRecord; reason: AgentThreadSettleReason }[],
    settlement: AgentThreadSettlement,
  ) {
    const passed: { task: AgentThreadRecord; reason: AgentThreadSettleReason }[] = [];
    for (const entry of chosen) {
      if (entry.task.agentId !== agentId) continue;
      const task = yield* this.#checkAutoArchive(entry.task);
      if (task) passed.push({ task, reason: entry.reason });
    }
    if (passed.length === 0) return new Set<string>();
    return yield* settlement.settle(passed);
  }).bind(this);

  /** The open threads that pass the host checks, oldest activity first. */
  autoArchivable(agentId: string, include?: (task: AgentThreadRecord) => boolean): AgentThreadRecord[] {
    const open = this.#store
      .openTaskIds(agentId)
      .flatMap((taskId) => this.#store.task(taskId) ?? [])
      .filter((task) => !include || include(task));
    if (open.length === 0) return [];
    return open
      .filter(this.#archiveCheck())
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt) || left.taskId.localeCompare(right.taskId));
  }

  /** Archives only threads that pass the host and provider checks at the time of the close. */
  readonly autoArchive = Effect.fn("AgentTasks.autoArchive")(function* (
    this: AgentTasks,
    agentId: string,
    chosen: readonly AgentThreadRecord[],
  ) {
    const archived: AgentThreadRecord[] = [];
    for (const candidate of chosen) {
      if (candidate.agentId !== agentId) continue;
      const task = yield* this.#checkAutoArchive(candidate);
      if (!task) continue;
      this.#closeQuietly(task);
      archived.push(task);
    }
    if (archived.length > 0) this.changed(agentId);
    return archived;
  }).bind(this);

  /** The texts of the thread's messages that name a GitHub pull request, for the automatic archive. */
  pullRequestTexts(task: AgentThreadRecord): string[] {
    return this.#store.pullRequestTexts(task.threadId);
  }

  /** What the automatic settle reads about a thread: the agent's own chat or a side thread. */
  settlementThread(threadId: string) {
    return {
      times: this.#store.settlementTimes(threadId),
      unfinishedPlan: this.#store.hasUnfinishedPlan(threadId),
    };
  }

  /**
   * The side threads of these agents whose last turn completed with open steps in its plan, with the time
   * it ended. The agent said that the work is not done. After `since`, the plan counts as left behind.
   */
  unfinishedPlans(
    agentIds: ReadonlySet<string>,
    since: string,
  ): Array<{ agentId: string; taskId: string; since: number }> {
    return [...agentIds].flatMap((agentId) =>
      this.#store.list(agentId).flatMap((task) => {
        if (task.closedAt !== null || task.outcome !== "completed" || task.updatedAt < since) return [];
        // Each runtime snapshot asks this, so a thread is read again only after it changed.
        let plan = this.#planChecks.get(task.threadId);
        if (plan?.updatedAt !== task.updatedAt) {
          plan = { updatedAt: task.updatedAt, open: this.#store.hasUnfinishedPlan(task.threadId) };
          this.#planChecks.set(task.threadId, plan);
        }
        return plan.open ? [{ agentId, taskId: task.taskId, since: Date.parse(task.updatedAt) || 0 }] : [];
      }),
    );
  }

  /** When a newer chat that the agent started took over the work of a side thread that ended. */
  settlementReplacement(task: { agentId: string; id: string; threadId: string; createdAt: string }): string | null {
    return this.#store.replacementTime(task.agentId, task.threadId, task.id, task.createdAt);
  }

  /** The texts of a thread's messages that name a GitHub pull request, also for the agent's own chat. */
  pullRequestTextsOf(threadId: string, opened: Map<string, number>, options?: PullRequestTextOptions): string[] {
    return this.#store.pullRequestTexts(threadId, opened, options);
  }

  #awaitedTaskIds(): Set<string> {
    return new Set(this.#mailbox.awaitedThreadRequests().map((request) => request.taskId));
  }

  /** Do not keep these answers across a provider check or any other suspension. */
  #archiveCheck(): (task: AgentThreadRecord) => boolean {
    const backgroundWork = this.#hooks.backgroundWorkCheck?.();
    const awaited = this.#awaitedTaskIds();
    const delegating = new Set(this.#delegatingChats(backgroundWork, awaited).flatMap(({ taskId }) => taskId ?? []));
    return (task) =>
      task.closedAt === null &&
      this.#finished(task) &&
      !this.#mailbox.laneActive(task.agentId, task.taskId) &&
      !awaited.has(task.taskId) &&
      !awaited.has(task.threadId) &&
      this.#hooks.waitsForPerson?.(task.agentId, task.threadId) !== true &&
      backgroundWork?.(task) !== true &&
      this.#hooks.neededForUserOrRoutine?.(task) !== true &&
      !delegating.has(task.taskId) &&
      !this.#store.hasUnfinishedPlan(task.threadId);
  }

  #currentAutoArchiveCandidate(candidate: AgentThreadRecord): AgentThreadRecord | null {
    const task = this.#store.task(candidate.taskId);
    if (!task || task.agentId !== candidate.agentId || task.updatedAt !== candidate.updatedAt) return null;
    return this.#archiveCheck()(task) ? task : null;
  }

  readonly #checkAutoArchive = Effect.fn("AgentTasks.checkAutoArchive")(function* (
    this: AgentTasks,
    candidate: AgentThreadRecord,
  ) {
    if (!this.#currentAutoArchiveCandidate(candidate)) return null;
    const running = this.#hooks.backgroundWorkRunning?.(candidate.threadId);
    if (running && (yield* running)) return null;
    // A turn, reply, read mark or other protection can change while the provider answers.
    return this.#currentAutoArchiveCandidate(candidate);
  });

  /** Removes a new task that took no message, because the move into it was refused. */
  discard(task: AgentThreadRecord): void {
    this.#conversation.forgetExecutionThread(task.threadId);
    this.#store.delete(task.taskId);
  }

  /** A rename by a person: trimmed, and kept when later messages arrive. */
  rename(task: AgentThreadRecord, title: string): void {
    const trimmed = title.trim();
    if (!trimmed || trimmed.length > INPUT_LIMITS.agentTaskTitle)
      throw new Error(sourceText("error.backend.threadTitleRequired"));
    this.#store.rename(task.threadId, trimmed);
    this.changed(task.agentId);
  }

  /**
   * Makes an internal thread a chat of its own: a person asked to see it as one, or wrote in it. Its
   * parent chat still shows it as a linked chat and still gets the result that it asked for.
   */
  promote(task: AgentThreadRecord): void {
    if (!this.#store.promote(task.threadId)) return;
    this.changed(task.agentId);
    this.#hooks.agentActivityChanged?.(task.agentId);
  }

  /**
   * The link of a thread that an agent starts from the chat `threadId`: internal work of that chat. The parent is
   * null when that thread is no chat of the agent, such as a channel or an external conversation.
   */
  linkFrom(agentId: string, threadId: string | undefined): AgentThreadLink {
    return { purpose: "internal", parent: this.#chatOf(agentId, threadId) };
  }

  #chatOf(agentId: string, threadId: string | undefined): AgentThreadParent | null {
    if (!threadId) return null;
    if (this.#hooks.agent(agentId)?.threadId === threadId) return { agentId, threadId: null };
    return this.#store.taskForThread(threadId)?.agentId === agentId ? { agentId, threadId } : null;
  }

  /** Whether the thread is work inside another chat: `#homeOf` names the chat that shows it. */
  isInternal(task: AgentThreadRecord): boolean {
    return task.purpose === "internal";
  }

  /** Whether the chat that asked for the thread still exists. */
  #hasParent(task: AgentThreadRecord): boolean {
    const { parent } = task;
    return (
      parent !== null &&
      this.#hooks.agent(parent.agentId) !== undefined &&
      (parent.threadId === null || this.#store.taskForThread(parent.threadId) !== null)
    );
  }

  /**
   * The chat that shows internal work: the chat that asked for it. When that chat is gone, or none asked, it is the
   * own chat of the agent that does the work, so the person still finds its state, its approvals and its history.
   */
  #homeOf(task: AgentThreadRecord): AgentThreadParent {
    return task.parent && this.#hasParent(task) ? task.parent : { agentId: task.agentId, threadId: null };
  }

  /** The internal work of this agent with no chat that asked for it. */
  orphanTaskIds(agentId: string): Set<string> {
    return new Set(
      this.#store
        .list(agentId)
        .flatMap((task) => (this.isInternal(task) && !this.#hasParent(task) ? [task.taskId] : [])),
    );
  }

  isInternalThread(threadId: string): boolean {
    const task = this.#store.taskForThread(threadId);
    return task !== null && this.isInternal(task);
  }

  /** Whether the thread still works: a turn, a queued message, a command after its turn, or an open wait. */
  #works(task: AgentThreadRecord, busy: ReadonlySet<string>, backgroundWork: BackgroundWorkCheck | undefined): boolean {
    return (
      task.closedAt === null && (busy.has(task.taskId) || !this.#turnEnded(task) || backgroundWork?.(task) === true)
    );
  }

  /**
   * The chats whose internal work still runs or waits to start, with the start of the oldest such work.
   * Work that an internal thread asked for keeps each chat above it at work too.
   */
  delegatingChats(): Array<{ agentId: string; taskId: string | null; since: number }> {
    return this.#delegatingChats(this.#hooks.backgroundWorkCheck?.());
  }

  #delegatingChats(
    backgroundWork: BackgroundWorkCheck | undefined,
    pendingReplies?: ReadonlySet<string>,
  ): Array<{ agentId: string; taskId: string | null; since: number }> {
    const chats = new Map<string, { agentId: string; taskId: string | null; since: number }>();
    const workers = this.#store.openInternal();
    if (workers.length === 0) return [];
    const busy = this.#mailbox.busyTaskIds();
    // A worker can end its own turn before a teammate replies. Only internal workers hold their parent.
    const awaited = pendingReplies ?? this.#awaitedTaskIds();
    for (const worker of workers) {
      if (!awaited.has(worker.taskId) && !awaited.has(worker.threadId) && !this.#works(worker, busy, backgroundWork))
        continue;
      const since = Date.parse(worker.createdAt) || 0;
      const seen = new Set<string>();
      for (let task: AgentThreadRecord | null = worker; task && this.isInternal(task); ) {
        if (seen.has(task.threadId)) break;
        seen.add(task.threadId);
        const { agentId, threadId }: AgentThreadParent = this.#homeOf(task);
        const above: AgentThreadRecord | null = threadId === null ? null : this.#store.taskForThread(threadId);
        const key = `${agentId}:${above?.taskId ?? ""}`;
        const known = chats.get(key);
        if (!known || known.since > since) chats.set(key, { agentId, taskId: above?.taskId ?? null, since });
        task = above;
      }
    }
    return [...chats.values()];
  }

  /** The chats that other agents still work for: internal work in a thread, or a question to an agent's own chat. */
  chatsWithOpenWork(): Array<{ agentId: string; taskId: string | null; since: number }> {
    const chats = this.delegatingChats();
    const known = new Set(chats.flatMap((chat) => (chat.taskId === null ? [chat.agentId] : [])));
    for (const [agentId, since] of this.#mailbox.chatsAwaitingAnswer())
      if (!known.has(agentId)) chats.push({ agentId, taskId: null, since });
    return chats;
  }

  /**
   * Whether this turn of a chat brings back its last internal work: it answers a worker, and no other
   * worker of the chat runs. The person hears about it, because the worker itself notifies nobody.
   */
  endsDelegation(agentId: string, taskId: string | null, deliveries: readonly DeliveryContext[]): boolean {
    return (
      // A worker of a turn that no person asked for reports to the agent, not to a person.
      deliveries.some(
        (context) =>
          this.#answersDelegation(context) && (!context.agentTaskResult || Boolean(context.taskRequesterIds?.length)),
      ) && this.#delegationEnded(agentId, taskId)
    );
  }

  /** Whether the message is the answer of internal work: its result, its reply, or the note that it failed. */
  #answersDelegation({ senderTaskId, delivery }: DeliveryContext): boolean {
    // An automatic result and a failure note name the request only, and the request names the thread.
    const workerId =
      senderTaskId ?? (delivery.replyToMessageId && this.#mailbox.taskIdOfMessage(delivery.replyToMessageId));
    const worker = workerId ? this.#store.task(workerId) : null;
    return worker !== null && this.isInternal(worker);
  }

  /** Whether no internal work of the chat runs, and no answer of such work waits in its queue. */
  #delegationEnded(agentId: string, taskId: string | null): boolean {
    return (
      !this.delegatingChats().some((chat) => chat.agentId === agentId && chat.taskId === taskId) &&
      !this.#mailbox.laneQueuedIds(agentId, taskId).some((id) => {
        const queued = this.#mailbox.getDelivery(id);
        return queued !== null && this.#answersDelegation(queued);
      })
    );
  }

  /**
   * The request that an internal thread still answers with this turn, which came after the turn that took
   * the request. That turn can end before the work does, such as with "I wait for the build", and then an
   * event, another agent or the thread's own workers bring the work back. Null while its own internal work
   * still runs, after a person stopped the request, or when the turn told the chat above itself. `awaited`
   * says that the chat above asked for this turn or that the turn brings back internal work: that chat then
   * hears about a turn with no answer too.
   */
  requestToAnswer(
    taskId: string,
    turnId: string,
    deliveries: readonly DeliveryContext[],
  ): { request: DeliveryContext; awaited: boolean } | null {
    const task = this.#store.task(taskId);
    if (!task || !this.isInternal(task)) return null;
    const request = this.#mailbox.openingDelivery(taskId);
    if (!request || deliveries.some(({ delivery }) => delivery.id === request.delivery.id)) return null;
    if (!this.awaitsResult(request) || !this.#delegationEnded(task.agentId, taskId)) return null;
    if (this.toldOwner(request, turnId, deliveries)) return null;
    const owner = this.#ownerChat(request);
    const awaited = deliveries.some(
      (context) =>
        this.#answersDelegation(context) ||
        (context.delivery.sender.kind === "agent" &&
          context.delivery.sender.agentId === owner?.agentId &&
          (context.senderTaskId ?? null) === owner.taskId),
    );
    return { request, awaited };
  }

  /** Whether the opening request of a thread has ended, its sender wants the result, and no person stopped it. */
  awaitsResult({ delivery, agentTaskRequest, agentTaskStart }: DeliveryContext): boolean {
    return (
      !agentTaskStart &&
      (agentTaskRequest !== undefined || delivery.expectsReply !== false) &&
      !this.#mailbox.agentTaskStopRequested(delivery.id) &&
      (delivery.status === "completed" || delivery.status === "failed" || interruptedByRestart(delivery))
    );
  }

  /** The chat that sent the opening request of a thread. */
  #ownerChat({ delivery, agentTaskRequest, senderTaskId }: DeliveryContext) {
    if (delivery.sender.kind !== "agent") return null;
    const taskId = agentTaskRequest ? this.taskForThread(agentTaskRequest.threadId) : (senderTaskId ?? null);
    return { agentId: delivery.sender.agentId, taskId };
  }

  /** Whether the turn itself sent the chat that asked a message, which is not an answer to another chat. */
  toldOwner(request: DeliveryContext, turnId: string, deliveries: readonly DeliveryContext[]): boolean {
    const owner = this.#ownerChat(request);
    if (!owner) return true;
    const otherRequests = deliveries.filter(
      ({ delivery, senderTaskId }) =>
        delivery.sender.kind === "agent" &&
        delivery.sender.agentId === owner.agentId &&
        (senderTaskId ?? null) !== owner.taskId,
    );
    return this.#mailbox.hasAgentMessageFromTurnTo(
      request.delivery.recipientAgentId,
      turnId,
      owner.agentId,
      new Set(otherRequests.map(({ delivery }) => delivery.messageId)),
    );
  }

  /** Whether the chat that launched the work shows its result: the first one, or the one of a later turn. */
  showsLaunchResult({ delivery, agentTaskRequest }: DeliveryContext, laterTurnId?: string): boolean {
    if (!agentTaskRequest || delivery.sender.kind !== "agent") return false;
    const id = launchResultId(delivery.id, laterTurnId);
    return this.#hooks.showsMessage?.(delivery.sender.agentId, agentTaskRequest.threadId, id) === true;
  }

  /** The open internal threads that were active since this time and in which nothing runs or waits to start. */
  idleWorkers(since: string): AgentThreadRecord[] {
    const recent = this.#store.openInternal().filter((task) => task.updatedAt >= since);
    if (recent.length === 0) return [];
    const busy = this.#mailbox.busyTaskIds();
    return recent.filter((task) => !busy.has(task.taskId) && this.#turnEnded(task) && this.isInternal(task));
  }

  /**
   * Settles which threads of earlier builds are chats of their own. Those builds made a thread of an agent a
   * visible chat when its result did not come back, when its parent was unknown, and when the host wrote in it.
   *
   * A thread is a chat of its own when a person wrote in it or renamed it, when a person made it one, or when the
   * owner approved it from a shared room. A stored message of a user that the mailbox does not know counts as a
   * person's. All other work is internal. Nothing is deleted, and a settled thread is not read again, so this can
   * run at each start.
   */
  repairOwnership(): void {
    const { people, automatic, routines, detached } = this.#mailbox.taskSenders();
    // Before #810, even a requested chat was already marked internal, so unsettledOwnership skips it.
    // Only start_task and run_coding_task save a detached origin. Keep coding jobs in their parent.
    if (detached.size > 0) {
      for (const task of this.#store.openInternal()) {
        const brief = detached.get(task.taskId);
        if (brief?.agentId === task.agentId && !brief.text.startsWith(REMOTE_CODING_BRIEF_HEADER))
          this.#store.settleOwnership(task.threadId, { purpose: "independent", parent: null });
      }
    }
    this.#restoreRoutineSenders(routines);
    const threads = this.#store.unsettledOwnership();
    if (threads.length === 0) return;
    const origins = this.#mailbox.delegationOrigins();
    let internal = 0;
    for (const task of threads) {
      const origin = origins.get(task.taskId);
      // An earlier build made such a thread internal, so a person has changed it since. Two other cases look the
      // same. A message of the host, which that build took for a person's, is in `automatic`. An agent that
      // asked for an independent thread and for its result left no other trace, so that thread stays visible.
      const promoted =
        task.purpose === "independent" &&
        !automatic.has(task.taskId) &&
        origin !== undefined &&
        (origin.launched || (origin.answers && origin.agentId !== task.agentId));
      const ofPerson =
        promoted ||
        task.titleSource === "user" ||
        people.has(task.taskId) ||
        (origin !== undefined && readSharedRoomLaunchMark(origin.messageId) !== null) ||
        this.#store.userMessages(task.threadId).some((message) => this.#byPerson(message));
      this.#store.settleOwnership(task.threadId, {
        purpose: ofPerson ? "independent" : "internal",
        parent: task.parent ?? (origin ? this.#chatOf(origin.agentId, this.#originThread(origin)) : null),
      });
      if (!ofPerson) internal += 1;
    }
    logger.info("Settled which past threads of agents are chats of their own.", {
      internal,
      ownChats: threads.length - internal,
    });
  }

  #byPerson({ id, senderMember }: ConversationMessage): boolean {
    const context = this.#mailbox.getDelivery(id);
    if (!context) return !isAutomaticSender(senderMember);
    return context.delivery.sender.kind === "user" && !isAutomaticSender(context.senderMember);
  }

  /** Earlier builds stored a message of a routine in a side thread as a message of the user. */
  #restoreRoutineSenders(taskIds: ReadonlySet<string>): void {
    for (const taskId of taskIds) {
      const task = this.#store.task(taskId);
      if (!task) continue;
      const restored = this.#store.userMessages(task.threadId).flatMap((message) => {
        const context = this.#mailbox.getDelivery(message.id);
        return context?.delivery.sender.kind === "routine" ? [{ ...message, ...deliverySender(context) }] : [];
      });
      if (restored.length > 0) this.#store.restoreSenders(task, restored);
    }
  }

  #originThread(origin: { agentId: string; threadId: string | null; taskId: string | null }): string | undefined {
    if (origin.threadId) return origin.threadId;
    // A message with no side thread came from the agent's own chat.
    return origin.taskId
      ? this.#store.task(origin.taskId)?.threadId
      : (this.#hooks.agent(origin.agentId)?.threadId ?? undefined);
  }

  /**
   * Stores the runtime of one thread, or null to follow the agent again.
   * The caller checks the model and sends the thread list after the encompassing write commits.
   */
  setRuntime(task: AgentThreadRecord, runtime: AgentTaskRuntime | null): void {
    this.#store.setRuntime(task.threadId, runtime);
  }

  setPendingRuntime(task: AgentThreadRecord, runtime: AgentTaskRuntime | null | undefined): void {
    this.#store.setPendingRuntime(task.threadId, runtime);
  }

  /**
   * Removes the thread with its conversation. The caller stops its turn, cancels its queued messages
   * and releases its provider sessions first.
   */
  delete(task: AgentThreadRecord): void {
    this.#progress.delete(task.taskId);
    this.#stoppedTurns.delete(task.taskId);
    this.#turnEndWaiters.delete(task.taskId);
    // Work of the deleted chat moves to the own chat of its agent, also when another agent does it.
    const agentIds = new Set([task.agentId, ...this.#store.internalWorkerAgents({ threadId: task.threadId })]);
    this.#store.delete(task.taskId);
    for (const agentId of agentIds) this.changed(agentId);
  }

  /** The task as the task list shows it. */
  publicTask(task: AgentThreadRecord): AgentTask {
    return this.#publicTask(task);
  }

  close(task: AgentThreadRecord): void {
    this.#closeQuietly(task);
    this.changed(task.agentId);
  }

  /** Closes the task and sends no event, so a caller that closes many sends one. */
  #closeQuietly(task: AgentThreadRecord): void {
    this.#store.close(task.taskId);
    this.#progress.delete(task.taskId);
    this.#stoppedTurns.delete(task.taskId);
  }

  reopen(task: AgentThreadRecord) {
    return this.#admissions.withPermit(
      Effect.gen({ self: this }, function* () {
        const current = yield* storedSync(() => this.require(task.agentId, task.taskId));
        if (current.closedAt !== null) yield* this.#requireRoom(current.agentId);
        return yield* storedSync(() => this.#reopen(this.require(task.agentId, task.taskId)));
      }),
    );
  }

  #reopen(task: AgentThreadRecord): AgentThreadRecord {
    this.#store.reopen(task.taskId);
    this.#conversation.registerTaskThread(task.agentId, task.threadId);
    this.changed(task.agentId);
    this.#hooks.agentActivityChanged?.(task.agentId);
    return this.require(task.agentId, task.taskId);
  }

  /**
   * Ends when the next turn of this task ends. The wait starts at this call, not when the Effect runs,
   * so a caller that sends a Stop after this call cannot miss the end.
   */
  turnEnd(taskId: string): Effect.Effect<void> {
    const ended = Deferred.makeUnsafe<void>();
    const waiters = this.#turnEndWaiters.get(taskId) ?? new Set<Deferred.Deferred<void>>();
    this.#turnEndWaiters.set(taskId, waiters.add(ended));
    return Deferred.await(ended).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          waiters.delete(ended);
          if (waiters.size === 0 && this.#turnEndWaiters.get(taskId) === waiters) this.#turnEndWaiters.delete(taskId);
        }),
      ),
    );
  }

  /** The turn that a Stop asked to end: a message sent to the task does not steer into it. */
  markStopped(taskId: string, turnId: string): void {
    this.#stoppedTurns.set(taskId, turnId);
  }

  clearStopped(taskId: string, turnId: string): void {
    if (this.stoppedTurn(taskId) === turnId) this.#stoppedTurns.delete(taskId);
  }

  stoppedTurn(taskId: string): string | null {
    return this.#stoppedTurns.get(taskId) ?? null;
  }

  /** The agent id and thread id of every task, for boot recovery. */
  executionThreads(): Array<{ id: string; threadId: string }> {
    return this.#store.executionThreads();
  }

  /** The agent id and thread id of every open task, the newest first. */
  openExecutionThreads(): Array<{ id: string; threadId: string }> {
    return this.#store.openExecutionThreads();
  }

  /**
   * The thread of the task that a delivery runs in, also when the task is archived, or null for the
   * agent's own chat. Work of an archived task must never settle in the agent's own chat. The work of
   * a deleted task ends at boot (`endWorkOfGoneTasks`), and a delete waits until its task is idle.
   */
  threadForDelivery(deliveryId: string): string | null {
    const taskId = this.#mailbox.taskIdForDelivery(deliveryId);
    return taskId ? (this.#store.task(taskId)?.threadId ?? null) : null;
  }

  /** Whether a delivery names a task that no longer exists. */
  deliveryTaskGone(deliveryId: string): boolean {
    const taskId = this.#mailbox.taskIdForDelivery(deliveryId);
    return taskId !== null && this.#store.task(taskId) === null;
  }

  /**
   * Ends the work of each task whose thread is gone: a queued message is cancelled, and a started one
   * is interrupted. The rows stay. Migration 47 did not copy a task whose agent was gone, so its
   * queued message would otherwise wait forever and keep the agent busy. Runs at boot, before the
   * recovery reads the provider history. Returns the agents whose queue changed.
   */
  readonly endWorkOfGoneTasks = Effect.fn("AgentTasks.endWorkOfGoneTasks")(function* (this: AgentTasks) {
    const agentIds = new Set<string>();
    for (const work of this.#mailbox.unfinishedTaskDeliveries()) {
      if (this.#store.task(work.taskId)) continue;
      if (work.queued) yield* storedSync(() => this.#mailbox.cancelNow(work.agentId, work.deliveryId));
      else
        yield* this.#mailbox.markTerminal(work.deliveryId, "interrupted", sourceText("error.backend.threadNotFound"));
      agentIds.add(work.agentId);
    }
    return [...agentIds];
  });

  /**
   * A side thread of this agent that the person opened or branched. A routine thread and a thread
   * that the agent started with `start_task` are not.
   */
  isPersonThread(agentId: string, threadId: string): boolean {
    const thread = this.#store.taskForThread(threadId);
    return thread?.agentId === agentId && thread.origin === "user" && thread.routineId === null;
  }

  isBranchThread(threadId: string): boolean {
    return Boolean(this.#store.taskForThread(threadId)?.branch);
  }

  /** Whether the thread takes the runs of a routine. One read, by thread id. */
  isRoutineThreadId(threadId: string): boolean {
    return (this.#store.taskForThread(threadId)?.routineId ?? null) !== null;
  }

  taskForThread(threadId: string): string | null {
    return this.#store.taskForThread(threadId)?.taskId ?? null;
  }

  /** The task threads of this agent. The caller releases their provider sessions before `deleteForAgent`. */
  threadIdsForAgent(agentId: string): string[] {
    return this.#store.threadIdsForAgent(agentId);
  }

  deleteForAgent(agentId: string): void {
    for (const taskId of this.#store.taskIdsForAgent(agentId)) {
      this.#progress.delete(taskId);
      this.#stoppedTurns.delete(taskId);
    }
    this.#store.deleteForAgent(agentId);
  }

  /** The work that other agents did for a deleted agent moves to their own chats. Call it after the roster changed. */
  parentAgentDeleted(agentId: string): void {
    const workers = this.#store.internalWorkerAgents({ agentId });
    if (workers.length === 0) return;
    // A new time makes a client read again where running work shows. Ended work keeps its time: with a new one it
    // would show as work that has just ended.
    for (const task of this.#store.openInternal())
      if (task.parent?.agentId === agentId && this.#publicTask(task).state !== "idle") this.#store.touch(task.taskId);
    for (const worker of workers) {
      this.changed(worker);
      this.#hooks.agentActivityChanged?.(worker);
    }
  }

  /** A launch must respect the calling agent's host restrictions and each requester's chat access. */
  canLaunch(callerId: string, targetId: string, requesterIds: readonly string[]): boolean {
    const caller = this.#hooks.agent(callerId);
    const target = this.#hooks.agent(targetId);
    return (
      caller !== undefined &&
      target !== undefined &&
      !(workspaceAccessEnforced(caller) && !workspaceAccessEnforced(target)) &&
      !(!agentComputerUseEnabled(caller) && agentComputerUseEnabled(target)) &&
      !(!this.#hooks.autoApproves?.(callerId) && this.#hooks.autoApproves?.(targetId)) &&
      this.#canChat(callerId, requesterIds) &&
      this.#canChat(targetId, requesterIds)
    );
  }

  #canChat(agentId: string, requesterIds: readonly string[]): boolean {
    return requesterIds.every(
      (personId) =>
        // The host woke the chat for a person that it does not know any more.
        personId !== CODING_SENDER_ID &&
        agentAccessRank(this.#hooks.personAgentLevel?.(personId, agentId) ?? "manage") >= agentAccessRank("chat"),
    );
  }

  readonly launch = Effect.fn("AgentTasks.launch")(function* (
    this: AgentTasks,
    params: DynamicToolCallParams,
    agentId: string,
    input: z.infer<typeof startAgentTaskToolSchema>,
    request: AgentTaskRequest,
  ) {
    return yield* this.#starts.withPermit(
      this.#start(params, { agentId }, { ...input, title: taskTitle(input.brief) }, null, {
        targetId: input.agentId ?? agentId,
        request,
      }),
    );
  });

  /**
   * Starts an action that the owner approved for a shared room, with its text only. `mark` names the
   * room and the approval, so one approval starts one task, also after a retry.
   */
  readonly launchApproved = Effect.fn("AgentTasks.launchApproved")(function* (
    this: AgentTasks,
    agentId: string,
    mark: string,
    action: string,
  ) {
    const threadId = this.#hooks.agent(agentId)?.threadId ?? mark;
    const response = yield* this.#starts.withPermit(
      this.#start(
        { threadId, turnId: mark, callId: mark, namespace: null, tool: START_AGENT_TASK_TOOL, arguments: {} },
        { agentId },
        { brief: action, title: taskTitle(action) },
        null,
        {
          targetId: agentId,
          request: { threadId, turnId: mark, messageId: mark, requesterIds: [] },
          // The owner approved it from a room, so no chat of the agent asked for it.
          ownChat: true,
        },
      ),
    );
    return response.success;
  });

  /** A thread ID only authorizes cancellation from the agent and chat that launched the brief. */
  ownedLaunch(
    threadId: string,
    callerId: string,
    originThreadId: string,
    requesterIds: string[],
  ): DeliveryContext | null {
    const task = this.#store.taskForThread(threadId);
    const launch = task && this.#mailbox.launchedTaskDelivery(task.taskId);
    if (
      !launch?.agentTaskRequest ||
      launch.delivery.sender.kind !== "agent" ||
      launch.delivery.sender.agentId !== callerId ||
      launch.agentTaskRequest.threadId !== originThreadId ||
      !this.#canChat(callerId, requesterIds) ||
      !this.#canChat(launch.delivery.recipientAgentId, requesterIds)
    )
      return null;
    return launch;
  }

  canReceiveResult(callerId: string, targetId: string, requesterIds: readonly string[]): boolean {
    return (
      !!this.#hooks.agent(callerId) &&
      !!this.#hooks.agent(targetId) &&
      this.#canChat(callerId, requesterIds) &&
      this.#canChat(targetId, requesterIds)
    );
  }

  /** Posts the terminal result to the exact originating chat, including an archived side thread. */
  postLaunchResult({ delivery, agentTaskRequest }: DeliveryContext, text: string, laterTurnId?: string): void {
    if (delivery.sender.kind !== "agent" || !agentTaskRequest) return;
    const callerId = delivery.sender.agentId;
    const targetId = delivery.recipientAgentId;
    const { threadId, turnId, messageId, requesterIds } = agentTaskRequest;
    const caller = this.#hooks.agent(callerId);
    if (!caller || !this.canReceiveResult(callerId, targetId, requesterIds)) return;
    if (caller.threadId !== threadId) {
      if (this.#store.taskForThread(threadId)?.agentId !== callerId) return;
      this.#conversation.registerTaskThread(callerId, threadId);
    }
    // A later turn of the thread can finish the work after its first result.
    const id = launchResultId(delivery.id, laterTurnId);
    const taskId = this.#mailbox.taskIdForDelivery(delivery.id);
    const wake =
      !this.#mailbox.getDelivery(delivery.id)?.agentTaskRequest?.parentStopped &&
      !this.#mailbox.agentTaskStopRequested(delivery.id) &&
      !(taskId && delivery.turnId && this.stoppedTurn(taskId) === delivery.turnId);
    this.#hooks.appendLaunchResult?.(
      callerId,
      agentTaskRequest,
      {
        id,
        turnId,
        author: "agent",
        source: "agent",
        status: "completed",
        // Keep the result with the originating turn, before any later context reset.
        createdAt: delivery.createdAt,
        senderAgentId: targetId,
        replyToMessageId: messageId,
        itemType: AGENT_EXCHANGE_ITEM_TYPE,
        exchange: {
          direction: "incoming",
          messageId: id,
          senderAgentId: targetId,
          recipientAgentIds: [callerId],
          replyToMessageId: messageId,
          expectsReply: false,
          deliveries: [],
          ...(taskId ? { senderTaskId: taskId } : {}),
        },
        text,
      },
      wake,
    );
  }

  /**
   * Answers `start_task` and `run_coding_task`. The brief is the task's first message, sent by
   * the agent to itself. A retried call returns the task that the first call started.
   */
  readonly handleTool = Effect.fn("AgentTasks.handleTool")(function* (
    this: AgentTasks,
    params: DynamicToolCallParams,
    caller: AgentTaskCaller,
  ): Effect.fn.Return<PokebotsToolResponse | null> {
    if (params.tool !== START_TASK_TOOL && params.tool !== RUN_CODING_TASK_TOOL) return null;
    const coding = params.tool === RUN_CODING_TASK_TOOL ? runCodingTaskToolSchema.safeParse(params.arguments) : null;
    if (coding && !coding.success) return pokebotsToolFailure(sourceText("error.backend.taskToolInvalid"));
    const context = "openbot-coding-jobs";
    const parsed = startTaskToolSchema.safeParse(
      coding?.success
        ? {
            title: coding.data.title,
            brief: remoteCodingBrief(coding.data.repository, coding.data.task, context),
          }
        : params.arguments,
    );
    if (!parsed.success) return pokebotsToolFailure(z.prettifyError(parsed.error));
    // The tool router checks access. An allowed call can come from a side thread.
    return yield* this.#starts.withPermit(
      this.#start(params, caller, parsed.data, coding?.success ? coding.data : null),
    );
  });

  /**
   * Starts the task of one `start_task` call. Calls run one at a time, so the count of unfinished
   * tasks includes the task of an earlier call, and a retry finds the task that the first call started.
   */
  readonly #start = Effect.fn("AgentTasks.start")(function* (
    this: AgentTasks,
    params: DynamicToolCallParams,
    caller: Pick<AgentTaskCaller, "agentId" | "threadId" | "computer" | "requesterIds" | "fromExternalChat">,
    input: z.infer<typeof startTaskToolSchema>,
    coding: z.infer<typeof runCodingTaskToolSchema> | null,
    launch?: { targetId: string; request: AgentTaskRequest; ownChat?: true },
  ): Effect.fn.Return<PokebotsToolResponse> {
    const targetId = launch?.targetId ?? caller.agentId;
    if (launch && !this.canLaunch(caller.agentId, targetId, launch.request.requesterIds))
      return pokebotsToolFailure(sourceText("error.team.agentNotFound"));
    const idempotencyKey = `${launch ? "start-agent-task:" : AGENT_TASK_START_KEY_PREFIX}${createHash("sha256")
      .update(
        JSON.stringify([caller.agentId, params.turnId, params.callId, ...(launch ? [launch.request.threadId] : [])]),
      )
      .digest("hex")}`;
    const taskRequesterIds = launch ? undefined : caller.requesterIds?.();
    const taskFromExternalChat = !launch && caller.fromExternalChat?.() === true;
    const started = this.#mailbox.deliveryForKey(idempotencyKey);
    const startedTaskId = started ? this.#mailbox.taskIdForDelivery(started.delivery.id) : null;
    const startedTask = startedTaskId ? this.#store.task(startedTaskId) : null;
    if (launch && started && startedTask?.agentId !== targetId)
      return pokebotsToolFailure(sourceText("error.backend.threadNotFound"));
    if (startedTask) {
      const agent = this.#hooks.agent(caller.agentId);
      if (coding && this.#codingJobs && agent) {
        const requester = taskRequesterIds?.length === 1 ? taskRequesterIds[0] : undefined;
        const resumed = yield* this.#codingJobs
          .resumePaused(agent.id, agent.workspacePath, startedTask.taskId, requester)
          .pipe(Effect.result);
        if (Result.isFailure(resumed) || !resumed.success)
          return pokebotsToolFailure(sourceText("error.backend.codingJobResumeFailed"));
        if (started?.delivery.status === "queued") {
          this.changed(agent.id);
          this.#hooks.queued(agent.id);
        }
      }
      return launch ? launchedTaskResult(startedTask) : startedTaskResult(startedTask);
    }
    const title = taskTitle(input.title);
    if (!title) return pokebotsToolFailure(sourceText("error.backend.threadTitleRequired"));
    let runtime: AgentTaskRuntime | undefined;
    if (input.provider || input.model || input.reasoningEffort) {
      const agent = this.#hooks.agent(targetId);
      if (!agent || !this.#hooks.resolveRuntime || !this.#hooks.applyRuntime)
        return pokebotsToolFailure(sourceText("error.backend.taskStartFailed"));
      const { provider, model, reasoningEffort } = input;
      const resolved = yield* this.#hooks
        .resolveRuntime(agent, {
          ...(provider ? { provider } : {}),
          ...(model ? { model } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
        })
        .pipe(Effect.result);
      if (Result.isFailure(resolved)) return pokebotsToolFailure(resolved.failure);
      runtime = resolved.success;
    }
    // Work that an approved action of a shared room starts is for the owner only, as the action is.
    const ownerOnly =
      isOwnerThread(launch?.request.threadId ?? caller.threadId ?? "") ||
      readSharedRoomLaunchMark(launch?.request.messageId) !== null;
    const link: AgentThreadLink =
      !launch && params.tool === START_TASK_TOOL
        ? { purpose: "independent", parent: null }
        : {
            ...this.linkFrom(caller.agentId, launch?.request.threadId ?? caller.threadId),
            purpose: launch?.ownChat ? "independent" : "internal",
          };
    const admitted = yield* this.#admitAgentThreads([{ agentId: targetId, idempotencyKey }], title, ownerOnly, link);
    if (!admitted.ok) return pokebotsToolFailure(admitted.error);
    const thread = admitted.threads[0];
    if (!thread) return pokebotsToolFailure(sourceText("error.backend.taskStartFailed"));
    const { task, archived } = thread;
    // The runtime goes first: the machine check reads the provider of the thread.
    const setup = Effect.gen({ self: this }, function* () {
      if (runtime && this.#hooks.applyRuntime) yield* this.#hooks.applyRuntime(task, runtime);
      if (input.machine === undefined) return;
      if (!this.#hooks.applyMachine) return yield* Effect.fail(sourceText("error.backend.taskStartFailed"));
      yield* this.#hooks.applyMachine(task, input.machine);
    });
    const applied = yield* setup.pipe(Effect.result);
    if (Result.isFailure(applied)) {
      this.discard(task);
      if (archived.length > 0) {
        yield* this.#hooks.archived(targetId, archived);
        this.changed(targetId);
      }
      return pokebotsToolFailure(applied.failure);
    }
    const accountComputer = coding ? caller.computer?.() : undefined;
    const context = accountComputer
      ? `job-${createHash("sha256").update(task.taskId).digest("hex").slice(0, 28)}`
      : "openbot-coding-jobs";
    if (archived.length > 0) yield* this.#hooks.archived(targetId, archived);
    const queued = yield* this.#mailbox
      .enqueue({
        sender: { kind: "agent", agentId: caller.agentId },
        taskId: task.taskId,
        recipientAgentIds: [targetId],
        text: coding
          ? `${remoteCodingBrief(coding.repository, coding.task, context)}\n\nJob directory: ~/openbot-coding-jobs/${encodeURIComponent(task.taskId)}`
          : input.brief,
        replyToMessageId: null,
        ...(launch
          ? { agentTaskRequest: launch.request, expectsReply: false }
          : {
              taskOriginThreadId: caller.threadId ?? undefined,
              ...(taskRequesterIds === undefined ? {} : { taskRequesterIds }),
              taskFromExternalChat,
            }),
        idempotencyKey,
      })
      .pipe(
        Effect.as(true),
        Effect.catch((failure) =>
          Effect.sync(() => {
            logger.warn("Could not queue the brief of a new task.", { agentId: caller.agentId, error: failure.cause });
            return false;
          }),
        ),
      );
    if (!queued) {
      this.discard(task);
      if (archived.length > 0) this.changed(targetId);
      return pokebotsToolFailure(sourceText("error.backend.taskStartFailed"));
    }
    if (coding && this.#codingJobs) {
      const agent = this.#hooks.agent(caller.agentId);
      if (!agent) return pokebotsToolFailure(sourceText("error.backend.taskStartFailed"));
      const started = yield* this.#codingJobs
        .start(agent.id, agent.workspacePath, task.taskId, coding.repository, coding.task, context, accountComputer)
        .pipe(Effect.result);
      if (Result.isFailure(started)) {
        this.failed(task.taskId, sourceText("error.backend.taskStartFailed"));
        return pokebotsToolFailure(sourceText("error.backend.taskStartFailed"));
      }
    }
    this.changed(targetId);
    this.#hooks.queued(targetId);
    return launch ? launchedTaskResult(task) : startedTaskResult(task);
  });

  changed(agentId: string): void {
    this.#hooks.emit({ type: "agent-tasks-changed", snapshot: this.snapshot(agentId) });
  }

  reasoningChanged(threadId: string, turnId: string, reasoning: boolean): void {
    const task = this.#taskOf(threadId);
    if (!task || !this.#isCurrentTurn(task, turnId)) return;
    const previous = this.#progress.get(task.taskId);
    this.#recordProgress(
      task,
      turnId,
      previous?.turnId === turnId ? previous.detail : null,
      reasoning ? "thinking" : "working",
    );
  }

  #isCurrentTurn(task: AgentThreadRecord, turnId: string): boolean {
    return task.closedAt === null && this.#conversation.loadedExecutionSnapshot(task.threadId)?.activeTurnId === turnId;
  }

  #recordProgress(task: AgentThreadRecord, turnId: string, detail: string | null, activity: AgentTaskActivity): void {
    const previous = this.#progress.get(task.taskId);
    if (previous?.turnId === turnId && previous.detail === detail && previous.activity === activity) return;
    this.#progress.set(task.taskId, { turnId, detail, activity });
    this.changed(task.agentId);
  }

  /**
   * Takes the events of task threads: they reach the task's panel, never the agent's own chat.
   * True when the event was taken. A prompt or an approval of a task turn passes. Its `threadId` is the
   * task's thread, so the task's panel shows it and the agent's chat leaves it out.
   */
  event(event: AgentEvent): boolean {
    switch (event.type) {
      case "conversation": {
        const task = this.#taskOf(event.snapshot.threadId);
        if (!task) return false;
        this.#hooks.emit({ type: "agent-task-conversation", taskId: task.taskId, snapshot: event.snapshot });
        return true;
      }
      case "conversation-delta": {
        const task = this.#taskOf(event.threadId);
        if (!task) return false;
        this.#hooks.emit({ ...event, type: "agent-task-conversation-delta", taskId: task.taskId });
        return true;
      }
      case "turn-progress": {
        const task = this.#taskOf(event.threadId);
        if (!task) return false;
        if (this.#isCurrentTurn(task, event.turnId))
          this.#recordProgress(
            task,
            event.turnId,
            event.detail.slice(0, INPUT_LIMITS.agentTaskProgress),
            isAgentTaskActivity(event.activity) ? event.activity : "working",
          );
        return true;
      }
      case "turn-started": {
        const task = this.#taskOf(event.threadId);
        if (!task) return false;
        if (this.#progress.get(task.taskId)?.turnId !== event.turnId) this.#progress.delete(task.taskId);
        if (task.error !== null) this.#store.setError(task.taskId, null);
        this.#store.touch(task.taskId);
        this.changed(task.agentId);
        this.#hooks.agentActivityChanged?.(task.agentId);
        return true;
      }
      case "turn-completed": {
        const task = this.#taskOf(event.threadId);
        if (!task) return false;
        if (this.#progress.get(task.taskId)?.turnId === event.turnId) this.#progress.delete(task.taskId);
        this.#store.setOutcome(
          task.taskId,
          event.status === "completed" ? "completed" : event.status === "failed" ? "failed" : "interrupted",
        );
        this.changed(task.agentId);
        this.#hooks.agentActivityChanged?.(task.agentId);
        // The waiters leave the map here, so a wait that a failed Stop never runs does not stay.
        const waiters = this.#turnEndWaiters.get(task.taskId);
        this.#turnEndWaiters.delete(task.taskId);
        for (const ended of waiters ?? []) Deferred.doneUnsafe(ended, Effect.void);
        // A turn in the agent's chat notifies. In a side thread it notifies through its own event, so
        // the agent's chat keeps its turn state. A routine run in its own thread notifies as it did in
        // the agent's chat; the listeners read `routine` to keep that apart from the other threads.
        // Internal work notifies nobody. The chat that asked for it shows its end, and notifies when a result
        // comes back to it.
        if (!event.quiet && !event.continues && !this.isInternal(task))
          this.#hooks.emit({
            type: "thread-turn-completed",
            taskId: task.taskId,
            routine: task.routineId !== null,
            turn: event,
          });
        return true;
      }
      case "queue-changed":
        // A queued task message changes the task's state, and the drain's reason to hold it.
        if (this.#store.openTaskIds(event.snapshot.agentId).length > 0) this.changed(event.snapshot.agentId);
        return false;
      default:
        return false;
    }
  }

  #admitAgentThreads(
    recipients: readonly { agentId: string; idempotencyKey: string }[],
    title: string,
    ownerOnly = false,
    link?: AgentThreadLink,
  ) {
    return this.#admissions.withPermit(
      Effect.gen({ self: this }, function* () {
        const plans = [];
        for (const recipient of recipients) {
          const plan = yield* this.#planAgentThread(recipient.agentId);
          if (!plan.ok) return plan;
          plans.push({ ...recipient, archived: plan.archived });
        }

        // Check all recipients again before changing any thread. No provider call follows this check.
        for (const plan of plans) {
          const open = this.#store.openTaskIds(plan.agentId);
          const counted = this.#countedOpenIds(plan.agentId);
          const unfinished = open.reduce((count, taskId) => {
            const task = this.#store.task(taskId);
            return task?.routineId === null && !this.#finished(task) ? count + 1 : count;
          }, 0);
          if (unfinished >= AGENT_STARTED_UNFINISHED_TASKS) {
            return {
              ok: false as const,
              error: sourceText("error.backend.taskUnfinishedLimit", { count: AGENT_STARTED_UNFINISHED_TASKS }),
            };
          }
          plan.archived = plan.archived.flatMap((task) => this.#currentAutoArchiveCandidate(task) ?? []);
          if (counted.length - plan.archived.length >= INPUT_LIMITS.agentTasks) {
            this.#logNoRoom(plan.agentId);
            return {
              ok: false as const,
              error: sourceText("error.backend.threadOpenLimitReached", { count: INPUT_LIMITS.agentTasks }),
            };
          }
        }
        const settlement = this.#hooks.threadSettlement?.() ?? null;
        const threads = [];
        for (const plan of plans) {
          if (settlement) {
            // A host that settles does not archive: the older finished threads settle, and stay open.
            if (plan.archived.length > 0)
              yield* settlement.settle(plan.archived.map((task) => ({ task, reason: "idle" as const })));
            threads.push({ ...plan, archived: [], task: this.#create(plan.agentId, title, "agent", ownerOnly, link) });
            continue;
          }
          for (const task of plan.archived) this.#closeQuietly(task);
          threads.push({ ...plan, task: this.#create(plan.agentId, title, "agent", ownerOnly, link) });
        }
        return { ok: true as const, threads };
      }),
    );
  }

  /** Checks agent-started thread limits and finds finished threads that can be archived. */
  readonly #planAgentThread = Effect.fn("AgentTasks.planAgentThread")(function* (this: AgentTasks, targetId: string) {
    const all = this.#store.openTaskIds(targetId).flatMap((taskId) => this.#store.task(taskId) ?? []);
    const finishedAll = all.filter((task) => this.#finished(task));
    // A routine thread is the routine's own: its runs do not count as tasks that the agent started.
    const unfinishedTasks = all.filter((task) => task.routineId === null && !finishedAll.includes(task)).length;
    // A settled thread does not count toward the open thread limit, so it is not trimmed again.
    const counted = new Set(this.#countedOpenIds(targetId));
    const open = all.filter((task) => counted.has(task.taskId));
    const finished = finishedAll.filter((task) => counted.has(task.taskId));
    if (unfinishedTasks >= AGENT_STARTED_UNFINISHED_TASKS) {
      return {
        ok: false as const,
        error: sourceText("error.backend.taskUnfinishedLimit", { count: AGENT_STARTED_UNFINISHED_TASKS }),
      };
    }
    // Keep the newest finished tasks. A protected older task also stays open.
    const finishedByAgent = finished
      .filter((task) => task.origin === "agent" && task.branch === null && task.routineId === null)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    const others = open.length - finishedByAgent.length;
    const kept = Math.max(0, Math.min(AGENT_STARTED_FINISHED_KEPT, INPUT_LIMITS.agentTasks - 1 - others));
    const archived: AgentThreadRecord[] = [];
    const trim = finishedByAgent.slice(kept);
    for (const candidate of trim) {
      const task = yield* this.#checkAutoArchive(candidate);
      if (task) archived.push(task);
    }
    if (this.#countedOpenIds(targetId).length - archived.length >= INPUT_LIMITS.agentTasks) {
      // The trim did not free a slot. Try the oldest eligible thread still open.
      const checked = new Set(trim.map((task) => task.taskId));
      for (const candidate of this.autoArchivable(targetId)) {
        if (checked.has(candidate.taskId) || !counted.has(candidate.taskId)) continue;
        const task = yield* this.#checkAutoArchive(candidate);
        if (task) {
          archived.push(task);
          break;
        }
      }
    }
    return { ok: true as const, archived };
  });

  /** No turn runs in the task, and no message is queued for it. */
  #finished(task: AgentThreadRecord): boolean {
    return this.#turnEnded(task) && !this.#mailbox.taskBusy(task.agentId, task.taskId);
  }

  #turnEnded(task: AgentThreadRecord): boolean {
    return (
      !this.#conversation.loadedExecutionSnapshot(task.threadId)?.activeTurnId &&
      !this.#hooks.turnActive(task.agentId, task.threadId)
    );
  }

  #taskOf(threadId: string | null): AgentThreadRecord | null {
    if (!threadId || !this.#conversation.isTaskThread(threadId)) return null;
    return this.#store.taskForThread(threadId);
  }

  #publicTask(
    task: AgentThreadRecord,
    awaited = this.#mailbox.awaitedThreadRequests(),
    mayHaveDeliveries = true,
  ): AgentTask {
    const parent = this.#publicParent(this.isInternal(task) ? this.#homeOf(task) : task.parent);
    const snapshot = this.#conversation.loadedExecutionSnapshot(task.threadId);
    const activeTurnId = task.closedAt === null ? (snapshot?.activeTurnId ?? null) : null;
    const progress = this.#progress.get(task.taskId);
    const activeProgress = progress?.turnId === activeTurnId ? progress : undefined;
    const queuedMessages =
      mayHaveDeliveries && task.closedAt === null
        ? this.#mailbox.queuedTaskMessages(task.agentId, task.taskId).map((message) => ({
            deliveryId: message.deliveryId,
            text: labelScreenQuotes(expandAttachmentReferences(message.text)).slice(0, AGENT_TASK_QUEUED_PREVIEW),
            createdAt: message.createdAt,
          }))
        : [];
    const running = activeTurnId !== null || (mayHaveDeliveries && this.#mailbox.laneActive(task.agentId, task.taskId));
    const state =
      task.closedAt !== null ? "closed" : running ? "running" : queuedMessages.length > 0 ? "queued" : "idle";
    const launch = activeTurnId && task.origin === "agent" ? this.#mailbox.launchedTaskDelivery(task.taskId) : null;
    const steps = launch
      ? snapshot?.messages.findLast((message) => message.turnId === activeTurnId && message.plan)?.plan?.steps
      : undefined;
    // A chat of its own does not show as a worker of the chat that asked for it.
    const worker =
      task.purpose !== "independent" &&
      launch?.agentTaskRequest &&
      launch.delivery.sender.kind === "agent" &&
      launch.delivery.status === "running" &&
      launch.delivery.turnId === activeTurnId
        ? {
            parentAgentId: launch.delivery.sender.agentId,
            parentThreadId: launch.agentTaskRequest.threadId,
            step: (steps?.findIndex((step) => step.status === "inProgress") ?? -1) + 1,
            total: steps?.length ?? 0,
          }
        : null;
    const hold = state === "queued" ? publicHold(this.#hooks.hold(task.agentId, task.taskId)) : null;
    return {
      id: task.taskId,
      agentId: task.agentId,
      threadId: task.threadId,
      origin: task.origin,
      title: task.title,
      state,
      outcome: task.outcome,
      hold,
      activeTurnId,
      worker,
      parent,
      purpose: task.purpose,
      progress: activeProgress?.detail ?? null,
      ...(activeTurnId ? { activity: activeProgress?.activity ?? "working" } : {}),
      error: task.outcome === "failed" ? task.error : null,
      queuedMessages,
      queue: queuedMessages.length > 0 ? this.#mailbox.taskQueue(task.agentId, task.taskId) : [],
      // An answer to an archived thread goes to the agent's own chat, so only an open thread waits.
      awaitedReplies: awaited.flatMap(({ taskId, messageId, recipientAgentId, status }) =>
        (taskId === task.taskId || taskId === task.threadId) && task.closedAt === null
          ? [{ messageId, recipientAgentId, status }]
          : [],
      ),
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      closedAt: task.closedAt,
      branch: this.#publicBranch(task),
      routineId: task.routineId,
      runtime: task.runtime,
      ...(task.pendingRuntime !== undefined ? { pendingRuntime: task.pendingRuntime } : {}),
      runOn: task.runOn,
    };
  }

  /**
   * The chat that shows internal work, or that asked for a chat of its own. Null when no chat did, or when the
   * agent of that chat or the side thread itself was deleted. An own chat with no conversation yet has the id of
   * its agent as its thread.
   */
  #publicParent(parent: AgentThreadParent | null): AgentTaskParent | null {
    const agent = parent && this.#hooks.agent(parent.agentId);
    if (!parent || !agent) return null;
    if (parent.threadId === null)
      return {
        parentAgentId: agent.id,
        parentTaskId: null,
        parentThreadId: agent.threadId ?? agent.id,
        parentTitle: null,
      };
    const thread = this.#store.taskForThread(parent.threadId);
    return (
      thread && {
        parentAgentId: agent.id,
        parentTaskId: thread.taskId,
        parentThreadId: thread.threadId,
        parentTitle: thread.title,
      }
    );
  }

  /** The source is a task id, or null for the agent's own chat. A deleted source keeps its thread id. */
  #publicBranch(task: AgentThreadRecord): AgentTaskBranch | null {
    if (!task.branch) return null;
    const { sourceThreadId, sourceMessageId, throughMessageId } = task.branch;
    if (this.#hooks.agent(task.agentId)?.threadId === sourceThreadId)
      return { sourceTaskId: null, sourceTitle: null, sourceMessageId, throughMessageId };
    const source = this.#store.taskForThread(sourceThreadId);
    return {
      sourceTaskId: source?.taskId ?? sourceThreadId,
      sourceTitle: source?.title ?? null,
      sourceMessageId,
      throughMessageId,
    };
  }
}

/** The files of the copied messages: attachments and voice recordings. */
function branchFiles(messages: readonly ConversationMessage[]): AttachmentSummary[] {
  return messages.flatMap((message) => [
    ...(message.attachments ?? []),
    ...(message.voiceRecording ? [message.voiceRecording] : []),
  ]);
}

/** Room for " #9999" after the source title. */
const BRANCH_NUMBER_ROOM = 6;

/**
 * The title of a branch of a side thread: the source title, then the next number after those that the
 * agent's threads already use, from #2.
 */
function branchTitle(sourceTitle: string, titles: readonly string[]): string {
  const room = INPUT_LIMITS.agentTaskTitle - BRANCH_NUMBER_ROOM;
  const root = sourceTitle.length > room ? `${sourceTitle.slice(0, room - 1)}…` : sourceTitle;
  const prefix = `${root} #`;
  let last = 1;
  for (const title of titles) {
    const number = title.startsWith(prefix) ? title.slice(prefix.length) : "";
    if (/^\d{1,4}$/.test(number)) last = Math.max(last, Number(number));
  }
  return `${prefix}${last + 1}`;
}

function startedTaskResult(task: AgentThreadRecord): PokebotsToolResponse {
  return pokebotsToolResult({
    taskId: task.taskId,
    title: task.title,
    note: "The task runs in its own conversation, and the user follows it from the chat that started it. Its result stays in the task: you do not receive it here. Tell the user in one sentence that the task started, and continue with other work or end your turn.",
  });
}

function launchedTaskResult(task: AgentThreadRecord): PokebotsToolResponse {
  return pokebotsToolResult({
    threadId: task.threadId,
    agentId: task.agentId,
    title: task.title,
    note: "The task is queued in its own thread. Continue your work or end your turn. Pokebots posts the result in this chat. Use pokebots.stop_agent_task with this threadId to stop it.",
  });
}

/** The drain names more reasons than the user needs: the ones a task cannot change become "agent-busy". */
function publicHold(reason: string | null): AgentTaskHold | null {
  switch (reason) {
    // The providers start, restart, or cannot start at all: no task hold names that, so none shows (#8915).
    case null:
    case "providers-not-ready":
    // A routine run waits for its provider to start again (#6751).
    case "provider-start":
      return null;
    case "task-limit":
      return "task-limit";
    case "agent-client-changing":
    // The provider replaces its CLI after the running turns, and the agent's process starts again on it (#8915).
    case "provider-cli-replaced":
    // The computer that runs the session restarts into an update, and the session continues there.
    case "runner-away":
      return "agent-restarting";
    case "usage-limit":
      return "usage-limit";
    case "machine":
      return "server-busy";
    case "one-turn":
      return "one-turn";
    default:
      return "agent-busy";
  }
}
