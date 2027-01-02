import { type AgentProviderId, agentProviderDescriptor, isAgentProvider } from "./agent-providers";
import { INPUT_LIMITS } from "./input-limits";
import { type AgentModelId, type AgentReasoningEffort, isAgentModel, isReasoningEffort } from "./ipc-agent-identity";
import { isProviderAccountId } from "./ipc-agent-status";
import { integerInRange, isBoundedString, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import {
  type ConversationReadState,
  type ConversationSnapshot,
  isConversationReadState,
  isConversationSnapshot,
} from "./ipc-conversations";
import { isQueueDelivery, type QueueDelivery } from "./ipc-queue";
import { isDynamicRecord, isOneOf } from "./runtime-values";

/**
 * The most tasks of one agent that run a turn at the same time by the agent's own limit, next to its
 * own chat. Frozen by `agent-task-limit-v1`, `agent-tasks-v1` and the instance archive.
 */
export const AGENT_TASK_LIMIT_MAX = 4;
/**
 * The most that an owner or admin can set as the host default for agents with no limit of their own
 * (`HostTurnLimits.agentTaskLimit`, `host-turn-limits-v1`).
 */
export const HOST_AGENT_TASK_LIMIT_MAX = 64;
/**
 * The built-in task limit of an agent that has no limit of its own, when the host sets no default.
 * Pokebots: the highest host default, so agents run many side threads unless an owner sets less.
 */
export const AGENT_TASK_LIMIT_DEFAULT = 64;

export function isAgentTaskLimit(value: unknown): value is number {
  return integerInRange(value, 1, AGENT_TASK_LIMIT_MAX);
}

/** A host default task limit, or a limit that follows it. */
export function isHostAgentTaskLimit(value: unknown): value is number {
  return integerInRange(value, 1, HOST_AGENT_TASK_LIMIT_MAX);
}

/**
 * How many tasks of the agent run a turn at the same time. A provider that runs one turn at a time
 * runs one task, and the agent's own chat waits for it. `hostDefault` is the limit of an agent that
 * has no limit of its own.
 */
export function agentTaskLimit(
  agent: { provider: AgentProviderId; taskLimit?: number },
  hostDefault: number = AGENT_TASK_LIMIT_DEFAULT,
): number {
  if (!agentProviderDescriptor(agent.provider).concurrentTurns) return 1;
  return agent.taskLimit ?? hostDefault;
}

export const AGENT_TASK_STATES = ["running", "queued", "idle", "closed"] as const;
export type AgentTaskState = (typeof AGENT_TASK_STATES)[number];

export const AGENT_TASK_ACTIVITIES = [
  "thinking",
  "testing",
  "reading",
  "editing",
  "running",
  "searching",
  "working",
] as const;
export type AgentTaskActivity = (typeof AGENT_TASK_ACTIVITIES)[number];

export function isAgentTaskActivity(value: unknown): value is AgentTaskActivity {
  return isOneOf(AGENT_TASK_ACTIVITIES, value);
}

/**
 * Why the next message of a task waits:
 * - `task-limit`: the agent already runs as many tasks as the limit that a person set allows.
 * - `agent-restarting`: the agent's provider process restarts after another turn ends.
 * - `usage-limit`: the provider plan refused a turn, and the agent waits for the reset.
 * - `server-busy`: the computer runs as many turns as its memory allows.
 * - `agent-busy`: other agent work holds the agent, for example a profile save or a routine.
 * - `one-turn`: the provider runs one turn at a time, and another turn of the agent runs.
 */
export const AGENT_TASK_HOLDS = [
  "task-limit",
  "agent-restarting",
  "usage-limit",
  "server-busy",
  "agent-busy",
  "one-turn",
] as const;
export type AgentTaskHold = (typeof AGENT_TASK_HOLDS)[number];

export const AGENT_TASK_OUTCOMES = ["completed", "failed", "interrupted"] as const;
export type AgentTaskOutcome = (typeof AGENT_TASK_OUTCOMES)[number];

/** The most characters of a queued message that a task row shows. */
export const AGENT_TASK_QUEUED_PREVIEW = 500;

/** The states of a request whose answer has not come back yet. */
export const AGENT_TASK_AWAITED_STATES = ["queued", "starting", "running"] as const;

/** A request that the agent sent from a task to another agent, whose answer has not come back yet. */
export interface AgentTaskAwaitedReply {
  messageId: string;
  recipientAgentId: string;
  status: (typeof AGENT_TASK_AWAITED_STATES)[number];
}

export function isAgentTaskAwaitedReply(value: unknown): value is AgentTaskAwaitedReply {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.messageId) &&
    isIdentifier(value.recipientAgentId) &&
    isOneOf(AGENT_TASK_AWAITED_STATES, value.status)
  );
}

/** A message that waits to start in a task. */
export interface AgentTaskQueuedMessage {
  deliveryId: string;
  /** The start of the message, at most `AGENT_TASK_QUEUED_PREVIEW` characters. */
  text: string;
  createdAt: string;
}

/**
 * The provider, model and reasoning effort that one side thread runs on instead of its agent's. The
 * agent's own chat and every thread with no such choice keep the agent's runtime. The agent keeps its
 * identity, workspace and memories whatever a thread picks. A joined server sends it through the
 * optional `agent-thread-runtime-v1` capability.
 */
export interface AgentTaskRuntime {
  provider: AgentProviderId;
  model: AgentModelId;
  reasoningEffort: AgentReasoningEffort;
  /**
   * The provider account that the thread chose for itself; `DEFAULT_PROVIDER_ACCOUNT_ID` is the provider's
   * own sign-in. The thread never runs on another account while it is set. Absent means no choice: the
   * agent's account on the agent's provider, and the own sign-in of another provider. A joined server
   * sends it through the optional `agent-thread-account-v1` capability, to an owner or admin only.
   */
  providerAccountId?: string;
}

export function isAgentTaskRuntime(value: unknown): value is AgentTaskRuntime {
  return (
    isDynamicRecord(value) &&
    isAgentProvider(value.provider) &&
    isAgentModel(value.model) &&
    isReasoningEffort(value.reasoningEffort) &&
    (value.providerAccountId === undefined || isProviderAccountId(value.providerAccountId))
  );
}

/**
 * Changes the runtime of one side thread. `inherit` returns the thread to its agent's runtime and
 * excludes the other fields. A provider change names the model too. A change of the model or the
 * effort alone keeps the thread's other choices (or the agent's, for a thread that follows its agent).
 * `providerAccountId` comes with a provider: an account sets it, and null removes the thread's own
 * account. Without it, the thread keeps its account on the same provider and drops it on another one.
 */
export interface UpdateAgentTaskRuntimeInput extends AgentTaskInput {
  provider?: AgentProviderId;
  model?: AgentModelId;
  reasoningEffort?: AgentReasoningEffort;
  providerAccountId?: string | null;
  inherit?: boolean;
  /** Cancels a waiting change without touching the current choice. */
  cancelPending?: boolean;
}

/** The account that a runtime change leaves the thread with, or undefined for no account of its own. */
export function changedThreadAccount(
  input: Pick<UpdateAgentTaskRuntimeInput, "provider" | "providerAccountId">,
  current: AgentTaskRuntime | null | undefined,
): string | undefined {
  if (input.providerAccountId !== undefined) return input.providerAccountId ?? undefined;
  return input.provider === undefined || input.provider === current?.provider ? current?.providerAccountId : undefined;
}

/**
 * A second conversation of one agent. The agent keeps its identity, workspace and memories; the task
 * has its own thread, provider session, progress and stop. A joined server sends its tasks through the
 * optional `agent-tasks-v1` capability, in the frozen bounds of `team-protocol/agent-tasks-v1.ts`.
 */
export interface AgentTask {
  /** Only the original start_agent_task delivery, while running. */
  worker?: { parentAgentId: string; parentThreadId: string; step: number; total: number } | null;
  /**
   * The chat that started this thread as a worker (`start_agent_task`). It stays after the turn ends,
   * unlike `worker`. Null for a thread that no chat started. A joined server sends it through
   * `agent-thread-lineage-v1`; the frozen `agent-tasks-v1` routes do not.
   */
  parent?: AgentTaskParent | null;
  /**
   * What an agent made this thread for. `internal` belongs to its `parent` chat: a client shows it there
   * and leaves it out of the chat lists, the search and the counts. `independent` is a chat of its own that
   * names the chat that asked for it. Null is any other thread. Absent from a server without
   * `agent-thread-purpose-v1`, whose threads all stay visible.
   */
  purpose?: AgentTaskPurpose | null;
  id: string;
  agentId: string;
  threadId: string;
  /** `agent`: the agent started it with its `start_task` tool. */
  origin: "user" | "agent";
  title: string;
  state: AgentTaskState;
  /** The end of the last turn. Null before the first turn ends. */
  outcome: AgentTaskOutcome | null;
  /** Set only when `state` is `queued`. */
  hold: AgentTaskHold | null;
  activeTurnId: string | null;
  /** What the running turn does now, as the agent's own chat shows it. Null when no turn runs. */
  progress: string | null;
  /** The current activity of the running turn. */
  activity?: AgentTaskActivity | undefined;
  /** What the provider reported, redacted, when the last turn failed. Null when it reported nothing. */
  error: string | null;
  /** The messages that wait to start in this task, oldest first. */
  queuedMessages: AgentTaskQueuedMessage[];
  /**
   * The same messages in full, with their files and state, for the queue of the thread. Only this
   * computer sends it: the frozen `agent-tasks-v1` routes carry `queuedMessages` alone.
   */
  queue?: QueueDelivery[];
  /**
   * The requests that the agent sent from this task and that wait for their answer. A joined server
   * sends them through `agent-thread-requests-v1`; the frozen `agent-tasks-v1` routes do not.
   */
  awaitedReplies?: AgentTaskAwaitedReply[];
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  /**
   * Set when the thread is a branch: a copy of another conversation of the agent up to one turn.
   * Absent from a server that cannot branch, and never sent on the frozen `agent-tasks-v1` routes.
   */
  branch?: AgentTaskBranch | null;
  /**
   * Set when the thread takes the runs of one routine of the agent. Absent from an older server, and
   * never sent on the frozen `agent-tasks-v1` routes.
   */
  routineId?: string | null;
  /**
   * The runtime this thread chose for itself. Absent or null means it runs on its agent's provider,
   * model and effort. Absent from a server that cannot set it, and never sent on the frozen
   * `agent-tasks-v1` routes.
   */
  runtime?: AgentTaskRuntime | null;
  /** Absent with no waiting change. Null means use the agent’s model after this turn. */
  pendingRuntime?: AgentTaskRuntime | null;
  /**
   * The runner that runs this thread's agent process (`agent-thread-placement-v1`). Absent or null means
   * the home server. Never sent on the frozen `agent-tasks-v1` routes: a joined client reads the
   * placement list and lays it over the tasks.
   */
  runOn?: string | null;
  /**
   * The delivery id of the first message, returned only when starting a local thread.
   * The frozen agent-tasks-v1 response omits this field.
   */
  firstMessageId?: string;
}

export const AGENT_TASK_PURPOSES = ["internal", "independent"] as const;
export type AgentTaskPurpose = (typeof AGENT_TASK_PURPOSES)[number];

/** The chat that started a worker. */
export interface AgentTaskParent {
  parentAgentId: string;
  /** The parent side thread, or null for the parent agent's own chat. The id stays when the thread is deleted. */
  parentTaskId: string | null;
  parentThreadId: string;
  /** The title of the parent side thread. Null for the agent's own chat and for a deleted thread. */
  parentTitle: string | null;
}

/** Where a branch was copied from. */
export interface AgentTaskBranch {
  /** The source side thread, or null for the agent's own chat. The id stays when the source is deleted. */
  sourceTaskId: string | null;
  /**
   * The title of the source side thread when the host read the link. Null for the agent's own chat and
   * for a deleted source. The task list can leave out an archived source, so its title comes from here.
   */
  sourceTitle: string | null;
  /** The message in the source that the person branched from. */
  sourceMessageId: string;
  /** The last copied message in the branch. The copied history ends after it. */
  throughMessageId: string;
}

export interface AgentTasksSnapshot {
  agentId: string;
  /** The open tasks first, then the newest closed ones. */
  tasks: AgentTask[];
  /** How many tasks can run a turn at the same time. `AGENT_TASK_LIMIT_MAX` also stands for no limit. */
  limit: number;
}

export interface StartAgentTaskInput {
  agentId: string;
  text: string;
  attachmentDraftIds?: string[];
  clientMessageId?: string;
  /**
   * The runtime of the new thread, set before its first turn starts. Absent means the thread follows
   * its agent. A host that cannot set it ignores nothing: the client sends it only with the capability.
   */
  runtime?: AgentTaskRuntime;
  /**
   * The runner for the new thread, set before its first turn starts. Null means the home server, as a
   * person chose it. Absent means no choice: the host uses Auto (an older host uses its home).
   * AUTO_MACHINE_ID asks a host with agent-thread-auto-v1 to choose once.
   */
  runOn?: string | null;
}

/** Moves a queued message of the agent's own chat into a new task. */
export interface RunQueuedMessageAsTaskInput {
  agentId: string;
  deliveryId: string;
}

export interface AgentTaskInput {
  agentId: string;
  taskId: string;
}

/** The older messages of a side thread: the page before a message that its view holds. */
export interface ReadAgentTaskPageInput extends AgentTaskInput {
  beforeMessageId: string;
  /**
   * 0 to 100: a target. The page has whole turns, so it can have more or fewer messages, and never more
   * than 100; a turn of more than 100 messages is split over pages. With 0, the page has no messages and tells only whether the thread has older ones.
   */
  limit: number;
}

/** A page of the older messages of a side thread, oldest first. */
export interface AgentTaskPage {
  conversation: ConversationSnapshot;
  /** The thread has messages before this page. */
  hasOlder: boolean;
}

export function isAgentTaskPage(value: unknown): value is AgentTaskPage {
  return isDynamicRecord(value) && isConversationSnapshot(value.conversation) && typeof value.hasOlder === "boolean";
}

/** The messages of a side thread around one of its messages: the thread opens at that message. */
export interface ReadAgentTaskAroundInput extends AgentTaskInput {
  messageId: string;
  /** 1 to 100: a target, as for a page. About half of the messages come before the message. */
  limit: number;
}

/** A part of a side thread around one message, oldest first. It has no messages when the thread does not hold the message. */
export interface AgentTaskWindow extends AgentTaskPage {
  /** The thread has messages after this part: it does not reach the latest message. */
  hasNewer: boolean;
}

export function isAgentTaskWindow(value: unknown): value is AgentTaskWindow {
  return isAgentTaskPage(value) && isDynamicRecord(value) && typeof value.hasNewer === "boolean";
}

/**
 * Makes a side thread with a copy of a conversation of the agent through the turn of `messageId`, the
 * last agent message of a finished turn. The source must have no running turn.
 */
export interface BranchAgentTaskInput {
  agentId: string;
  /** The source side thread, or null for the agent's own chat. */
  taskId: string | null;
  messageId: string;
  /** A new id for each branch action. A retry with the same id returns the same branch. */
  requestId: string;
}

/** A person's new title for a side thread. */
export interface RenameAgentTaskInput extends AgentTaskInput {
  title: string;
}

/** Moves the person's read mark of a side thread to a message of that thread. */
export interface MarkAgentTaskReadInput extends AgentTaskInput {
  throughMessageId: string;
}

/** The person's read mark of one side thread, by its task id. */
export interface AgentTaskReadState extends ConversationReadState {
  taskId: string;
}

export function isAgentTaskReadState(value: unknown): value is AgentTaskReadState {
  return isDynamicRecord(value) && isIdentifier(value.taskId) && isConversationReadState(value);
}

/**
 * A thread title that a person writes, trimmed: one line with no control, line or paragraph separator
 * characters. Null when the value is not a valid title. IPC and the Team API use this one rule.
 */
export function agentThreadTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.trim();
  return title && title.length <= INPUT_LIMITS.agentTaskTitle && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(title) ? title : null;
}

function isAgentTaskQueuedMessage(value: unknown): value is AgentTaskQueuedMessage {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.deliveryId) &&
    isBoundedString(value.text, AGENT_TASK_QUEUED_PREVIEW) &&
    isBoundedString(value.createdAt, 160)
  );
}

export function isAgentTask(value: unknown): value is AgentTask {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isIdentifier(value.agentId) &&
    isIdentifier(value.threadId) &&
    (value.worker == null ||
      (isDynamicRecord(value.worker) &&
        isIdentifier(value.worker.parentAgentId) &&
        isIdentifier(value.worker.parentThreadId) &&
        Number.isSafeInteger(value.worker.step) &&
        Number.isSafeInteger(value.worker.total))) &&
    (value.parent == null || isAgentTaskParent(value.parent)) &&
    (value.purpose == null || isOneOf(AGENT_TASK_PURPOSES, value.purpose)) &&
    (value.origin === "user" || value.origin === "agent") &&
    isBoundedString(value.title, INPUT_LIMITS.agentTaskTitle) &&
    isOneOf(AGENT_TASK_STATES, value.state) &&
    (value.outcome === null || isOneOf(AGENT_TASK_OUTCOMES, value.outcome)) &&
    (value.hold === null || isOneOf(AGENT_TASK_HOLDS, value.hold)) &&
    (value.activeTurnId === null || isIdentifier(value.activeTurnId)) &&
    (value.activity === undefined || isAgentTaskActivity(value.activity)) &&
    (value.progress === null || isBoundedString(value.progress, INPUT_LIMITS.agentTaskProgress)) &&
    (value.error === null || isBoundedString(value.error, INPUT_LIMITS.agentTaskError)) &&
    Array.isArray(value.queuedMessages) &&
    value.queuedMessages.every(isAgentTaskQueuedMessage) &&
    (value.queue === undefined || (Array.isArray(value.queue) && value.queue.every(isQueueDelivery))) &&
    (value.awaitedReplies === undefined ||
      (Array.isArray(value.awaitedReplies) && value.awaitedReplies.every(isAgentTaskAwaitedReply))) &&
    isBoundedString(value.createdAt, 160) &&
    isBoundedString(value.updatedAt, 160) &&
    (value.closedAt === null || isBoundedString(value.closedAt, 160)) &&
    (value.branch === undefined || value.branch === null || isAgentTaskBranch(value.branch)) &&
    (value.routineId === undefined || value.routineId === null || isIdentifier(value.routineId)) &&
    // Read with `isAgentTaskRuntime`: a provider that this build does not know must not fail the whole list.
    (value.runtime === undefined || value.runtime === null || isDynamicRecord(value.runtime)) &&
    (value.pendingRuntime == null || isAgentTaskRuntime(value.pendingRuntime)) &&
    (value.runOn === undefined || value.runOn === null || isIdentifier(value.runOn)) &&
    (value.firstMessageId === undefined || isIdentifier(value.firstMessageId))
  );
}

export function isAgentTaskParent(value: unknown): value is AgentTaskParent {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.parentAgentId) &&
    (value.parentTaskId === null || isIdentifier(value.parentTaskId)) &&
    isIdentifier(value.parentThreadId) &&
    isNullableBoundedString(value.parentTitle, INPUT_LIMITS.agentTaskTitle)
  );
}

export function isAgentTaskBranch(value: unknown): value is AgentTaskBranch {
  return (
    isDynamicRecord(value) &&
    (value.sourceTaskId === null || isIdentifier(value.sourceTaskId)) &&
    isNullableBoundedString(value.sourceTitle, INPUT_LIMITS.agentTaskTitle) &&
    isIdentifier(value.sourceMessageId) &&
    isIdentifier(value.throughMessageId)
  );
}

export function isAgentTasksSnapshot(value: unknown): value is AgentTasksSnapshot {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.agentId) &&
    Array.isArray(value.tasks) &&
    value.tasks.length <= INPUT_LIMITS.agentTasks &&
    value.tasks.every(isAgentTask) &&
    isHostAgentTaskLimit(value.limit)
  );
}
