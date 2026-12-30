import type {
  AgentEvent,
  AgentTask,
  AgentTasksSnapshot,
  ConversationMessage,
  ConversationSnapshot,
  TeamRealtimeEvent,
} from "@pokebots/contracts/ipc";
import { agentsOfLostParents, purposeMayChange } from "@pokebots/team-client/chat-lineage";
import type { QueryClient } from "@tanstack/react-query";
import { type QueryScope, queryKeys } from "./query-keys";
import { sessionMarks } from "./session-freshness";
import { dropDepartedTaskPages } from "./session-requests";

type TaskDelta = Extract<AgentEvent, { type: "agent-task-conversation-delta" }>;

/** The conversation with the streamed text of one delta. An older delta changes nothing. */
function withTaskDelta(conversation: ConversationSnapshot, delta: TaskDelta): ConversationSnapshot {
  if (delta.revision <= conversation.revision) return conversation;
  const index = conversation.messages.findIndex((message) => message.id === delta.messageId);
  const messages =
    index < 0
      ? [
          ...conversation.messages,
          {
            id: delta.messageId,
            turnId: delta.turnId,
            author: "assistant" as const,
            text: delta.delta,
            createdAt: delta.createdAt,
            status: "streaming" as const,
          },
        ]
      : conversation.messages.map((message, at) =>
          at === index ? { ...message, text: message.text + delta.delta, status: "streaming" as const } : message,
        );
  return { ...conversation, revision: delta.revision, messages };
}

interface PendingTaskDeltas {
  queryClient: QueryClient;
  queryKey: ReturnType<typeof queryKeys.agentTaskConversation>;
  deltas: TaskDelta[];
}

/** The streamed text that waits for the next frame, by conversation. */
const pendingTaskDeltas = new Map<string, PendingTaskDeltas>();
let taskDeltaFlushWaits = false;

/**
 * Writes the streamed text of one frame in one change, as the store of the agent's own chat does.
 * A host sends many deltas in the time of one frame, and each write renders the open thread again.
 */
function flushTaskDeltas(): void {
  taskDeltaFlushWaits = false;
  const pending = [...pendingTaskDeltas.values()];
  pendingTaskDeltas.clear();
  for (const { queryClient, queryKey, deltas } of pending) {
    // A task that did not load its conversation reads it whole when it opens.
    queryClient.setQueryData<ConversationSnapshot>(
      queryKey,
      (stored) => stored && deltas.reduce(withTaskDelta, stored),
    );
  }
}

function queueTaskDelta(queryClient: QueryClient, scope: QueryScope, serverId: string, delta: TaskDelta): void {
  const queryKey = queryKeys.agentTaskConversation(scope, serverId, delta.taskId);
  const id = JSON.stringify(queryKey);
  const pending = pendingTaskDeltas.get(id);
  // Another query client is another session: its text does not go to this one.
  if (pending && pending.queryClient === queryClient) pending.deltas.push(delta);
  else {
    if (pending) flushTaskDeltas();
    pendingTaskDeltas.set(id, { queryClient, queryKey, deltas: [delta] });
  }
  if (taskDeltaFlushWaits) return;
  taskDeltaFlushWaits = true;
  requestAnimationFrame(flushTaskDeltas);
}

/**
 * The list of an event, with the branch link, the own model and the parent chat of each task that the
 * stored list has. The `agent-tasks-v1` events carry none of them. A link does not change; a model change reads the list again.
 */
function withStoredBranches(snapshot: AgentTasksSnapshot, stored: AgentTasksSnapshot | undefined): AgentTasksSnapshot {
  if (
    !stored?.tasks.some(
      (task) =>
        task.branch ||
        task.runtime ||
        task.worker ||
        task.parent ||
        task.purpose !== undefined ||
        task.awaitedReplies?.length,
    )
  )
    return snapshot;
  const held = new Map(stored.tasks.map((task) => [task.id, task] as const));
  return {
    ...snapshot,
    tasks: snapshot.tasks.map((task) => {
      const before = held.get(task.id);
      const branch = task.branch === undefined ? before?.branch : undefined;
      const parent = task.parent === undefined ? before?.parent : undefined;
      const runtime = task.runtime === undefined ? before?.runtime : undefined;
      const awaitedReplies = task.awaitedReplies ?? before?.awaitedReplies;
      // A thread is a worker for one turn: another turn of it is a chat of its own.
      const worker =
        task.worker === undefined && task.activeTurnId && task.activeTurnId === before?.activeTurnId
          ? before.worker
          : undefined;
      const purpose = task.purpose === undefined ? before?.purpose : undefined;
      const pendingRuntime = task.pendingRuntime === undefined ? before?.pendingRuntime : task.pendingRuntime;
      return branch ||
        runtime ||
        worker ||
        parent ||
        purpose !== undefined ||
        awaitedReplies?.length ||
        pendingRuntime !== undefined
        ? {
            ...task,
            ...(awaitedReplies ? { awaitedReplies } : {}),
            ...(branch ? { branch } : {}),
            ...(parent ? { parent } : {}),
            ...(purpose !== undefined ? { purpose } : {}),
            ...(runtime ? { runtime } : {}),
            ...(worker ? { worker } : {}),
            ...(pendingRuntime !== undefined ? { pendingRuntime } : {}),
          }
        : task;
    }),
  };
}

/** What a thread's unread count can follow: the threads, their states and their last saved changes. */
function unreadKey(snapshot: AgentTasksSnapshot): string {
  return snapshot.tasks.map((task) => `${task.id}:${task.state}:${task.outcome}:${task.updatedAt}`).join("|");
}

/**
 * Writes one task event of `agent-tasks-v1` into the cached reads, as the desktop Tasks page does: the
 * whole task list of one agent, the whole conversation of one task, or streamed text of it.
 */
export function applyTaskEvent(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  event: AgentEvent | TeamRealtimeEvent,
  /** The host says what each thread is for, in its list and not in its events. */
  purposed = false,
): void {
  if (event.type === "agent-tasks-changed") {
    const key = queryKeys.agentTasks(scope, serverId, event.snapshot.agentId);
    const stored = queryClient.getQueryData<AgentTasksSnapshot>(key);
    const current = withStoredBranches(event.snapshot, stored);
    // A list read started before this event can finish after it. Cancel only on
    // transitions so progress updates cannot starve the read of branch links.
    const superseded =
      queryClient.getQueryState(key)?.fetchStatus === "fetching" &&
      (!stored ||
        stored.tasks.length !== current.tasks.length ||
        current.tasks.some((task) => {
          const previous = stored.tasks.find((item) => item.id === task.id);
          return (
            !previous ||
            previous.state !== task.state ||
            previous.activeTurnId !== task.activeTurnId ||
            previous.outcome !== task.outcome
          );
        }));
    if (superseded) void queryClient.cancelQueries({ queryKey: key, exact: true });
    queryClient.setQueryData(key, current);
    // The event is the host's list. A task that left it is deleted or outside the host window.
    const missingStarted = dropDepartedTaskPages(queryClient, scope, serverId, stored, current);
    // The event carries no branch link. A task that the list did not have can be a branch from
    // another device, so the list loads again with the links. The event carries no worker link either: a
    // thread that the agent started can start a new turn as a worker, so its list loads again too. Nor does
    // it say what a thread is for, so a change that can change that loads the list again.
    if (
      superseded ||
      missingStarted ||
      (stored &&
        event.snapshot.tasks.some((task) => {
          const entry = stored.tasks.find((held) => held.id === task.id);
          return (
            !entry ||
            (purposed && purposeMayChange(entry, task)) ||
            (task.origin === "agent" &&
              task.worker === undefined &&
              task.activeTurnId !== null &&
              task.activeTurnId !== entry.activeTurnId)
          );
        }))
    )
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
    // The lists hold back a thread with no purpose yet (`agentChats`), so read it until it has one. A read
    // that runs goes on: progress lines arrive faster than it ends.
    else if (purposed && current.tasks.some((task) => task.origin === "agent" && task.purpose === undefined))
      void queryClient.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
    // Only the host knows if the work of a thread that left the list still belongs to a chat.
    if (purposed) {
      const lists = () =>
        queryClient
          .getQueriesData<AgentTasksSnapshot>({ queryKey: queryKeys.agentTaskLists(scope, serverId) })
          .map(([, list]) => list);
      for (const agentId of agentsOfLostParents(lists, stored, event.snapshot))
        void queryClient.invalidateQueries({ queryKey: queryKeys.agentTasks(scope, serverId, agentId), exact: true });
    }
    // A new answer in a thread, or a thread that starts or goes, changes what is unread. The host
    // sends no event when a read mark moves, so the marks load again with the list. Each progress
    // line sends a list too, and changes no count: as on the desktop, only a change of a thread, its
    // state, its outcome or its last saved change reads the marks again.
    if (!stored || unreadKey(stored) !== unreadKey(event.snapshot))
      void queryClient.invalidateQueries({
        queryKey: queryKeys.agentThreadReads(scope, serverId, event.snapshot.agentId),
      });
  } else if (event.type === "agent-task-conversation") {
    // A revoked agent list stays closed until a reconnect or explicit retry clears it.
    if (sessionMarks.isListGone(serverId, event.snapshot.agentId)) return;
    // The text that waits for the next frame is older than this snapshot or in it: it goes in first,
    // and a delta that the snapshot already has changes nothing.
    if (pendingTaskDeltas.size) flushTaskDeltas();
    if (sessionMarks.page(serverId, event.taskId) === "gone") {
      sessionMarks.confirmTask(serverId, event.taskId);
      if (sessionMarks.page(serverId, event.taskId) === "gone") return;
    }
    // A delta raises the revision, so an older snapshot loses.
    queryClient.setQueryData<ConversationSnapshot>(
      queryKeys.agentTaskConversation(scope, serverId, event.taskId),
      (stored) => (stored && event.snapshot.revision < stored.revision ? stored : event.snapshot),
    );
    sessionMarks.mark(serverId, event.taskId, "current");
  } else if (event.type === "agent-task-conversation-delta") {
    queueTaskDelta(queryClient, scope, serverId, event);
  }
}

/**
 * `snapshot` after a read of the purposes that can fail. A thread keeps the purpose that the phone knows, and
 * a new thread shows as a chat, because the lists hold back a thread with no purpose (`agentChats`).
 */
export function withKnownPurposes(
  snapshot: AgentTasksSnapshot,
  stored: AgentTasksSnapshot | undefined,
): AgentTasksSnapshot {
  if (!snapshot.tasks.some((task) => task.origin === "agent" && task.purpose === undefined)) return snapshot;
  const held = new Map(stored?.tasks.map((task) => [task.id, task] as const));
  return {
    ...snapshot,
    tasks: snapshot.tasks.map((task) => {
      if (task.origin !== "agent" || task.purpose !== undefined) return task;
      const { purpose = null, parent } = held.get(task.id) ?? {};
      return { ...task, purpose, ...(purpose && parent ? { parent } : {}) };
    }),
  };
}

/** Adds a task that this phone started to the cached list, so it shows before its list event arrives. */
export function addStartedTask(queryClient: QueryClient, scope: QueryScope, serverId: string, task: AgentTask): void {
  sessionMarks.startTask(serverId, task.id);
  queryClient.setQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(scope, serverId, task.agentId), (stored) =>
    stored && !stored.tasks.some((entry) => entry.id === task.id)
      ? { ...stored, tasks: [task, ...stored.tasks] }
      : stored,
  );
}

/** True when `threadId` is the thread of a task of the agent that the phone has read. */
export function taskThreadCheck(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
): (agentId: string, threadId: string) => boolean {
  return (agentId, threadId) =>
    queryClient
      .getQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(scope, serverId, agentId))
      ?.tasks.some((task) => task.threadId === threadId) ?? false;
}

/**
 * The thread of the side thread of the agent that runs `turnId`, among the tasks that the phone has
 * read, or null when the turn is of the agent's own chat or of a task that the phone does not know.
 */
export function taskTurnThread(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  agentId: string,
  turnId: string,
): string | null {
  return (
    queryClient
      .getQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(scope, serverId, agentId))
      ?.tasks.find((task) => task.activeTurnId === turnId)?.threadId ?? null
  );
}

/**
 * The event as the agent's own chat sees it. A task turn runs on the task's own thread, and the host
 * sends its turn, question, approval and takeover events with that thread, so the chat would show
 * the task's work, or a question it cannot show, as its own. A task that the phone has not read is
 * not known here; its next list event removes its turn from the chat (see `reduceAgentActivity`).
 * `turn-completed` always passes, so an activity that a task turn set before its list arrived ends.
 */
export function withoutTaskTurns(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  event: AgentEvent | TeamRealtimeEvent,
): AgentEvent | TeamRealtimeEvent | null {
  const tasksOf = (agentId: string) =>
    queryClient.getQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(scope, serverId, agentId))?.tasks ?? [];
  const isTaskThread = taskThreadCheck(queryClient, scope, serverId);
  const taskThread = (request: { agentId: string; threadId: string }) =>
    isTaskThread(request.agentId, request.threadId);
  switch (event.type) {
    case "turn-started":
    case "turn-progress":
    case "prompt":
      return taskThread(event) ? null : event;
    case "approval":
      return taskThread(event.approval) ? null : event;
    case "browser-takeover-requested":
      return taskThread(event.request) ? null : event;
    case "runtime-snapshot": {
      const { snapshot } = event;
      const taskTurn = (work: { agentId: string; turnId: string | null }) =>
        work.turnId !== null && tasksOf(work.agentId).some((task) => task.activeTurnId === work.turnId);
      return {
        ...event,
        snapshot: {
          ...snapshot,
          activeTurns: snapshot.activeTurns.filter((turn) => !taskThread(turn)),
          work: snapshot.work.filter((work) => !taskTurn(work)),
          pendingPrompts: snapshot.pendingPrompts.filter((request) => !taskThread(request)),
          pendingApprovals: snapshot.pendingApprovals.filter((request) => !taskThread(request)),
          pendingBrowserTakeovers: snapshot.pendingBrowserTakeovers.filter((request) => !taskThread(request)),
        },
      };
    }
    default:
      return event;
  }
}

/**
 * The cached messages of the task that runs on `threadId`, or undefined when the thread is not a
 * task the phone knows. A progress line of a task turn goes after the newest thought of the task.
 */
export function taskThreadMessages(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  agentId: string,
  threadId: string,
): readonly ConversationMessage[] | undefined {
  const task = queryClient
    .getQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(scope, serverId, agentId))
    ?.tasks.find((entry) => entry.threadId === threadId);
  if (!task) return undefined;
  return (
    queryClient.getQueryData<ConversationSnapshot>(queryKeys.agentTaskConversation(scope, serverId, task.id))
      ?.messages ?? []
  );
}

/** A short disconnect can miss an archive while both lists still count as fresh. */
export function refreshTaskLists(queryClient: QueryClient, scope: QueryScope, serverId: string): void {
  for (const kind of ["agent", "reads"]) {
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.serverTasks(scope, serverId), kind] });
  }
}
