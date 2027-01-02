import {
  type AgentEvent,
  type AgentTask,
  type AgentTaskRuntime,
  type AgentTasksSnapshot,
  AUTO_MACHINE_ID,
  type ConversationSnapshot,
  changedThreadAccount,
  isQueuedMessageReceipt,
  type UpdateAgentTaskRuntimeInput,
} from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import { isAgentTaskActive } from "@pokebots/team-client/agent-tasks";
import { agentsOfLostParents, isInternalTask, purposeMayChange } from "@pokebots/team-client/chat-lineage";
import { isHostDisconnect } from "@pokebots/team-client/planned-restart-window";
import { retryOperationIds } from "@pokebots/team-client/retry-operation-id";
import { currentText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, createStore, onCleanup, type StoreSetter, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { desktopAnalytics } from "../../analytics";
import { isConnectionLoss } from "../../connection-loss";
import { measureUiClickToPaint } from "../../renderer-timing";
import { isRoutineSteerRefusal } from "../../routine-steer-refusal";
import { createScopeGuard } from "../../scope-lifetime";
import type { ThreadSendResult } from "../conversation/conversation-types";
import type { AgentTasksPort } from "./agent-tasks-port";
import { createBackgroundReads } from "./background-reads";
import { createSessionPlacements } from "./session-placement-state";

/**
 * The thread lists that load at the same time in the background. Each list is a few requests one after
 * the other, so this is also the number of background requests in flight.
 */
const BACKGROUND_LIST_READS = 3;

/** A model choice whose answer did not come, with no reconnect to wait for, goes out again after this time. */
const RUNTIME_RETRY_MS = 20_000;
/** How often it goes out again by itself before the thread shows its old model. */
const RUNTIME_RETRY_LIMIT = 3;

/** The shortest time between two reads of a running thread's waiting model change. */
const PENDING_RUNTIME_READ_MS = 15_000;

/** A read of the thread list of one agent. */
interface ListRequest {
  progressChanged: boolean;
  /** The tasks that an action made during the read. The answer can be older than they are. */
  remembered: AgentTask[];
}

/** The model choice of one side thread on its way to the host. Only the newest choice waits behind it. */
interface RuntimeSave {
  sent: UpdateAgentTaskRuntimeInput;
  next: UpdateAgentTaskRuntimeInput | null;
  /** The answer got lost. The choice goes out again, after the reconnect when the link dropped. */
  lost: boolean;
  retries: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  done: Promise<boolean>;
  settle: (saved: boolean) => void;
}

/** One change after another: a later part takes the place of the same part before it. */
function mergeRuntimeInput(
  before: UpdateAgentTaskRuntimeInput,
  after: UpdateAgentTaskRuntimeInput,
): UpdateAgentTaskRuntimeInput {
  if (after.inherit || before.inherit || after.cancelPending || before.cancelPending) return after;
  const merged = { ...before, ...after };
  // An account belongs to its provider: a change to another provider drops the account chosen before it.
  if (
    before.providerAccountId &&
    after.providerAccountId === undefined &&
    after.provider !== undefined &&
    after.provider !== before.provider
  )
    merged.providerAccountId = null;
  return merged;
}

/** The runtime that a change gives: null returns the thread to its agent. Undefined when a part is not known. */
function chosenRuntime(
  input: UpdateAgentTaskRuntimeInput,
  current: AgentTaskRuntime | null | undefined,
): AgentTaskRuntime | null | undefined {
  if (input.inherit) return null;
  if (input.cancelPending) return current;
  const provider = input.provider ?? current?.provider;
  const model = input.model ?? current?.model;
  const reasoningEffort = input.reasoningEffort ?? current?.reasoningEffort;
  if (!provider || !model || !reasoningEffort) return undefined;
  const providerAccountId = changedThreadAccount(input, current);
  return { provider, model, reasoningEffort, ...(providerAccountId ? { providerAccountId } : {}) };
}

export type AgentTaskEvent = Extract<
  AgentEvent,
  { type: "agent-tasks-changed" | "agent-task-conversation" | "agent-task-conversation-delta" }
>;

/** A task event of a host. Other events do not change a side thread. */
export function isAgentTaskEvent(event: { type: string }): event is AgentTaskEvent {
  return (
    event.type === "agent-tasks-changed" ||
    event.type === "agent-task-conversation" ||
    event.type === "agent-task-conversation-delta"
  );
}

export interface AgentTaskLists {
  snapshots: Record<string, AgentTasksSnapshot>;
  unread: Record<string, Record<string, number>>;
}

/** Keep fields that the released task event leaves to the list response. */
export function mergeTaskList(
  snapshot: AgentTasksSnapshot,
  previous: AgentTasksSnapshot | undefined,
  /**
   * The snapshot is an event of a host that says what each thread is for (`agent-thread-purpose-v1`). Its
   * list says it, and its events do not. False for a list: a thread with no purpose in it shows.
   */
  purposed = false,
) {
  const stored = new Map(previous?.tasks.map((task) => [task.id, task]));
  let staleQueue = false;
  /** A known thread can have another purpose now. */
  let stalePurpose = false;
  /** New threads that can be internal work. They have no row until the list says what they are for. */
  const unplaced: AgentTask[] = [];
  const tasks = snapshot.tasks.flatMap((task) => {
    const held = stored.get(task.id);
    if (purposed && !held && task.origin === "agent" && task.purpose === undefined) {
      unplaced.push(task);
      return [];
    }
    if (
      task.worker === undefined &&
      task.origin === "agent" &&
      task.activeTurnId &&
      task.activeTurnId !== held?.activeTurnId
    )
      staleQueue = true;
    if (!held) return task;
    if (purposed && purposeMayChange(held, task)) stalePurpose = true;
    const next = { ...task };
    if (task.worker === undefined && held.worker && task.activeTurnId === held.activeTurnId)
      next.worker = { ...held.worker };
    if (task.parent === undefined && held.parent) next.parent = { ...held.parent };
    if (task.purpose === undefined && held.purpose !== undefined) next.purpose = held.purpose;
    if (task.branch === undefined && held.branch) next.branch = { ...held.branch };
    // A remote event carries no own model: keep the one that the last list gave.
    if (task.runtime === undefined && held.runtime) next.runtime = { ...held.runtime };
    if (task.runtime === undefined && held.pendingRuntime !== undefined)
      next.pendingRuntime = held.pendingRuntime === null ? null : { ...held.pendingRuntime };
    if (task.queue === undefined && held.queue) {
      const waiting = new Set(task.queuedMessages.map((message) => message.deliveryId));
      next.queue = held.queue.filter((delivery) => waiting.has(delivery.id)).map((delivery) => ({ ...delivery }));
      if (queuedKey(task) !== queuedKey(held)) staleQueue = true;
    }
    if (task.awaitedReplies === undefined && held.awaitedReplies) {
      next.awaitedReplies = held.awaitedReplies.map((reply) => ({ ...reply }));
      // A turn that ends can have sent a request, and a turn that starts can read an answer. A queued
      // request starts, or a person cancels it, with no change of the thread's state.
      const changed = task.state !== held.state && (task.state === "idle" || held.awaitedReplies.length > 0);
      if (changed || held.awaitedReplies.some((reply) => reply.status === "queued")) staleQueue = true;
    }
    return next;
  });
  return { tasks, staleQueue, stalePurpose, unplaced };
}

/** What the waiting messages of a task are, as each list of the task gives them. */
function queuedKey(task: AgentTask): string {
  return JSON.stringify(task.queuedMessages.map((message) => [message.deliveryId, message.text]));
}

/** What a waiting model change follows: the turns of the threads. */
function taskTurnKey(snapshot: AgentTasksSnapshot): string {
  return snapshot.tasks.map((task) => `${task.id}:${task.state}:${task.activeTurnId ?? ""}`).join("|");
}

export function taskUnreadKey(snapshot: AgentTasksSnapshot): string {
  return snapshot.tasks.map((task) => `${task.id}:${task.state}:${task.outcome}:${task.updatedAt}`).join("|");
}

/** The revision of a saved copy. Each live revision is above it. */
export const SAVED_REVISION = -1;

interface AgentTasksState {
  conversations: Record<string, ConversationSnapshot>;
  /**
   * The copy that this computer keeps of a joined server's thread. A thread shows it until its live
   * conversation comes. It is apart from `conversations`, so no change, count or read mark uses it.
   */
  saved: Record<string, ConversationSnapshot>;
  history: Record<string, TaskHistory>;
}

/**
 * A thread's messages outside the loaded ones. The read of a thread gives only its newest messages,
 * so a long thread reads the older ones page by page. A jump to an old message reads only the part of
 * the thread around it: the thread then does not reach its latest message until it reads it again.
 */
interface TaskHistory {
  /** The server has messages before the oldest loaded one. */
  hasOlder: boolean;
  /** The loaded messages are a part around an old message: the server has messages after them. */
  hasNewer: boolean;
  /** A page read is in progress. */
  loading: boolean;
  /** A read of the latest messages, in the place of the part, is in progress. */
  loadingLatest?: boolean;
  /** The thread holds pages that it read, before the newest messages. */
  paged: boolean;
}

/** The most messages that one press of Load older messages reads. */
const OLDER_PAGE_SIZE = 50;

/** The messages around an old message that a jump reads, the most that the route gives. */
const AROUND_LIMIT = 100;

/**
 * The most loaded conversations of threads that no tab shows. The conversation of a thread that was
 * shown longer ago goes, and the thread reads it again when its tab opens.
 */
const HIDDEN_CONVERSATION_LIMIT = 5;

/**
 * A new conversation of a thread that read older pages keeps the messages before its first message.
 * The newest messages move on as messages arrive, so without them a gap opens between the pages. Null
 * when the new conversation does not start inside the held messages: the pages no longer join it.
 */
function withOlderMessages(held: ConversationSnapshot, snapshot: ConversationSnapshot): ConversationSnapshot | null {
  const first = snapshot.messages[0];
  if (!first) return snapshot;
  const index = held.messages.findIndex((message) => message.id === first.id);
  if (index < 0) return null;
  if (index === 0) return snapshot;
  const ids = new Set(snapshot.messages.map((message) => message.id));
  const older = held.messages.slice(0, index).filter((message) => !ids.has(message.id));
  return { ...snapshot, messages: [...older, ...snapshot.messages] };
}

export interface AgentTasksOptions {
  /** Read on each call: tests and stories replace the port per case. */
  port: () => AgentTasksPort;
  activeAgentId: () => string | undefined;
  /** The server moves a queued message to a new thread: this computer, or the `agent-queue-task-v1` route. */
  queuedMessageMovable: () => boolean;
  /** The server has side threads: the `agent-tasks-v1` routes. */
  available: () => boolean;
  /** The server renames and deletes side threads: the `agent-threads-v1` routes. */
  editable: () => boolean;
  /** The server keeps the person's read mark of each side thread: the `agent-thread-reads-v1` routes. */
  readable: () => boolean;
  /**
   * The server copies a conversation into a new thread: this computer, or the `agent-thread-branches-v1`
   * routes. The list of such a server gives the link of each branch; its events do not.
   */
  branchable: () => boolean;
  /** The server takes files in a side thread: this computer, or the `agent-thread-files-v1` routes. */
  filesAccepted: () => boolean;
  /** The server takes a reply to a message of a side thread: this computer, or the `agent-thread-replies-v1` route. */
  repliable: () => boolean;
  /** The server deletes a message of a side thread: this computer, or the `message-delete-v1` routes. */
  messageDeletable: () => boolean;
  /** The server reads the older messages of a side thread: this computer, or the `agent-thread-pages-v1` route. */
  pageable: () => boolean;
  /** The server reads the part of a side thread around one message: this computer, or the `message-pins-v1` route. */
  aroundReadable: () => boolean;
  /**
   * The server lets one side thread run on its own provider, model and effort: this computer, or the
   * `agent-thread-runtime-v1` routes. A server without it changes the model of the whole agent only.
   */
  runtimeSettable: () => boolean;
  /**
   * The user can give one side thread its own provider account: this computer, or an owner or admin of a
   * server with `agent-thread-account-v1`.
   */
  accountSettable?: () => boolean;
  refreshPendingRuntime?: () => boolean;
  /**
   * The port reads the lists of many agents in one request (`agent-tasks-summaries-v1`), so all
   * background reads start together.
   */
  listsPaged?: () => boolean;
  /** The server says what an agent made each thread for: this computer, or the `agent-thread-purpose-v1` routes. */
  purposed?: () => boolean;
  /**
   * The server runs a session on another machine: this computer, or the `agent-thread-placement-v1`
   * routes. A server without it has no Run on menu.
   */
  placeable: () => boolean;
  /** The server chooses a machine on the first send of a new chat. */
  autoPlaceable: () => boolean;
  /**
   * A change of this value reads the lists of the active agent and of each agent with a running thread
   * again, for example when the agent starts again.
   */
  reloadKey: () => unknown;
  lists?: [AgentTaskLists, StoreSetter<AgentTaskLists>];
}

/**
 * The side threads of each agent on one server: their list, the conversation of each opened thread,
 * and the thread actions. A side thread is a task of the `agent-tasks-v1` routes. Only the active
 * agent's list loads; an `agent-tasks-changed` event updates any agent. Make it in the owner of the
 * server: a reply that arrives after that owner ends changes nothing.
 */
export function createAgentTasks(options: AgentTasksOptions) {
  const {
    port,
    activeAgentId,
    queuedMessageMovable,
    available,
    editable,
    readable,
    branchable,
    filesAccepted,
    repliable,
    messageDeletable,
    pageable,
    aroundReadable,
    runtimeSettable,
    placeable,
  } = options;
  const scopeIsCurrent = createScopeGuard();
  const backgroundReads = createBackgroundReads(() =>
    untrack(() => options.listsPaged?.()) ? Number.POSITIVE_INFINITY : BACKGROUND_LIST_READS,
  );
  onCleanup(backgroundReads.clear);
  const [lists, setLists] = options.lists ?? createStore<AgentTaskLists>({ snapshots: {}, unread: {} });
  const [state, setState] = createStore<AgentTasksState>({ conversations: {}, saved: {}, history: {} });
  const placements = createSessionPlacements({
    port: () => (placeable() ? port().placement : undefined),
    scopeIsCurrent,
  });
  const autoPlaceable = () => placeable() && options.autoPlaceable();
  // A reconnect or a start of the agent can change the machines (a runner that came online), and a read
  // that failed while the server was away should not wait for its retry.
  createEffect(options.reloadKey, () => placements.invalidate());
  const [taskSends, setTaskSends] = createSignal<ReadonlyMap<string, symbol>>(new Map());
  function finishTaskSend(taskId: string, token?: symbol): void {
    setTaskSends((current) => {
      const pending = current.get(taskId);
      if (!pending || (token && pending !== token)) return current;
      const next = new Map(current);
      next.delete(taskId);
      return next;
    });
  }
  const listRequests = new Map<string, ListRequest>();
  const readRequests = new Map<string, symbol>();
  /** The new threads that wait for a list read, by agent. See `mergeTaskList`. */
  const unplacedTasks = new Map<string, Map<string, AgentTask>>();
  const unreadRequests = new Map<string, number>();
  /** The message that each thread's read mark last moved to, so a redraw does not send the same mark again. */
  const readMarks = new Map<string, string>();
  /** The threads that show a saved copy. A store write shows only after the next flush, so this holds them now. */
  const savedShown = new Set<string>();
  /** The message that the person saw at the end of a saved copy. The mark moves when the live thread has it. */
  const savedReads = new Map<string, string>();
  /** The threads whose mark move did not answer yet. A list read can be older than the move. */
  const marking = new Set<string>();
  /** The threads that a tab shows now. Their conversations stay loaded. */
  let shown: ReadonlySet<string> = new Set();
  /** The threads with a loaded conversation that no tab shows, the one shown longest ago first. */
  const hidden = new Set<string>();
  /**
   * The newest messages of each thread, as the last read or event gave them. When a thread shows a part
   * around an old message, a change that leaves them the same occurred in the older messages.
   */
  const newestMessages = new Map<string, string>();

  /** Keeps the newest messages of a thread. Returns the ones kept before. */
  function rememberNewest(taskId: string, snapshot: ConversationSnapshot): string | undefined {
    const before = newestMessages.get(taskId);
    const newest = snapshot.messages.map((message) => `${message.id}:${message.status}:${message.text.length}`);
    newestMessages.set(taskId, newest.join());
    return before;
  }

  /**
   * Reads the newest messages of a thread that now shows a part around an old message, and keeps them
   * only for the comparison. A read of the newest messages in progress no longer replaces the part.
   */
  function rememberNewestOf(agentId: string, taskId: string): void {
    const request = Symbol();
    readRequests.set(taskId, request);
    const kept = newestMessages.get(taskId);
    void port()
      .readTask({ agentId, taskId })
      .then((snapshot) => {
        // An event that came in meanwhile gave newer ones.
        if (scopeIsCurrent() && readRequests.get(taskId) === request && newestMessages.get(taskId) === kept)
          rememberNewest(taskId, snapshot);
      })
      // Without them, the first change only gives the newest messages.
      .catch(() => undefined);
  }

  /** A late read must not bring back the thread or its list of message signatures. */
  function forgetConversation(taskId: string): void {
    hidden.delete(taskId);
    newestMessages.delete(taskId);
    readRequests.delete(taskId);
  }

  /** Removes the conversations of the hidden threads over the limit, the one shown longest ago first. */
  function dropHiddenConversations(): void {
    const dropped = [...hidden].slice(0, Math.max(0, hidden.size - HIDDEN_CONVERSATION_LIMIT));
    if (dropped.length === 0) return;
    for (const taskId of dropped) forgetConversation(taskId);
    setState((current) => {
      for (const taskId of dropped) {
        delete current.conversations[taskId];
        delete current.history[taskId];
      }
    });
  }

  /** Counts a loaded conversation that no tab shows. An event can load the conversation of such a thread. */
  function keepHiddenConversation(taskId: string): void {
    if (shown.has(taskId) || hidden.has(taskId) || !untrack(() => state.conversations[taskId])) return;
    hidden.add(taskId);
    dropHiddenConversations();
  }

  /**
   * Sets the threads that a tab shows. A thread that a tab no longer shows keeps its conversation until
   * more than the limit of other hidden threads were shown after it.
   */
  function showConversations(taskIds: readonly string[]): void {
    const next = new Set(taskIds);
    for (const taskId of shown) {
      if (next.has(taskId) || !untrack(() => state.conversations[taskId])) continue;
      hidden.delete(taskId);
      hidden.add(taskId);
    }
    for (const taskId of next) hidden.delete(taskId);
    shown = next;
    dropHiddenConversations();
  }

  /**
   * Stores a thread list. A conversation of a thread that the list no longer has goes with it. A task
   * without `branch` keeps the link that the stored list has: an `agent-tasks-changed` event of a joined
   * server does not carry it, and a link does not change. A task without `queue` keeps the stored queue
   * in the same way, but only the messages that still wait. A task without `awaitedReplies` keeps the
   * stored requests while its state stays: a thread sends a request in a turn, and an answer or a note for
   * a failed request starts the thread again. Returns true when a waiting message changed and the stored
   * list had a queue, when a thread became idle, when a thread with requests changed its state, or while
   * a stored request is queued: then only a new read of the list gives the full queue and the current
   * requests. `event` is true for a list from an event, which does not say what a new thread is for.
   */
  function setSnapshot(snapshot: AgentTasksSnapshot, event = false): boolean {
    const ids = new Set(snapshot.tasks.map((task) => task.id));
    const stored = untrack(() => lists.snapshots[snapshot.agentId]);
    const { tasks, staleQueue, stalePurpose, unplaced } = mergeTaskList(
      snapshot,
      stored,
      event && untrack(() => options.purposed?.() ?? false),
    );
    const lostParents = untrack(() => agentsOfLostParents(() => Object.values(lists.snapshots), stored, snapshot));
    const waiting = unplacedTasks.get(snapshot.agentId);
    // One read answers for a new thread. Its next progress lines do not start the read again.
    const newlyUnplaced = unplaced.some((task) => !waiting?.has(task.id));
    if (unplaced.length > 0) unplacedTasks.set(snapshot.agentId, new Map(unplaced.map((task) => [task.id, task])));
    else unplacedTasks.delete(snapshot.agentId);
    for (const task of tasks) {
      if (task.state !== "idle") finishTaskSend(task.id);
    }
    setLists((current) => {
      current.snapshots[snapshot.agentId] = { ...snapshot, tasks };
    });
    setState((current) => {
      for (const [taskId, conversation] of Object.entries(current.conversations)) {
        if (conversation.agentId === snapshot.agentId && !ids.has(taskId)) {
          delete current.conversations[taskId];
          delete current.history[taskId];
          forgetConversation(taskId);
        }
      }
      for (const [taskId, conversation] of Object.entries(current.saved))
        if (conversation.agentId === snapshot.agentId && !ids.has(taskId)) delete current.saved[taskId];
    });
    for (const agentId of lostParents) if (agentId !== snapshot.agentId) void loadTasks(agentId);
    return staleQueue || stalePurpose || newlyUnplaced || lostParents.includes(snapshot.agentId);
  }

  function applySnapshot(snapshot: AgentTasksSnapshot): boolean {
    const request = listRequests.get(snapshot.agentId);
    if (request) {
      if (snapshot.tasks.some((task) => task.runtime !== undefined)) listRequests.delete(snapshot.agentId);
      else request.progressChanged = true;
    }
    return setSnapshot(snapshot, true);
  }

  /**
   * Keeps the newest conversation of a task. A delta raises the revision, so an older snapshot loses. A
   * thread that read older pages keeps them. When its first messages leave the newest ones, the thread
   * has older messages from then on. A part around an old message stays until the newest messages
   * reach it: then they join, and the thread follows its latest message again. A change outside the
   * newest messages, such as a delete on another device, reads the part again.
   */
  function applyConversation(taskId: string, snapshot: ConversationSnapshot): void {
    const stored = state.conversations[taskId];
    if (stored && snapshot.revision < stored.revision) return;
    const before = rememberNewest(taskId, snapshot);
    savedShown.delete(taskId);
    const changedOutside =
      stored !== undefined &&
      state.history[taskId]?.hasNewer === true &&
      snapshot.revision > stored.revision &&
      before === newestMessages.get(taskId);
    setState((current) => {
      delete current.saved[taskId];
      const held = current.conversations[taskId];
      const history = current.history[taskId];
      if (held && history?.hasNewer) {
        const joined = withOlderMessages(held, snapshot);
        if (joined) {
          current.conversations[taskId] = joined;
          history.hasNewer = false;
          history.paged = true;
          return;
        }
        // The newest messages hold the whole part: the thread is whole again.
        const last = held.messages.at(-1);
        if (!last || snapshot.messages.some((message) => message.id === last.id)) {
          current.conversations[taskId] = snapshot;
          history.hasNewer = false;
          history.paged = false;
          return;
        }
        // A gap stays between the part and the newest messages. The part keeps its messages, and
        // takes the state of the thread, such as its running turn.
        current.conversations[taskId] = { ...snapshot, messages: held.messages };
        return;
      }
      if (held && history?.paged) {
        const joined = withOlderMessages(held, snapshot);
        current.conversations[taskId] = joined ?? snapshot;
        if (joined) return;
        // The thread reads its older messages again from the new first message.
        history.paged = false;
        history.hasOlder = true;
        return;
      }
      current.conversations[taskId] = snapshot;
      const first = snapshot.messages[0];
      const moved = held && first ? held.messages.findIndex((message) => message.id === first.id) > 0 : false;
      if (!moved || !pageable()) return;
      if (history) history.hasOlder = true;
      else current.history[taskId] = { hasOlder: true, hasNewer: false, loading: false, paged: false };
    });
    keepHiddenConversation(taskId);
    const seen = savedReads.get(taskId);
    savedReads.delete(taskId);
    // After the flush that shows the live thread: its unread line takes the count from before the mark.
    if (seen && snapshot.messages.some((message) => message.id === seen))
      queueMicrotask(() => {
        if (scopeIsCurrent()) markTaskRead(snapshot.agentId, taskId, seen);
      });
    if (changedOutside) void readPartAgain(snapshot.agentId, taskId);
  }

  /**
   * Reads again the part around an old message that a thread shows: a message of the part can be
   * deleted. The read goes around a message of the part that the thread still has. When the thread
   * has none of them, it shows its latest messages.
   */
  async function readPartAgain(agentId: string, taskId: string): Promise<void> {
    const read = port().readTaskAround;
    const messages = state.conversations[taskId]?.messages ?? [];
    if (!read || messages.length === 0) return;
    const request = Symbol();
    readRequests.set(taskId, request);
    const current = () => scopeIsCurrent() && readRequests.get(taskId) === request && state.history[taskId]?.hasNewer;
    const anchors = new Set([messages[Math.floor(messages.length / 2)], messages[0], messages.at(-1)]);
    try {
      for (const anchor of anchors) {
        if (!anchor) continue;
        const part = await read({ agentId, taskId, messageId: anchor.id, limit: AROUND_LIMIT });
        if (!current()) return;
        if (part.conversation.messages.length === 0) continue;
        setState((draft) => {
          draft.conversations[taskId] = part.conversation;
          draft.history[taskId] = { hasOlder: part.hasOlder, hasNewer: part.hasNewer, loading: false, paged: true };
        });
        return;
      }
      void loadLatest(agentId, taskId);
    } catch {
      // The part stays as it was. The next change or "Latest" reads it again.
    }
  }

  /**
   * Asks the server whether a thread has messages before the loaded ones, once its tab has read the
   * newest. A server without the page route shows only the newest messages.
   */
  function readHistory(agentId: string, taskId: string, snapshot: ConversationSnapshot): void {
    const read = port().readTaskPage;
    const oldest = snapshot.messages[0];
    if (!read || !pageable() || !oldest || state.history[taskId]) return;
    void read({ agentId, taskId, beforeMessageId: oldest.id, limit: 0 })
      .then((page) => {
        if (!scopeIsCurrent() || !state.conversations[taskId] || state.history[taskId]) return;
        setState((current) => {
          current.history[taskId] = { hasOlder: page.hasOlder, hasNewer: false, loading: false, paged: false };
        });
      })
      // The thread still shows its newest messages.
      .catch(() => undefined);
  }

  /** Reads the page of a thread's messages before the oldest loaded one, and puts it in front of them. */
  async function loadOlderMessages(agentId: string, taskId: string): Promise<void> {
    const read = port().readTaskPage;
    const oldest = state.conversations[taskId]?.messages[0];
    const history = state.history[taskId];
    if (!read || !oldest || !history?.hasOlder || history.loading) return;
    setState((current) => {
      const entry = current.history[taskId];
      if (entry) entry.loading = true;
    });
    try {
      const page = await read({ agentId, taskId, beforeMessageId: oldest.id, limit: OLDER_PAGE_SIZE });
      if (!scopeIsCurrent()) return;
      setState((current) => {
        const conversation = current.conversations[taskId];
        const entry = current.history[taskId];
        if (!conversation || !entry) return;
        entry.loading = false;
        // A new conversation can have come in meanwhile. The page goes before the message that it was read for.
        if (conversation.messages[0]?.id !== oldest.id) return;
        const ids = new Set(conversation.messages.map((message) => message.id));
        conversation.messages = [
          ...page.conversation.messages.filter((message) => !ids.has(message.id)),
          ...conversation.messages,
        ];
        entry.hasOlder = page.hasOlder;
        entry.paged = true;
      });
    } catch (error) {
      if (!scopeIsCurrent()) return;
      setState((current) => {
        const entry = current.history[taskId];
        if (entry) entry.loading = false;
      });
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("chat.history.olderFailed")));
    }
  }

  /**
   * Reads the newest messages of a thread that shows a part around an old message, in the place of
   * that part. The thread then follows its latest message again.
   */
  async function loadLatest(agentId: string, taskId: string): Promise<void> {
    const history = state.history[taskId];
    if (!history?.hasNewer || history.loadingLatest) return;
    const request = Symbol();
    readRequests.set(taskId, request);
    setState((current) => {
      const entry = current.history[taskId];
      if (entry) entry.loadingLatest = true;
    });
    try {
      const snapshot = await port().readTask({ agentId, taskId });
      if (!scopeIsCurrent() || readRequests.get(taskId) !== request) return;
      rememberNewest(taskId, snapshot);
      setState((current) => {
        current.conversations[taskId] = snapshot;
        delete current.history[taskId];
      });
      readHistory(agentId, taskId, snapshot);
    } catch (error) {
      if (!scopeIsCurrent() || readRequests.get(taskId) !== request) return;
      setState((current) => {
        const entry = current.history[taskId];
        if (entry) entry.loadingLatest = false;
      });
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("conversation.threads.error.read")));
    }
  }

  function applyDelta(event: Extract<AgentTaskEvent, { type: "agent-task-conversation-delta" }>): void {
    const stored = state.conversations[event.taskId];
    // A task that did not load its conversation reads it whole when it opens. A part around an old
    // message does not hold the streamed message: the conversation of the turn's end comes later.
    if (!stored || event.revision <= stored.revision || state.history[event.taskId]?.hasNewer) return;
    setState((current) => {
      const conversation = current.conversations[event.taskId];
      // The current draft also includes deltas from this turn that have not flushed yet.
      if (!conversation || event.revision <= conversation.revision) return;
      conversation.revision = event.revision;
      // Deltas usually extend the last message. A tool or a different reply can follow it.
      const existing = conversation.messages.findLast((message) => message.id === event.messageId);
      if (existing) {
        existing.text += event.delta;
        existing.status = "streaming";
        if (event.itemType) existing.itemType ??= event.itemType;
        return;
      }
      conversation.messages.push({
        id: event.messageId,
        turnId: event.turnId,
        author: "assistant",
        text: event.delta,
        createdAt: event.createdAt,
        status: "streaming",
        ...(event.itemType ? { itemType: event.itemType } : {}),
      });
    });
  }

  /**
   * A list from an event of a joined server has no branch links and no full queue. When it has a task
   * that the stored list does not have, the list is read again: the new task can be a branch from
   * another device. When a waiting message of a thread changed, the list is read again for its queue.
   */
  function applyTasksChanged(snapshot: AgentTasksSnapshot): void {
    const stored = untrack(() => lists.snapshots[snapshot.agentId]);
    const known = stored && untrack(branchable) ? new Set(stored.tasks.map((task) => task.id)) : undefined;
    // Each progress line sends a list too. Only a saved message or an end of a turn changes a count.
    const before = stored ? untrack(() => taskUnreadKey(stored)) : undefined;
    const turns = stored ? untrack(() => taskTurnKey(stored)) : undefined;
    const staleQueue = applySnapshot(snapshot);
    // Auto can choose the machine after the start, when a queued thread gets room. The event does not name it.
    const startedWithNoRunner = snapshot.tasks.some(
      (task) =>
        task.state !== "queued" &&
        stored?.tasks.some((old) => old.id === task.id && old.state === "queued") &&
        untrack(() => placements.runOn(snapshot.agentId, task.id)) === null,
    );
    if (startedWithNoRunner && untrack(autoPlaceable)) void placements.refreshAfterChange(snapshot.agentId);
    // The event leaves out the model changes that wait. A turn that starts or ends can apply one.
    const readsPending =
      snapshot.agentId === activeAgentId() &&
      options.refreshPendingRuntime?.() &&
      snapshot.tasks.some((task) => task.runtime === undefined);
    if (
      (readsPending && taskTurnKey(snapshot) !== turns) ||
      staleQueue ||
      (known && snapshot.tasks.some((task) => task.branch === undefined && !known.has(task.id)))
    )
      void loadTasks(snapshot.agentId);
    // The host sends no event when a read mark moves, so a changed list reads the marks again.
    else {
      if (taskUnreadKey(snapshot) !== before) void loadUnread(snapshot.agentId);
      if (readsPending) readPendingLater(snapshot.agentId);
    }
  }

  let pendingRead: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(pendingRead));

  /**
   * Another device can change the model of a running thread, and the event does not say so. Each progress
   * line sends an event, so the list is read at most once in this time, not once per line.
   */
  function readPendingLater(agentId: string): void {
    pendingRead ??= setTimeout(() => {
      pendingRead = undefined;
      if (scopeIsCurrent() && agentId === untrack(activeAgentId)) void loadTasks(agentId);
    }, PENDING_RUNTIME_READ_MS);
  }

  /** What a thread's unread count can follow: the threads, their states and their last changes. */
  function applyEvent(event: AgentTaskEvent): void {
    if (event.type === "agent-tasks-changed") applyTasksChanged(event.snapshot);
    else if (event.type === "agent-task-conversation") applyConversation(event.taskId, event.snapshot);
    else applyDelta(event);
  }

  /** Reads an agent's thread list, then its unread counts. Resolves true when this read is the newest list. */
  function loadTasks(agentId: string): Promise<boolean> {
    return readList(agentId).then((loaded) => {
      if (loaded) void loadUnread(agentId);
      return loaded;
    });
  }

  /** Reads an agent's thread list only. Resolves true when this read is the newest list. */
  function readList(agentId: string): Promise<boolean> {
    const request: ListRequest = { progressChanged: false, remembered: [] };
    listRequests.set(agentId, request);
    return port()
      .listTasks(agentId)
      .then((snapshot) => {
        if (!scopeIsCurrent() || listRequests.get(agentId) !== request) return false;
        if (request.progressChanged) {
          // Joined server events omit runtimes. Keep the newer task list and queue.
          const runtimes = new Map(snapshot.tasks.map((task) => [task.id, task.runtime]));
          const placed = [...(unplacedTasks.get(agentId)?.values() ?? [])].flatMap((task) => {
            const fresh = snapshot.tasks.find((entry) => entry.id === task.id);
            return fresh ? mergeTaskList({ ...snapshot, tasks: [task] }, { ...snapshot, tasks: [fresh] }).tasks : [];
          });
          for (const task of placed) unplacedTasks.get(agentId)?.delete(task.id);
          setLists((current) => {
            current.snapshots[agentId]?.tasks.unshift(...placed);
            for (const task of current.snapshots[agentId]?.tasks ?? []) {
              const fresh = snapshot.tasks.find((entry) => entry.id === task.id);
              if (fresh?.worker && task.activeTurnId === fresh.activeTurnId) task.worker = { ...fresh.worker };
              if (fresh?.parent) task.parent = { ...fresh.parent };
              if (fresh?.purpose !== undefined) task.purpose = fresh.purpose;
              const runtime = runtimes.get(task.id);
              if (runtime !== undefined) task.runtime = runtime;
              if (fresh) {
                if (fresh.pendingRuntime === undefined) delete task.pendingRuntime;
                else task.pendingRuntime = fresh.pendingRuntime;
              }
            }
          });
          return false;
        }
        const listed = new Set(snapshot.tasks.map((task) => task.id));
        const missing = request.remembered.filter((task) => !listed.has(task.id));
        setSnapshot(missing.length ? { ...snapshot, tasks: [...missing, ...snapshot.tasks] } : snapshot);
        return true;
      })
      .catch((error) => {
        if (!scopeIsCurrent() || listRequests.get(agentId) !== request) return false;
        // Nothing says what the new threads are for, so they show. Their next change starts the read again.
        const unplaced = [...(unplacedTasks.get(agentId)?.values() ?? [])];
        unplacedTasks.delete(agentId);
        if (unplaced.length > 0)
          setLists((current) => {
            current.snapshots[agentId]?.tasks.unshift(...unplaced);
          });
        if (request.progressChanged || agentId !== activeAgentId()) return false;
        const { t, errorMessage } = currentText();
        actionToast.error(errorMessage(error, t("conversation.threads.error.load")));
        return false;
      });
  }

  // An effect runs again each time its key is computed, so the key is a memo. A reconnect gives the
  // server's capabilities again, and a list read for that alone repeats the read of the runtime snapshot.
  const listKey = createMemo(() => ({ agentId: activeAgentId(), reload: options.reloadKey(), shown: available() }), {
    equals: (before, after) =>
      before.agentId === after.agentId && before.reload === after.reload && before.shown === after.shown,
  });
  createEffect(listKey, ({ agentId, shown, reload }, previous) => {
    if (!shown) return;
    // The open agent's list goes before the lists that load in the background.
    if (agentId) void backgroundReads.foreground(loadTasks(agentId));
    // On a healthy connection, events keep the other threads current. A running thread can
    // end without an event while the server is away, so check those lists on return.
    if (previous?.shown && previous.reload === reload) return;
    for (const snapshot of Object.values(lists.snapshots)) {
      if (snapshot.agentId !== agentId && snapshot.tasks.some((task) => task.state === "running"))
        void loadTasks(snapshot.agentId);
    }
  });

  /**
   * Reads the lists of agents that are not open, a few at a time, after the foreground reads. An agent
   * whose list loaded meanwhile, from a read or an event, is not read again. The `first` agents go to
   * the front, such as the agents that work now.
   */
  function loadTasksInBackground(
    agentIds: readonly string[],
    first: (agentId: string) => boolean = () => false,
    refreshKnown = false,
  ): void {
    for (const agentId of agentIds) {
      if (!refreshKnown && untrack(() => lists.snapshots[agentId])) continue;
      backgroundReads.queue(
        agentId,
        async () => {
          if (!scopeIsCurrent() || (!refreshKnown && untrack(() => lists.snapshots[agentId]))) return;
          // The read keeps its place until the unread counts arrive: they are one more request.
          if (await readList(agentId)) await loadUnread(agentId);
        },
        // An effect callback calls this: the agent's state is input here, not a dependency.
        untrack(() => first(agentId)),
      );
    }
  }

  /** Starts a read of the marks of an agent. A read that started before it has an older count. */
  function nextUnreadRequest(agentId: string): number {
    const request = (unreadRequests.get(agentId) ?? 0) + 1;
    unreadRequests.set(agentId, request);
    return request;
  }

  function setUnread(agentId: string, taskId: string, count: number): void {
    setLists((current) => {
      current.unread[agentId] ??= {};
      current.unread[agentId][taskId] = count;
    });
  }

  /**
   * Reads the person's read mark of each open thread of an agent. A failure keeps the old counts: the
   * next list reads them again.
   */
  function loadUnread(agentId: string): Promise<void> {
    // An event handler runs this too: the capability is input here, not a dependency.
    const list = untrack(readable) ? port().listTaskReads : undefined;
    if (!list) return Promise.resolve();
    const request = nextUnreadRequest(agentId);
    return list(agentId)
      .then((reads) => {
        if (!scopeIsCurrent() || unreadRequests.get(agentId) !== request) return;
        setLists((current) => {
          const previous = current.unread[agentId] ?? {};
          current.unread[agentId] = Object.fromEntries(
            reads.map((read) => [
              read.taskId,
              marking.has(read.taskId) ? (previous[read.taskId] ?? 0) : read.unreadCount,
            ]),
          );
        });
      })
      .catch(() => undefined);
  }

  /** The agent messages of a thread that the person has not read. An archived thread and internal work have none. */
  function unreadCount(task: AgentTask): number {
    return task.state === "closed" || isInternalTask(task) ? 0 : (lists.unread[task.agentId]?.[task.id] ?? 0);
  }

  /** The unread agent messages of all open threads, by agent id. Agents without any are left out. */
  const unreadTotals = createMemo(() => {
    const totals: Record<string, number> = {};
    for (const agentId of Object.keys(lists.unread)) {
      const total = (lists.snapshots[agentId]?.tasks ?? []).reduce((sum, task) => sum + unreadCount(task), 0);
      if (total > 0) totals[agentId] = total;
    }
    return totals;
  });

  /** Shows the copy that this computer keeps of a thread, until the live conversation comes. */
  function showSavedConversation(agentId: string, taskId: string): void {
    const read = port().readSavedTask;
    if (!read || untrack(() => state.conversations[taskId] ?? state.saved[taskId])) return;
    void read({ agentId, taskId })
      .then((page) => {
        if (!page || !scopeIsCurrent()) return;
        const { threadId, messages } = page;
        setState((current) => {
          // The draft has the writes that wait, so a live conversation that came first always wins.
          if (current.conversations[taskId]) return;
          savedShown.add(taskId);
          current.saved[taskId] = { agentId, threadId, activeTurnId: null, revision: SAVED_REVISION, messages };
        });
      })
      // Without a copy, the thread shows its loading state as before.
      .catch(() => undefined);
  }

  /**
   * The live read failed. Main drops the copy when the host says that the thread is gone, and keeps it for
   * a failure of the network. So the thread shows its copy only while main still has one.
   */
  function recheckSavedConversation(agentId: string, taskId: string): void {
    const read = port().readSavedTask;
    if (!read || !savedShown.has(taskId)) return;
    void read({ agentId, taskId })
      .then((page) => {
        if (page || !scopeIsCurrent()) return;
        savedShown.delete(taskId);
        savedReads.delete(taskId);
        setState((current) => {
          delete current.saved[taskId];
        });
      })
      .catch(() => undefined);
  }

  /** Reads the whole conversation of a thread, when its tab opens. */
  function openTask(agentId: string, taskId: string): void {
    const startedAt = performance.now();
    const request = Symbol();
    readRequests.set(taskId, request);
    showSavedConversation(agentId, taskId);
    void port()
      .readTask({ agentId, taskId })
      .then((snapshot) => {
        if (!scopeIsCurrent()) return;
        // A part around an old message can take the place of this read. It still compares the next changes with it.
        if (readRequests.get(taskId) !== request) {
          if (state.history[taskId]?.hasNewer) rememberNewest(taskId, snapshot);
          return;
        }
        applyConversation(taskId, snapshot);
        measureUiClickToPaint("open-thread", startedAt, performance.now() - startedAt);
        readHistory(agentId, taskId, snapshot);
      })
      .catch((error) => {
        if (!scopeIsCurrent() || readRequests.get(taskId) !== request) return;
        recheckSavedConversation(agentId, taskId);
        const { t, errorMessage } = currentText();
        actionToast.error(errorMessage(error, t("conversation.threads.error.read")));
      });
  }

  /** Adds a task that an action returned, so its tab shows before the list event arrives. */
  function rememberTask(task: AgentTask): void {
    const remembered = listRequests.get(task.agentId)?.remembered;
    if (remembered?.every((entry) => entry.id !== task.id)) remembered.push(task);
    setLists((current) => {
      const snapshot = current.snapshots[task.agentId];
      if (!snapshot) return;
      const stored = snapshot.tasks.find((entry) => entry.id === task.id);
      // The event of a joined server can arrive first, without the link of a branch.
      if (stored) {
        if (!stored.branch && task.branch) stored.branch = task.branch;
        return;
      }
      snapshot.tasks.unshift(task);
    });
  }

  async function runAction<Result>(action: () => Promise<Result>, fallback: AppTextKey): Promise<Result | null> {
    try {
      return await action();
    } catch (error) {
      if (!scopeIsCurrent()) return null;
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t(fallback)));
      return null;
    }
  }

  /**
   * The client ids of task starts. A failed start can still have made
   * its task on the server (the answer got lost), so a retry of the same start sends the same id and
   * gets that task, not a second one.
   */
  const startIds = retryOperationIds(() => crypto.randomUUID());

  /** What a start says about its machine. Null is a chosen home, so a host with Auto keeps it there. */
  function startPlacement(runOn: string | null | undefined, ownAccount: boolean): string | null | undefined {
    if (runOn === undefined || !untrack(placeable)) return undefined;
    if (runOn === null) return !ownAccount && untrack(autoPlaceable) ? null : undefined;
    return runOn !== AUTO_MACHINE_ID || untrack(autoPlaceable) ? runOn : undefined;
  }

  function rememberStartedTask(task: AgentTask, runOn: string | null | undefined): void {
    if (!scopeIsCurrent()) return;
    rememberTask(task);
    if (runOn) void placements.refreshAfterChange(task.agentId);
  }

  /** Sends `attachmentDraftIds` only when there are files, so a server with text-only threads gets no new key. */
  async function startTask(
    agentId: string,
    text: string,
    attachmentDraftIds: string[] = [],
    runtime?: AgentTaskRuntime,
    runOn?: string | null,
  ): Promise<AgentTask | null> {
    const start = startIds([agentId, text, attachmentDraftIds]);
    const target = startPlacement(runOn, runtime?.providerAccountId !== undefined);
    const task = await runAction(
      () =>
        port().startTask({
          agentId,
          text,
          ...(attachmentDraftIds.length ? { attachmentDraftIds } : {}),
          // Only a server that can keep it gets it: the picker is hidden on any other.
          ...(runtime && untrack(runtimeSettable) ? { runtime } : {}),
          ...(target !== undefined ? { runOn: target } : {}),
          clientMessageId: start.id,
        }),
      "conversation.threads.error.start",
    );
    if (!task) start.failed();
    if (task) rememberStartedTask(task, target);
    return task;
  }

  /** Starts a new thread with a caller-owned `clientMessageId`, returning the task or error details. */
  async function startTaskResult(
    agentId: string,
    text: string,
    attachmentDraftIds: string[] = [],
    clientMessageId?: string,
    runtime?: AgentTaskRuntime,
    runOn?: string | null,
  ): Promise<{ task: AgentTask } | { error: string | null; reference?: string | null }> {
    const id = clientMessageId ?? crypto.randomUUID();
    const target = startPlacement(runOn, runtime?.providerAccountId !== undefined);
    try {
      const task = await port().startTask({
        agentId,
        text,
        ...(attachmentDraftIds.length ? { attachmentDraftIds } : {}),
        ...(runtime && untrack(runtimeSettable) ? { runtime } : {}),
        ...(target !== undefined ? { runOn: target } : {}),
        clientMessageId: id,
      });
      rememberStartedTask(task, target);
      return { task };
    } catch (error) {
      const { t, errorDetails } = currentText();
      const fallback = t("conversation.threads.error.start");
      const details = errorDetails(error, fallback);
      return { error: details.message === fallback ? null : details.message, reference: details.reference };
    }
  }

  async function runQueuedMessageAsTask(agentId: string, deliveryId: string): Promise<AgentTask | null> {
    const run = port().runQueuedMessageAsTask;
    if (!run) return null;
    const task = await runAction(() => run({ agentId, deliveryId }), "conversation.threads.error.start");
    if (task && scopeIsCurrent()) rememberTask(task);
    return task;
  }

  /** Whether the server copies a conversation into a new thread. */
  const canBranch = (): boolean => branchable() && port().branchTask !== undefined;

  /**
   * Copies a conversation through an agent answer into a new thread: the agent's own chat when
   * `sourceTaskId` is null, or a side thread. A retry of one click would send the same request id.
   */
  async function branchTask(
    agentId: string,
    sourceTaskId: string | null,
    messageId: string,
  ): Promise<AgentTask | null> {
    const branch = port().branchTask;
    if (!branch || !branchable()) return null;
    const analytics = desktopAnalytics.scope();
    const task = await runAction(
      () => branch({ agentId, taskId: sourceTaskId, messageId, requestId: crypto.randomUUID() }),
      "conversation.threads.error.branch",
    );
    analytics.track("agent_action", { action: "branch", result: task ? "succeeded" : "failed" });
    if (task && scopeIsCurrent()) rememberTask(task);
    return task;
  }

  /** The client ids of thread messages: a send again after a failure sends the same id, as a start does. */
  const sendIds = retryOperationIds(() => crypto.randomUUID());

  /** Steers the task's running turn, or queues the message in the task. */
  async function sendToTask(
    agentId: string,
    taskId: string,
    text: string,
    attachmentDraftIds: string[] = [],
    replyToMessageId: string | null = null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
  ): Promise<boolean> {
    // The sent message and the answer come after the part around an old message, so the thread shows
    // its latest messages again.
    void loadLatest(agentId, taskId);
    const message = sendIds([
      agentId,
      taskId,
      text,
      attachmentDraftIds,
      replyToMessageId,
      createArtifact === true,
      queueOnly === true,
    ]);
    const sendToken = Symbol();
    if (!queueOnly) setTaskSends((current) => new Map(current).set(taskId, sendToken));
    const receipt = await runAction(
      () =>
        port().sendToTask({
          agentId,
          taskId,
          text,
          ...(attachmentDraftIds.length ? { attachmentDraftIds } : {}),
          ...(replyToMessageId ? { replyToMessageId } : {}),
          ...(createArtifact ? { createArtifact: true } : {}),
          ...(queueOnly ? { queueOnly: true } : {}),
          clientMessageId: message.id,
        }),
      "conversation.threads.error.send",
    ).finally(() => finishTaskSend(taskId, sendToken));
    if (receipt === null) message.failed();
    // Tab in the thread's message box: the message that waits goes into the running turn, as Steer on its
    // queue row does. A host that steered it already answers a delivery that does not wait.
    const delivery = steer && isQueuedMessageReceipt(receipt) ? receipt.deliveries[0] : undefined;
    const activeTurnId = lists.snapshots[agentId]?.tasks.find((entry) => entry.id === taskId)?.activeTurnId;
    if (delivery?.status === "queued" && activeTurnId) steerQueuedMessage(agentId, taskId, delivery.id, activeTurnId);
    return receipt !== null;
  }

  /**
   * Sends to a side thread with a caller-owned `clientMessageId` for optimistic pending-send
   * tracking. Errors return to the pending row (for Retry / Edit / Dismiss) instead of a toast.
   */
  async function deliverToTask(
    agentId: string,
    taskId: string,
    text: string,
    attachmentDraftIds: string[] = [],
    replyToMessageId: string | null = null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
    clientMessageId?: string,
  ): Promise<ThreadSendResult> {
    void loadLatest(agentId, taskId);
    const id = clientMessageId ?? crypto.randomUUID();
    const sendToken = Symbol();
    if (!queueOnly) setTaskSends((current) => new Map(current).set(taskId, sendToken));
    try {
      const receipt = await port().sendToTask({
        agentId,
        taskId,
        text,
        ...(attachmentDraftIds.length ? { attachmentDraftIds } : {}),
        ...(replyToMessageId ? { replyToMessageId } : {}),
        ...(createArtifact ? { createArtifact: true } : {}),
        ...(queueOnly ? { queueOnly: true } : {}),
        clientMessageId: id,
      });
      const delivery = steer && isQueuedMessageReceipt(receipt) ? receipt.deliveries[0] : undefined;
      const activeTurnId = lists.snapshots[agentId]?.tasks.find((entry) => entry.id === taskId)?.activeTurnId;
      if (delivery?.status === "queued" && activeTurnId) steerQueuedMessage(agentId, taskId, delivery.id, activeTurnId);
      const messageId = isQueuedMessageReceipt(receipt) ? (receipt.deliveries[0]?.id ?? receipt.messageId) : "";
      return { messageId };
    } catch (error) {
      const { t, errorDetails } = currentText();
      const fallback = t("conversation.threads.error.send");
      const details = errorDetails(error, fallback);
      return { error: details.message === fallback ? null : details.message, reference: details.reference };
    } finally {
      finishTaskSend(taskId, sendToken);
    }
  }

  /** Removes a queued message of a thread. */
  function cancelQueuedMessage(agentId: string, deliveryId: string): void {
    const queue = port().queue;
    if (queue) void runAction(() => queue.cancelQueuedMessage({ agentId, deliveryId }), "app.errorStatus.cancel");
  }

  /**
   * Gives a queued message of a thread to the thread's running turn. After the turn ended, the
   * message runs as the next turn, so the refusal is not shown, as in the agent's own chat (#3206).
   */
  function steerQueuedMessage(agentId: string, taskId: string, deliveryId: string, expectedTurnId: string): void {
    const queue = port().queue;
    if (!queue) return;
    void queue.steerQueuedMessage({ agentId, deliveryId, expectedTurnId }).catch((error: unknown) => {
      if (!scopeIsCurrent()) return;
      const task = lists.snapshots[agentId]?.tasks.find((entry) => entry.id === taskId);
      if (task?.activeTurnId !== expectedTurnId) return;
      // A message that left the queue is in the turn already.
      if (!task.queue?.some((delivery) => delivery.id === deliveryId)) return;
      // A routine run refuses the steer, and the queue row says why the message waits.
      if (isRoutineSteerRefusal(error)) return;
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("app.errorStatus.steer")));
    });
  }

  /** Orders the queued messages of one thread. The other work of the agent keeps its places. */
  function reorderQueue(agentId: string, taskId: string, deliveryIds: string[]): void {
    const queue = port().queue;
    if (queue) void runAction(() => queue.reorderQueue({ agentId, taskId, deliveryIds }), "app.errorStatus.reorder");
  }

  function stopTask(agentId: string, taskId: string): void {
    void runAction(() => port().stopTask({ agentId, taskId }), "conversation.threads.error.stop");
  }

  /**
   * Archives a thread. Its queued messages stop; a running turn must stop first. A `serverId` sends
   * the request to that server, also after a server switch.
   */
  async function closeTask(agentId: string, taskId: string, serverId?: string): Promise<boolean> {
    const done = await runAction(
      () => port().closeTask({ agentId, taskId }, serverId),
      "conversation.threads.error.archive",
    );
    return done !== null;
  }

  async function reopenTask(agentId: string, taskId: string, serverId?: string): Promise<boolean> {
    const done = await runAction(
      () => port().reopenTask({ agentId, taskId }, serverId),
      "conversation.threads.error.restore",
    );
    return done !== null;
  }

  async function renameTask(agentId: string, taskId: string, title: string): Promise<boolean> {
    const done = await runAction(
      () => port().renameTask({ agentId, taskId, title }),
      "conversation.threads.error.rename",
    );
    return done !== null;
  }

  /** Makes internal work a chat of its own. */
  async function promoteTask(agentId: string, taskId: string): Promise<boolean> {
    const done = await runAction(() => port().promoteTask({ agentId, taskId }), "conversation.threads.error.promote");
    // The event of a joined server does not say what a thread is for.
    if (done !== null) await loadTasks(agentId);
    return done !== null;
  }

  const runtimeSaves = new Map<string, RuntimeSave>();
  /** The model choices that the host has not confirmed. The picker shows them before the list does. */
  const [runtimeChoices, setRuntimeChoices] = createSignal<ReadonlyMap<string, AgentTaskRuntime | null>>(new Map());
  onCleanup(() => {
    for (const save of runtimeSaves.values()) clearTimeout(save.timer);
  });

  function showRuntimeChoice(taskId: string, runtime: AgentTaskRuntime | null | undefined): void {
    setRuntimeChoices((current) => {
      const next = new Map(current);
      if (runtime === undefined) next.delete(taskId);
      else next.set(taskId, runtime);
      return next;
    });
  }

  /** The own runtime of a side thread, with the choice that is still on its way. Null: it follows its agent. */
  function taskRuntime(task: AgentTask): AgentTaskRuntime | null {
    const choice = isAgentTaskActive(task) ? undefined : runtimeChoices().get(task.id);
    return choice === undefined ? (task.runtime ?? null) : choice;
  }

  /** The runtime that a running thread gets after its turn. Undefined: no change waits. */
  function pendingTaskRuntime(task: AgentTask): AgentTaskRuntime | null | undefined {
    const choice = isAgentTaskActive(task) ? runtimeChoices().get(task.id) : undefined;
    return choice === undefined ? task.pendingRuntime : choice;
  }

  /** The runtime that the next change of a thread builds on: the waiting one before the current one. */
  function changedRuntime(task: AgentTask | undefined): AgentTaskRuntime | null | undefined {
    return task?.pendingRuntime === undefined ? task?.runtime : task.pendingRuntime;
  }

  /**
   * Sets the provider, model and effort of one side thread, or returns it to its agent with `inherit`.
   * The agent and its other threads keep their runtime. The thread shows the choice at once. One change
   * of a thread is in flight at a time, and only the newest choice goes out after it. Gives `false` when
   * the server refused (for example while the thread runs): the toast says why, and the thread shows its
   * old runtime again. A choice whose answer the link lost goes out again.
   */
  function updateTaskRuntime(input: UpdateAgentTaskRuntimeInput): Promise<boolean> {
    if (!untrack(runtimeSettable)) return Promise.resolve(false);
    const { agentId, taskId } = input;
    const task = untrack(() => lists.snapshots[agentId]?.tasks.find((entry) => entry.id === taskId));
    const held = runtimeSaves.get(taskId);
    const current = changedRuntime(task);
    const base = held ? chosenRuntime(held.next ?? held.sent, current) : current;
    // An undo has no choice to show: the thread shows what the host has.
    showRuntimeChoice(taskId, input.cancelPending ? undefined : chosenRuntime(input, base));
    if (held) {
      held.next = mergeRuntimeInput(held.next ?? held.sent, input);
      if (held.lost) void sendRuntime(held);
      return held.done;
    }
    let settle: RuntimeSave["settle"] = () => {};
    const done = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    const save: RuntimeSave = { sent: input, next: null, lost: false, retries: 0, timer: undefined, done, settle };
    runtimeSaves.set(taskId, save);
    void sendRuntime(save);
    return done;
  }

  async function sendRuntime(save: RuntimeSave): Promise<void> {
    clearTimeout(save.timer);
    save.lost = false;
    const { agentId, taskId } = save.sent;
    let failure: { error: unknown } | undefined;
    do {
      save.sent = save.next ?? save.sent;
      save.next = null;
      const { sent } = save;
      failure = await port()
        .updateTaskRuntime(sent)
        .then(
          () => undefined,
          (error: unknown) => ({ error }),
        );
      if (!failure && scopeIsCurrent()) storeRuntime(sent);
    } while (save.next);
    if (failure && scopeIsCurrent()) {
      const { t, errorDetails, errorMessage } = currentText();
      const fallback = t("conversation.threads.error.runtime");
      const { reference } = errorDetails(failure.error, fallback);
      if (isHostDisconnect(reference)) {
        // The reconnect sends it again. The host sets the same runtime twice without harm.
        save.lost = true;
        return;
      }
      if (isConnectionLoss(reference) && save.retries < RUNTIME_RETRY_LIMIT) {
        save.retries += 1;
        save.lost = true;
        save.timer = setTimeout(() => void sendRuntime(save), RUNTIME_RETRY_MS);
        return;
      }
      actionToast.error(errorMessage(failure.error, fallback));
    }
    runtimeSaves.delete(taskId);
    if (scopeIsCurrent()) {
      showRuntimeChoice(taskId, undefined);
      // The list carries the thread's runtime; read it again so the picker shows what the host has.
      void loadTasks(agentId);
    }
    save.settle(!failure);
  }

  /** Puts a runtime that the host took in the stored list, before the next read of the list has it. */
  function storeRuntime(input: UpdateAgentTaskRuntimeInput): void {
    setLists((current) => {
      const task = current.snapshots[input.agentId]?.tasks.find((entry) => entry.id === input.taskId);
      if (!task) return;
      if (input.cancelPending) {
        delete task.pendingRuntime;
        return;
      }
      const runtime = chosenRuntime(input, changedRuntime(task));
      if (runtime === undefined) return;
      // A running thread keeps its runtime until its turn ends.
      if (isAgentTaskActive(task)) task.pendingRuntime = runtime;
      else {
        task.runtime = runtime;
        delete task.pendingRuntime;
      }
    });
  }

  /** Sends the model choices again that a dropped link took with it. */
  function resumeRuntimeSaves(): void {
    for (const save of runtimeSaves.values()) {
      if (!save.lost) continue;
      save.retries = 0;
      void sendRuntime(save);
    }
  }
  createEffect(options.reloadKey, resumeRuntimeSaves);

  async function deleteTask(agentId: string, taskId: string, serverId?: string): Promise<boolean> {
    const done = await runAction(
      () => port().deleteTask({ agentId, taskId }, serverId),
      "conversation.threads.error.delete",
    );
    if (done === null || !scopeIsCurrent()) return false;
    setState((current) => {
      delete current.conversations[taskId];
      delete current.saved[taskId];
      delete current.history[taskId];
    });
    forgetConversation(taskId);
    return true;
  }

  /** Whether the server deletes a message of a side thread. */
  const canDeleteMessage = (): boolean => messageDeletable() && port().deleteTaskMessage !== undefined;

  /**
   * Deletes one message of a thread. The server sends the changed conversation, but the thread also
   * removes the message at once. A failure throws to the dialog that asked.
   */
  async function deleteTaskMessage(agentId: string, taskId: string, messageId: string): Promise<void> {
    const remove = port().deleteTaskMessage;
    if (!remove || !messageDeletable()) throw new Error(currentText().t("error.team.messageDeleteUnsupported"));
    await remove({ agentId, taskId, messageId });
    if (!scopeIsCurrent()) return;
    setState((current) => {
      for (const conversation of [current.conversations[taskId], current.saved[taskId]])
        if (conversation) conversation.messages = conversation.messages.filter((message) => message.id !== messageId);
    });
  }

  /**
   * Moves the person's read mark of a side thread to the message that they see. The member's other
   * devices read the mark, so the phone no longer shows the thread as unread. The thread shows as
   * read at once. A failure keeps the old mark and shows its count again: the next message moves it.
   */
  function markTaskRead(agentId: string, taskId: string, throughMessageId: string): void {
    // In a part around an old message, the message in view is not the latest that the person saw.
    if (!readable() || readMarks.get(taskId) === throughMessageId || state.history[taskId]?.hasNewer) return;
    readMarks.set(taskId, throughMessageId);
    // A list read that started before this mark has the old count.
    nextUnreadRequest(agentId);
    setUnread(agentId, taskId, 0);
    marking.add(taskId);
    void port()
      .markTaskRead({ agentId, taskId, throughMessageId })
      .then((read) => {
        if (readMarks.get(taskId) !== throughMessageId) return;
        marking.delete(taskId);
        // A message that arrived after the mark stays unread.
        if (scopeIsCurrent()) setUnread(agentId, taskId, read.unreadCount);
      })
      .catch(() => {
        if (readMarks.get(taskId) !== throughMessageId) return;
        marking.delete(taskId);
        readMarks.delete(taskId);
        if (scopeIsCurrent()) void loadUnread(agentId);
      });
  }

  /**
   * The mark of a thread in view. A saved copy can be old, so it moves no mark. The person did see the
   * message, so the live thread moves the mark when it comes with that message.
   */
  function markTaskSeen(agentId: string, taskId: string, throughMessageId: string): void {
    if (savedShown.has(taskId)) savedReads.set(taskId, throughMessageId);
    else markTaskRead(agentId, taskId, throughMessageId);
  }

  /** The newest messages of a thread: the loaded conversation, else a read of it. */
  async function taskMessages(agentId: string, taskId: string): Promise<ConversationSnapshot["messages"]> {
    const loaded = state.history[taskId]?.hasNewer ? undefined : state.conversations[taskId];
    return loaded?.messages ?? (await port().readTask({ agentId, taskId })).messages;
  }

  /**
   * Loads the messages of a thread around one message, so a jump to an old message can scroll to it.
   * A loaded message needs no read. Else one read gives the part of the thread around the message: it
   * joins the loaded messages when they meet, else it takes their place until the thread reads its
   * latest messages again. A server without that read shows the newest messages only. False when the
   * thread does not have the message. A store write shows in `state` only after the next flush, so the
   * answer after a write comes from the messages that were read.
   */
  /** The newest read around a message for each thread. */
  const aroundRequests = new Map<string, number>();
  async function loadMessage(agentId: string, taskId: string, messageId: string): Promise<boolean> {
    const has = (messages: readonly { id: string }[]) => messages.some((message) => message.id === messageId);
    const loaded = () => has(state.conversations[taskId]?.messages ?? []);
    if (loaded()) return true;
    const read = port().readTaskAround;
    if (!read || !aroundReadable()) {
      if (!state.conversations[taskId]) {
        const snapshot = await port().readTask({ agentId, taskId });
        if (!scopeIsCurrent()) return false;
        applyConversation(taskId, snapshot);
        readHistory(agentId, taskId, snapshot);
        return has(snapshot.messages);
      }
      return loaded();
    }
    // Two fast jumps in one thread: the part of the later jump stays, though its read can end first.
    const request = (aroundRequests.get(taskId) ?? 0) + 1;
    aroundRequests.set(taskId, request);
    const part = await read({ agentId, taskId, messageId, limit: AROUND_LIMIT });
    if (!scopeIsCurrent() || aroundRequests.get(taskId) !== request || part.conversation.messages.length === 0)
      return false;
    // The tab's read of the newest messages can have come in meanwhile, with the message in it.
    if (loaded()) return true;
    let replaced = false;
    savedShown.delete(taskId);
    setState((current) => {
      delete current.saved[taskId];
      const held = current.conversations[taskId];
      const history = current.history[taskId];
      const messages = part.conversation.messages;
      const last = messages.at(-1)?.id;
      const meet = held && last ? held.messages.findIndex((message) => message.id === last) : -1;
      if (held && meet >= 0) {
        // The loaded messages go on from the part.
        current.conversations[taskId] = { ...held, messages: [...messages, ...held.messages.slice(meet + 1)] };
        current.history[taskId] = {
          hasOlder: part.hasOlder,
          hasNewer: history?.hasNewer ?? false,
          loading: false,
          paged: true,
        };
        return;
      }
      current.conversations[taskId] = part.conversation;
      current.history[taskId] = { hasOlder: part.hasOlder, hasNewer: part.hasNewer, loading: false, paged: true };
      replaced = true;
    });
    keepHiddenConversation(taskId);
    // A read of the newest messages that started before the part no longer replaces it. The next
    // changes are compared with the newest messages, so a delete in the part reads it again.
    if (replaced) rememberNewestOf(agentId, taskId);
    return has(part.conversation.messages);
  }

  /**
   * Whether a thread has a message: in its loaded or newest messages, else, where the server can, in a
   * read of the one message.
   */
  async function taskHasMessage(agentId: string, taskId: string, messageId: string): Promise<boolean> {
    const held = state.conversations[taskId]?.messages.some((message) => message.id === messageId);
    if (held || (await taskMessages(agentId, taskId)).some((message) => message.id === messageId)) return true;
    const read = port().readTaskAround;
    if (!read || !aroundReadable()) return false;
    return (await read({ agentId, taskId, messageId, limit: 1 })).conversation.messages.length > 0;
  }

  /** Moves the read mark of each open thread of an agent with unread messages to its latest message. */
  async function markAllTasksRead(agentId: string): Promise<void> {
    const unread = (lists.snapshots[agentId]?.tasks ?? []).filter((task) => unreadCount(task) > 0);
    await Promise.all(
      unread.map(async (task) => {
        const latestMessageId = (await taskMessages(agentId, task.id)).at(-1)?.id;
        if (latestMessageId && scopeIsCurrent()) markTaskRead(agentId, task.id, latestMessageId);
      }),
    );
  }

  /**
   * Reads the lists of the active agent, of each agent with a running thread and of each loaded
   * conversation again, after the server was away. Then it reads each loaded conversation. The lists
   * come first: a thread that another device deleted meanwhile is not read again.
   */
  function reload(): void {
    if (!available()) return;
    placements.invalidate();
    resumeRuntimeSaves();
    const agentIds = new Set(
      [...Object.values(state.conversations), ...Object.values(state.saved)].map(({ agentId }) => agentId),
    );
    const active = activeAgentId();
    if (active) agentIds.add(active);
    // A running thread can end while the server is away, and the sidebar shows its agent as working.
    for (const snapshot of Object.values(lists.snapshots))
      if (snapshot.tasks.some((task) => task.state === "running")) agentIds.add(snapshot.agentId);
    for (const agentId of agentIds) {
      void loadTasks(agentId).then((loaded) => {
        if (!loaded) return;
        for (const [taskId, conversation] of Object.entries(state.conversations)) {
          if (conversation.agentId === agentId) openTask(agentId, taskId);
        }
        // A saved copy that still shows waits for a read that failed while the server was away.
        for (const [taskId, conversation] of Object.entries(state.saved)) {
          if (conversation.agentId === agentId && !state.conversations[taskId]) openTask(agentId, taskId);
        }
      });
    }
  }

  return {
    available,
    editable,
    queuedMessageMovable,
    filesAccepted,
    repliable,
    sendingToTask: (taskId: string): boolean => taskSends().has(taskId),
    snapshot: (agentId: string): AgentTasksSnapshot | undefined => lists.snapshots[agentId],
    taskMessages,
    conversation: (taskId: string): ConversationSnapshot | undefined =>
      state.conversations[taskId] ?? state.saved[taskId],
    /** The thread has messages before the loaded ones, and whether it reads them now. Undefined while it is not known. */
    olderMessages: (taskId: string): { loading: boolean } | undefined => {
      const history = state.history[taskId];
      return history?.hasOlder ? { loading: history.loading } : undefined;
    },
    loadOlderMessages,
    /** The thread shows a part around an old message, and whether it reads its latest messages now. */
    newerMessages: (taskId: string): { loading: boolean } | undefined => {
      const history = state.history[taskId];
      return history?.hasNewer ? { loading: history.loadingLatest === true } : undefined;
    },
    loadLatest,
    applyEvent,
    reload,
    loadTasks,
    loadTasksInBackground,
    /** Holds the background list reads until `read` ends. For a read that the person waits for, such as a chat. */
    foregroundRead: backgroundReads.foreground,
    openTask,
    showConversations,
    startTask,
    startTaskResult,
    runQueuedMessageAsTask,
    canBranch,
    branchTask,
    sendToTask,
    deliverToTask,
    stopTask,
    queueActions: (): boolean => port().queue !== undefined,
    cancelQueuedMessage,
    steerQueuedMessage,
    reorderQueue,
    closeTask,
    reopenTask,
    renameTask,
    promoteTask,
    runtimeSettable,
    accountSettable: () => runtimeSettable() && options.accountSettable?.() === true,
    autoPlaceable,
    placements,
    taskRuntime,
    pendingTaskRuntime,
    updateTaskRuntime,
    rememberTask,
    deleteTask,
    canDeleteMessage,
    deleteTaskMessage,
    markTaskRead: markTaskSeen,
    markAllTasksRead,
    taskHasMessage,
    loadMessage,
    unreadCount,
    unreadTotals,
    loadUnread,
  };
}

export type AgentTasks = ReturnType<typeof createAgentTasks>;
