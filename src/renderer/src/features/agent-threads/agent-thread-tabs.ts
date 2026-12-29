import { type AgentTask, type AgentTaskRuntime, AUTO_MACHINE_ID } from "@pokebots/contracts/ipc";
import { TOAST_DURATION, toast } from "@pokebots/ui";
import { DRAFT_THREAD_ID, MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { currentText } from "@pokebots/ui/text";
import { createEffect, createSignal, onCleanup, untrack } from "solid-js";
import { isConnectionLoss } from "../../connection-loss";
import { measureUiClickToPaint } from "../../renderer-timing";
import { createScopeGuard } from "../../scope-lifetime";
import type { AgentTasks } from "../agent-tasks/agent-tasks-state";
import type { ThreadSendResult } from "../conversation/conversation-types";
import { isStartingThreadId, type StartingThread, type StartingThreads, startingThreads } from "./starting-threads";
import {
  type AgentThreadTabs,
  addPendingThreadDelete,
  forgetPendingThreadDeletes,
  type PendingThreadDelete,
  readPendingThreadDeletes,
  readThreadTabs,
  type ThreadTabsByServer,
  takePendingThreadDelete,
  writeThreadsSeenThrough,
  writeThreadTabs,
} from "./thread-tabs-storage";

const NO_TABS: AgentThreadTabs = { active: null, side: [] };
/** The window that shows the Undo toast finishes the delete. Another window waits this much longer. */
const OTHER_WINDOW_DELAY_MS = 5_000;

export interface AgentThreadTabsOptions {
  serverId: () => string;
  activeAgentId: () => string | undefined;
  tasks: AgentTasks;
  /** The threads that wait for their start. Default: the ones of this window. */
  starts?: StartingThreads | undefined;
}

/** The model choice of a thread, with the account left to the agent. */
function withoutThreadAccount({ provider, model, reasoningEffort }: AgentTaskRuntime): AgentTaskRuntime {
  return { provider, model, reasoningEffort };
}

/**
 * The sessions of each agent on this device: which session is the main session, and which side
 * threads have a tab in the side panel. The main session is the one that the user created or opened
 * last; the agent shows it when it opens. The threads themselves, and whether they are archived, come
 * from the host. A main session that is archived or deleted, also on another device, falls back to the
 * agent's own chat. Make it in the owner of the server: when that owner ends, each delete that waits
 * for its Undo time runs at once.
 */
export function createAgentThreadTabs(options: AgentThreadTabsOptions) {
  const { serverId, activeAgentId, tasks } = options;
  const starts = options.starts ?? startingThreads;
  const scopeIsCurrent = createScopeGuard();
  /** The server of this state. On desktop the server scope makes the state again for each server. */
  const ownServerId = untrack(serverId);
  const [tabsByServer, setTabsByServer] = createFreshSignal<ThreadTabsByServer>(readThreadTabs());
  /** Agents with a new session. A new session that has no message is not kept after a restart. */
  const [draftIds, setDraftIds] = createFreshSignal<ReadonlyMap<string, string>>(new Map());
  const draftId = (agentId: string) => draftIds().get(agentId) ?? DRAFT_THREAD_ID;
  const draftKey = (agentId: string) => JSON.stringify([agentId, draftId(agentId)]);
  const [drafts, setDrafts] = createFreshSignal<ReadonlySet<string>>(new Set());
  /** The model that the new session of an agent starts on, when the person picked one before the first message. */
  const [draftRuntimes, setDraftRuntimes] = createSignal<ReadonlyMap<string, AgentTaskRuntime>>(new Map());
  const draftRuntime = (agentId: string): AgentTaskRuntime | null => draftRuntimes().get(draftKey(agentId)) ?? null;
  function setDraftRuntime(agentId: string, runtime: AgentTaskRuntime | null): void {
    // An account is signed in on the server, so a thread with its own account runs there.
    if (runtime?.providerAccountId && draftRunOns().get(draftKey(agentId))) setDraftRunOn(agentId, null);
    const key = draftKey(agentId);
    setDraftRuntimes((current) => {
      const next = new Map(current);
      if (runtime) next.set(key, runtime);
      else next.delete(key);
      return next;
    });
  }
  /** A draft can follow the server default, choose Auto or a runner, or explicitly stay on this server. */
  const [draftRunOns, setDraftRunOns] = createSignal<ReadonlyMap<string, string | null>>(new Map());
  function draftRunOn(agentId: string): string | null {
    const choice = draftRunOns().get(draftKey(agentId));
    if (choice === undefined && draftRuntime(agentId)?.providerAccountId) return null;
    if (choice === undefined || choice === AUTO_MACHINE_ID) return tasks.autoPlaceable() ? AUTO_MACHINE_ID : null;
    return choice;
  }
  function setDraftRunOn(agentId: string, runOn: string | null | undefined): void {
    const runtime = draftRuntime(agentId);
    if (runOn && runtime?.providerAccountId) setDraftRuntime(agentId, withoutThreadAccount(runtime));
    const key = draftKey(agentId);
    setDraftRunOns((current) => {
      const next = new Map(current);
      if (runOn === undefined) next.delete(key);
      else next.set(key, runOn);
      return next;
    });
  }
  /** Threads that wait for the end of their Undo time before the delete. */
  const [hidden, setHidden] = createFreshSignal<ReadonlySet<string>>(new Set());
  /** The message that a side thread scrolls to when it shows, after a click on "Branched from". */
  const [messageFocus, setMessageFocus] = createSignal<ThreadMessageFocus | null>(null);

  /** The id of the task of a thread that started, for the id that it had before. Other ids stay. */
  function currentId(id: string): string {
    const start = isStartingThreadId(id) ? starts.get(id) : undefined;
    return start?.done && start.task ? start.task.id : id;
  }
  function storedTabs(agentId: string): AgentThreadTabs {
    const stored = tabsByServer()[serverId()]?.[agentId] ?? NO_TABS;
    return stored.active === null ? stored : { ...stored, active: currentId(stored.active) };
  }
  /** The threads that this window started. They show before the first thread list of the agent loads. */
  const startedTasks = (agentId: string): AgentTask[] =>
    starts.started(serverId()).flatMap((entry) => (entry.task && entry.agentId === agentId ? [entry.task] : []));
  const task = (agentId: string, id: string): AgentTask | undefined =>
    (tasks.snapshot(agentId)?.tasks ?? startedTasks(agentId)).find((entry) => entry.id === id);
  const shown = (agentId: string, id: string): boolean => {
    const entry = task(agentId, id);
    return entry !== undefined && entry.state !== "closed" && !hidden().has(id);
  };
  /** The side threads with a tab in the side panel that shows. */
  const sideIds = (agentId: string): string[] => storedTabs(agentId).side.filter((id) => shown(agentId, id));
  /** The side panel tabs that a write keeps. Before the thread list loads, no stored tab is dropped. */
  const keptSideIds = (agentId: string): string[] =>
    tasks.snapshot(agentId) ? sideIds(agentId) : storedTabs(agentId).side.filter((id) => !hidden().has(id));
  const hasDraft = (agentId: string) => drafts().has(agentId);
  /** The main session of an agent: a side thread, also one that starts, a new session, or the agent's own chat. */
  function activeId(agentId: string): string {
    const active = storedTabs(agentId).active;
    if (active === DRAFT_THREAD_ID) return hasDraft(agentId) ? DRAFT_THREAD_ID : MAIN_THREAD_ID;
    if (active !== null && isStartingThreadId(active)) return starts.get(active) ? active : MAIN_THREAD_ID;
    return active !== null && shown(agentId, active) ? active : MAIN_THREAD_ID;
  }

  /**
   * Writes the main session and the side panel tabs of one agent. Another window can write other
   * agents, so the stored value is read first. Without `side`, the side panel keeps its tabs, less the
   * thread that becomes the main session.
   */
  function writeTabs(agentId: string, tabs: { active: string | null; side?: string[] } | null): void {
    const server = serverId();
    const stored = readThreadTabs();
    const agents = { ...stored[server] };
    const side = tabs?.side ?? keptSideIds(agentId).filter((id) => id !== tabs?.active);
    if (tabs && (side.length > 0 || tabs.active !== null)) agents[agentId] = { active: tabs.active, side };
    else delete agents[agentId];
    const next = { ...stored, [server]: agents };
    if (Object.keys(agents).length === 0) delete next[server];
    setTabsByServer(() => next);
    writeThreadTabs(next);
    // The scroll to a message belongs to the session that opened at it. Another session ends it, so the
    // thread does not scroll there again when its view shows again.
    const focus = untrack(messageFocus);
    if (focus && focus.taskId !== tabs?.active) setMessageFocus(null);
  }

  function setDraft(agentId: string, shownDraft: boolean): void {
    setDrafts((current) => {
      if (current.has(agentId) === shownDraft) return current;
      const next = new Set(current);
      if (shownDraft) next.add(agentId);
      else next.delete(agentId);
      return next;
    });
  }

  /** The side panel tabs to keep: all of them, less `id`. */
  const sideWithout = (agentId: string, id: string) => keptSideIds(agentId).filter((entry) => entry !== id);

  /**
   * Opens a session and makes it the main session. A new session that the user leaves without a
   * message closes.
   */
  function open(agentId: string, target: string): void {
    const startedAt = performance.now();
    const id = currentId(target);
    if (id !== DRAFT_THREAD_ID) setDraft(agentId, false);
    writeTabs(agentId, { active: id === MAIN_THREAD_ID ? null : id, side: sideWithout(agentId, id) });
    measureUiClickToPaint("switch-thread", startedAt, performance.now() - startedAt);
  }

  /**
   * Opens the session of a conversation thread from outside the header, for example a notification:
   * a side thread, or the agent's own chat for a thread that is no side thread. An archived side
   * thread does not open, and the main session stays.
   */
  async function openConversation(agentId: string, threadId: string): Promise<void> {
    const find = () =>
      tasks.snapshot(agentId)?.tasks.find((entry) => entry.id === threadId || entry.threadId === threadId);
    if (!find() && tasks.available()) await tasks.loadTasks(agentId);
    if (!scopeIsCurrent()) return;
    const entry = find();
    if (!entry) open(agentId, MAIN_THREAD_ID);
    else if (entry.state !== "closed") open(agentId, entry.id);
  }

  /** Starts a new session and makes it the main session. Its first message starts the thread. */
  function startSearchDraft(agentId: string): void {
    startNew(agentId, `search:${crypto.randomUUID()}`);
  }
  function startNew(agentId: string, id: string = DRAFT_THREAD_ID): void {
    setDraftIds((current) => new Map(current).set(agentId, id));
    setDraft(agentId, true);
    writeTabs(agentId, { active: DRAFT_THREAD_ID });
  }

  /** Closes the new session of an agent. The agent's own chat becomes the main session. */
  function closeDraft(agentId: string): void {
    if (!hasDraft(agentId)) return;
    setDraftRunOn(agentId, undefined);
    setDraft(agentId, false);
    if (activeId(agentId) === DRAFT_THREAD_ID) writeTabs(agentId, { active: null });
  }

  /**
   * Moves a session to the side panel, where its thread shows beside the main session. When the
   * thread was the main session, the agent's own chat becomes the main session.
   */
  function toSide(agentId: string, id: string): void {
    if (id === MAIN_THREAD_ID || id === DRAFT_THREAD_ID) return;
    const active = storedTabs(agentId).active;
    writeTabs(agentId, { active: active === id ? null : active, side: [...sideWithout(agentId, id), id] });
  }

  /** Moves a side panel tab back to the chat, where its thread becomes the main session. */
  function toChat(agentId: string, id: string): void {
    open(agentId, id);
  }

  /** Closes a side panel tab. The thread stays in the thread list. */
  function closeSide(agentId: string, id: string): void {
    writeTabs(agentId, { active: storedTabs(agentId).active, side: sideWithout(agentId, id) });
  }

  /** Moves a side panel tab to an index among the side panel tabs. */
  function moveSide(agentId: string, id: string, index: number): void {
    const side = keptSideIds(agentId).filter((entry) => entry !== id);
    side.splice(index, 0, id);
    writeTabs(agentId, { active: storedTabs(agentId).active, side });
  }

  /**
   * Archives a thread. When the host archived it, it leaves the side panel, and as the main session it
   * gives way to the agent's own chat. The thread then shows in the archived list.
   */
  async function archive(agentId: string, id: string): Promise<void> {
    if (!(await tasks.closeTask(agentId, id)) || !scopeIsCurrent()) return;
    release(agentId, id);
  }

  /** Takes a thread out of the side panel, and gives the main session to the agent's own chat if it had it. */
  function release(agentId: string, id: string): void {
    const active = storedTabs(agentId).active;
    writeTabs(agentId, { active: active === id ? null : active, side: sideWithout(agentId, id) });
  }

  /** Restores an archived thread and opens it. */
  async function restore(agentId: string, id: string): Promise<void> {
    if (task(agentId, id)?.state === "closed" && !(await tasks.reopenTask(agentId, id))) return;
    if (scopeIsCurrent()) open(agentId, id);
  }

  async function rename(agentId: string, id: string, title: string): Promise<void> {
    await tasks.renameTask(agentId, id, title);
  }

  /**
   * Deletes that wait for the end of the Undo time, by thread. A server switch ends this scope and the
   * Undo time with it: each delete then runs at once, against the server it was made on.
   */
  const pendingDeletes = new Map<string, () => void>();
  /** Stored deletes of other windows or of an earlier session, which this window finishes. */
  const storedDeleteTimers = new Set<ReturnType<typeof setTimeout>>();
  onCleanup(() => {
    for (const timer of storedDeleteTimers) clearTimeout(timer);
    for (const commit of [...pendingDeletes.values()]) commit();
  });

  function setHiddenThread(id: string, hide: boolean): void {
    setHidden((current) => {
      if (current.has(id) === hide) return current;
      const next = new Set(current);
      if (hide) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /**
   * The thread is archived at once, so it stays archived also when the app quits, and a toast offers
   * Undo. The host deletes it only when the time is over. The delete is stored on this device until
   * then, so a later start of the app finishes it. Each request goes to the server of the delete.
   */
  async function remove(agentId: string, id: string): Promise<void> {
    const entry = task(agentId, id);
    if (!entry || hidden().has(id)) return;
    const server = serverId();
    const wasActive = activeId(agentId) === id;
    const wasSide = storedTabs(agentId).side.includes(id);
    const restore = entry.state !== "closed";
    release(agentId, id);
    setHiddenThread(id, true);

    /** Undo: the thread shows again where it was, as the main session or in the side panel. */
    function showTab(): void {
      setHiddenThread(id, false);
      if (wasActive) open(agentId, id);
      else if (wasSide) toSide(agentId, id);
    }

    // The archive shows its own error. The thread then stays where it was.
    if (restore && !(await tasks.closeTask(agentId, id, server))) {
      if (scopeIsCurrent()) showTab();
      return;
    }
    const pending: PendingThreadDelete = {
      serverId: server,
      agentId,
      threadId: id,
      deadline: Date.now() + TOAST_DURATION,
      restore,
    };
    addPendingThreadDelete(pending);
    // The scope ended during the archive: the next start finishes the delete.
    if (!scopeIsCurrent()) return;

    const toastId = `agent-thread-delete-${server}-${id}`;
    let settled = false;
    function settle(): boolean {
      if (settled) return false;
      settled = true;
      pendingDeletes.delete(id);
      // A scope cleanup can call this, and a write to the Toaster from there stops the reactive system.
      queueMicrotask(() => toast.dismiss(toastId));
      return true;
    }
    async function undo(): Promise<void> {
      if (!settle()) return;
      takePendingThreadDelete(pending);
      if (!scopeIsCurrent()) return;
      // A thread that does not open again stays in the archived list.
      if (restore && !(await tasks.reopenTask(agentId, id, server))) {
        if (scopeIsCurrent()) setHiddenThread(id, false);
        return;
      }
      if (scopeIsCurrent()) showTab();
    }
    async function commit(): Promise<void> {
      if (!settle()) return;
      const deleted = await tasks.deleteTask(agentId, id, server);
      // A delete that failed after this scope ended stays stored: the next start finishes it. A
      // thread that the host kept while the scope is current comes back in the archived list.
      if (deleted || scopeIsCurrent()) takePendingThreadDelete(pending);
      if (!deleted && scopeIsCurrent()) setHiddenThread(id, false);
    }
    pendingDeletes.set(id, () => void commit());
    const { t } = currentText();
    toast(t("conversation.threads.deleteUndo.title", { title: entry.title }), {
      id: toastId,
      duration: TOAST_DURATION,
      action: { label: t("conversation.threads.deleteUndo.action"), onClick: () => void undo() },
      onAutoClose: () => void commit(),
      onDismiss: () => void commit(),
    });
  }

  /** Finishes a stored delete of this server that no window of this session owns. */
  async function finishStoredDelete(entry: PendingThreadDelete): Promise<void> {
    if (pendingDeletes.has(entry.threadId)) return;
    // Another window finished it, or its Undo restored the thread.
    if (!takePendingThreadDelete(entry)) {
      if (scopeIsCurrent()) setHiddenThread(entry.threadId, false);
      return;
    }
    const deleted = await tasks.deleteTask(entry.agentId, entry.threadId, entry.serverId);
    if (deleted) return;
    if (scopeIsCurrent()) setHiddenThread(entry.threadId, false);
    else addPendingThreadDelete(entry);
  }

  // The stored deletes of this server stay hidden. The window that shows their toast finishes them;
  // after that window's time, or after a quit, this window does.
  createEffect(
    () => serverId(),
    (server) => {
      for (const entry of readPendingThreadDeletes()) {
        if (entry.serverId !== server || pendingDeletes.has(entry.threadId)) continue;
        setHiddenThread(entry.threadId, true);
        const timer = setTimeout(
          () => {
            storedDeleteTimers.delete(timer);
            void finishStoredDelete(entry);
          },
          Math.max(0, entry.deadline + OTHER_WINDOW_DELAY_MS - Date.now()),
        );
        storedDeleteTimers.add(timer);
      }
    },
  );

  /** Sends a message to a side thread. An archived thread is restored first. */
  async function send(
    agentId: string,
    id: string,
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId: string | null = null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
  ): Promise<boolean> {
    if (task(agentId, id)?.state === "closed" && !(await tasks.reopenTask(agentId, id))) return false;
    return tasks.sendToTask(agentId, id, text, attachmentDraftIds, replyToMessageId, createArtifact, queueOnly, steer);
  }

  /** Sends a message to a side thread with optimistic pending-send result reporting. */
  async function deliver(
    agentId: string,
    id: string,
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId: string | null = null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
    clientMessageId?: string,
  ): Promise<ThreadSendResult> {
    if (task(agentId, id)?.state === "closed" && !(await tasks.reopenTask(agentId, id))) return { error: null };
    return tasks.deliverToTask(
      agentId,
      id,
      text,
      attachmentDraftIds,
      replyToMessageId,
      createArtifact,
      queueOnly,
      steer,
      clientMessageId,
    );
  }

  /** Ends the new session of an agent: a thread took its place. */
  function endDraft(agentId: string): void {
    setDraftRuntime(agentId, null);
    setDraftRunOn(agentId, undefined);
    setDraft(agentId, false);
  }

  /** Puts a thread in the place of `from` as the main session, unless the user opened another one. */
  function replaceActive(agentId: string, from: string, to: string): void {
    if (scopeIsCurrent()) {
      const { active } = tabsByServer()[serverId()]?.[agentId] ?? NO_TABS;
      if (active === from) writeTabs(agentId, { active: to });
      return;
    }
    // The user left the server while the thread started. It is still the main session there (#9123).
    const stored = readThreadTabs();
    const tabs = stored[ownServerId]?.[agentId] ?? NO_TABS;
    if (tabs.active !== from) return;
    writeThreadTabs({
      ...stored,
      [ownServerId]: { ...stored[ownServerId], [agentId]: { ...tabs, active: to } },
    });
  }

  /** The first message of a new session starts the thread, which takes its place as the main session. */
  async function sendDraft(agentId: string, text: string, attachmentDraftIds: string[]): Promise<boolean> {
    const started = await tasks.startTask(
      agentId,
      text,
      attachmentDraftIds,
      draftRuntime(agentId) ?? undefined,
      draftRunOn(agentId),
    );
    if (!started) return false;
    replaceActive(agentId, DRAFT_THREAD_ID, started.id);
    if (scopeIsCurrent()) endDraft(agentId);
    return true;
  }

  /**
   * Shows the thread of a first message at once, in the place of the new session, before the host knows
   * of it. Gives the id that the thread has until the host answers.
   */
  function beginStart(agentId: string, text: string, clientMessageId: string): string {
    const entry = starts.add({
      serverId: ownServerId,
      agentId,
      text,
      clientMessageId,
      runtime: draftRuntime(agentId),
      runOn: draftRunOn(agentId),
    });
    replaceActive(agentId, DRAFT_THREAD_ID, entry.id);
    if (scopeIsCurrent()) endDraft(agentId);
    return entry.id;
  }

  /**
   * Delivers a message to a thread that `beginStart` made: the first one starts the thread on the host,
   * with a `clientMessageId` that the host keeps, so a repeat gives the same thread. A message after the
   * start goes to the thread.
   */
  async function deliverStart(
    agentId: string,
    startId: string,
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId: string | null = null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
    clientMessageId?: string,
  ): Promise<ThreadSendResult> {
    const entry = starts.get(startId);
    if (entry?.task)
      return deliver(
        agentId,
        entry.task.id,
        text,
        attachmentDraftIds,
        replyToMessageId,
        createArtifact,
        queueOnly,
        steer,
        clientMessageId,
      );
    starts.update(startId, { attempted: true, failed: false });
    const result = await tasks.startTaskResult(
      agentId,
      text,
      attachmentDraftIds,
      clientMessageId,
      entry?.runtime ?? undefined,
      entry?.runOn,
    );
    if ("error" in result) {
      // The host made no thread, so the next try can start with another model or machine.
      if (!isConnectionLoss(result.reference))
        starts.update(startId, { failed: true, attempted: false, runtimeChanged: false });
      return result;
    }
    starts.update(startId, { task: result.task });
    // A host that cannot name the first message leaves the id empty: the thread settles by content.
    return { messageId: result.task.firstMessageId ?? "", startedTaskId: result.task.id };
  }

  /**
   * The thread takes the id of its task. The caller moves the pending messages and the message box in the
   * same step, so the view never shows one without the other.
   */
  function finishStart(agentId: string, startId: string): void {
    const entry = starts.get(startId);
    if (!entry?.task || entry.done) return;
    starts.update(startId, { done: true });
    replaceActive(agentId, startId, entry.task.id);
    if (!entry.runtimeChanged) return;
    void tasks.updateTaskRuntime({
      agentId,
      taskId: entry.task.id,
      // The task has the account that the start named, so a choice without one clears it.
      ...(entry.runtime
        ? { ...(tasks.accountSettable() ? { providerAccountId: null } : {}), ...entry.runtime }
        : { inherit: true }),
    });
  }

  /** The user took the first message back. The thread becomes a new session again, with its model and machine. */
  function cancelStart(agentId: string, startId: string): string | undefined {
    const entry = starts.get(startId);
    if (!entry || entry.done) return;
    const wasActive = activeId(agentId) === startId;
    starts.remove(startId);
    if (!wasActive) return;
    startSearchDraft(agentId);
    setDraftRuntime(agentId, entry.runtime);
    setDraftRunOn(agentId, entry.runOn);
    return draftId(agentId);
  }

  /** Sets the model of a thread that starts. A start on its way keeps its model, and the task gets the new one. */
  function setStartRuntime(startId: string, runtime: AgentTaskRuntime | null): void {
    const entry = starts.get(startId);
    if (!entry) return;
    const movesHome = runtime?.providerAccountId !== undefined && !entry.attempted;
    starts.update(startId, { runtime, runtimeChanged: entry.attempted, ...(movesHome ? { runOn: null } : {}) });
  }

  /** Sets the machine of a thread that starts, before its start leaves. */
  function setStartRunOn(startId: string, runOn: string | null): void {
    const entry = starts.get(startId);
    if (entry?.attempted !== false) return;
    starts.update(startId, {
      runOn,
      ...(runOn && entry.runtime?.providerAccountId ? { runtime: withoutThreadAccount(entry.runtime) } : {}),
    });
  }

  /** The threads of an agent that the host did not confirm yet. */
  const starting = (agentId: string): StartingThread[] => starts.waiting(serverId(), agentId);

  /** One id for the view of a thread, before and after its start, so the view does not open it again. */
  const viewId = (agentId: string, id: string): string =>
    starts.started(serverId()).find((entry) => entry.agentId === agentId && entry.task?.id === id)?.id ?? id;

  // A start can end after a server switch, in the state of the server from before. The state that shows
  // the server now adds the thread to its list.
  const listedStarts = new Set(untrack(() => starts.started(ownServerId)).map((entry) => entry.id));
  createEffect(
    () => starts.started(ownServerId),
    (entries) => {
      for (const entry of entries) {
        if (listedStarts.has(entry.id)) continue;
        listedStarts.add(entry.id);
        if (entry.task) tasks.rememberTask(entry.task);
      }
    },
  );

  /** Runs a queued message of the agent's own chat in a new thread, and opens it. */
  async function runQueuedMessage(agentId: string, deliveryId: string): Promise<void> {
    const started = await tasks.runQueuedMessageAsTask(agentId, deliveryId);
    if (!started || !scopeIsCurrent()) return;
    open(agentId, started.id);
  }

  /**
   * Copies a conversation through an agent answer into a new thread, which becomes the main session,
   * as a queued message that runs in a new thread does. Resolves true when the branch opened.
   */
  async function branch(agentId: string, sourceTaskId: string | null, messageId: string): Promise<boolean> {
    const started = await tasks.branchTask(agentId, sourceTaskId, messageId);
    if (!started || !scopeIsCurrent()) return false;
    open(agentId, started.id);
    return true;
  }

  /**
   * Opens a side thread at one of its messages. An archived thread is restored, as from the menu. The list
   * has every open thread, so a thread that the list does not have is archived. A thread in the side
   * panel stays there and scrolls to the message beside the chat.
   */
  async function openAt(agentId: string, id: string, messageId: string): Promise<void> {
    setMessageFocus({ taskId: id, messageId, nonce: (messageFocus()?.nonce ?? 0) + 1 });
    if (!task(agentId, id) && !(await tasks.reopenTask(agentId, id))) return;
    if (!scopeIsCurrent() || sideIds(agentId).includes(id)) return;
    await restore(agentId, id);
  }

  /** Removes the sessions state of a deleted agent. */
  function forgetAgent(agentId: string): void {
    forgetPendingThreadDeletes(serverId(), agentId);
    writeThreadsSeenThrough(serverId(), agentId, null);
    setDraft(agentId, false);
    starts.forgetAgent(serverId(), agentId);
    writeTabs(agentId, null);
  }

  // The open thread and the threads in the side panel keep their conversations. The conversations of
  // the other threads go when there are too many, and the thread reads it again when its tab opens.
  createEffect(
    () => {
      const agentId = activeAgentId();
      return agentId ? [activeId(agentId), ...sideIds(agentId)].join("\n") : "";
    },
    (key) => tasks.showConversations(key ? key.split("\n") : []),
  );

  // The open thread and the threads in the side panel read their conversations once, also when their
  // tabs are open after a restart. Events then keep them current. A thread that waits for its read is
  // not read again when another thread loads; it is read again only after it stops waiting and waits again.
  let reading: ReadonlySet<string> = new Set();
  createEffect(
    () => {
      const agentId = activeAgentId();
      if (!agentId) return null;
      const ids = [activeId(agentId), ...sideIds(agentId)].filter(
        (id) => id !== MAIN_THREAD_ID && id !== DRAFT_THREAD_ID && !isStartingThreadId(id) && !tasks.conversation(id),
      );
      return ids.length === 0 ? null : [agentId, ...ids].join("\n");
    },
    (key) => {
      const [agentId = "", ...ids] = key?.split("\n") ?? [];
      for (const id of ids) if (!reading.has(id)) tasks.openTask(agentId, id);
      reading = new Set(ids);
    },
  );

  return {
    sideIds,
    hasDraft,
    activeId,
    hidden,
    open,
    openConversation,
    startNew,
    startSearchDraft,
    draftId,
    closeDraft,
    toSide,
    toChat,
    closeSide,
    moveSide,
    archive,
    restore,
    rename,
    remove,
    send,
    deliver,
    sendDraft,
    beginStart,
    deliverStart,
    finishStart,
    cancelStart,
    setStartRuntime,
    setStartRunOn,
    starting,
    startedTasks,
    viewId,
    draftRuntime,
    setDraftRuntime,
    draftRunOn,
    setDraftRunOn,
    runQueuedMessage,
    branch,
    openAt,
    messageFocus,
    forgetAgent,
  };
}

/**
 * A signal whose read gives the last write at once. A write in an event handler reaches a plain signal
 * only after the flush, and a tab action reads the tabs again in the same handler: a stale read there
 * would write a closed tab back.
 */
function createFreshSignal<T>(initial: T): [() => T, (next: (current: T) => T) => void] {
  let latest = initial;
  // The value lives in `latest`; the signal only tells readers that it changed.
  const [version, setVersion] = createSignal(0);
  return [
    () => {
      version();
      return latest;
    },
    (next) => {
      latest = next(latest);
      setVersion((current) => current + 1);
    },
  ];
}

/** A message that a side thread scrolls to once. A new request has a new nonce. */
export interface ThreadMessageFocus {
  taskId: string;
  messageId: string;
  nonce: number;
}

export type AgentThreadTabsState = ReturnType<typeof createAgentThreadTabs>;
