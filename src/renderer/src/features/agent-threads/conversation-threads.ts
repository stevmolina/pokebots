import {
  type AgentApproval,
  type AgentContextState,
  type AgentEvent,
  type AgentTask,
  AUTO_MACHINE_ID,
  changedThreadAccount,
  type ThreadSettlementPatch,
  type ThreadSettlementState,
} from "@pokebots/contracts/ipc";
import { isAgentTaskActive, taskApproval } from "@pokebots/team-client/agent-tasks";
import { isInternalTask, raisedWaits, shownChatKey } from "@pokebots/team-client/chat-lineage";
import {
  type ChatPhase,
  type ChatState,
  type ChatVisits,
  chatPlaceState,
  chatSettledBy,
  chatVisitsAfter,
} from "@pokebots/team-client/chat-state";
import type { AgentProfile } from "@pokebots/ui/data";
import type { AgentThreadOlderMessages } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { sessionChatList } from "@pokebots/ui/features/conversation/threads/session-chats";
import {
  sideThreadTabs,
  type ThreadListsInput,
  threadLists,
} from "@pokebots/ui/features/conversation/threads/thread-items";
import {
  DRAFT_THREAD_ID,
  MAIN_THREAD_ID,
  type ThreadHeaderProps,
  type ThreadItem,
  type ThreadSettlementActions,
  type ThreadStatus,
  threadBusy,
} from "@pokebots/ui/features/conversation/threads/thread-types";
import type { SidebarAgentState, SidebarWaitReason } from "@pokebots/ui/features/sidebar/sidebar-types";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import type { AgentTasks } from "../agent-tasks/agent-tasks-state";
import { threadDraftKey } from "../conversation/conversation-keys";
import type {
  BrowserTakeoverRequest,
  ComposerDraft,
  ConversationBranchSource,
  ConversationThreads,
  PromptAnswerOptions,
  SideThread,
  ThreadPlacement,
  ThreadRuntimeControl,
} from "../conversation/conversation-types";
import type { ServerThreadSettlementSource } from "../sidebar/sidebar-active-threads";
import type { AgentThreadTabsState } from "./agent-thread-tabs";

type PromptEvent = Extract<AgentEvent, { type: "prompt" }>;

export interface ConversationThreadsInput {
  serverId: string | undefined;
  reconnecting: boolean;
  /** The visits of this device to the chats of each agent. Missing: each chat shows in the section of its state. */
  visits?: ChatVisitsStore | undefined;
  onOpenIndependent: (url: string, agentId: string, taskId: string | null | undefined) => void;
  agent: { id: string; updatedAt: string };
  /** The title of the agent's own chat in the session list. */
  mainTitle: string;
  /** What the agent's own chat does now, and its unread messages. */
  mainChat: () => MainChatActivity;
  tasks: AgentTasks;
  tabs: AgentThreadTabsState;
  drafts?: Readonly<Record<string, ComposerDraft>>;
  /** The approvals that wait on the server. A side thread's turn waits for the one of its own thread. */
  approvals: readonly AgentApproval[];
  /** The questions that wait on the server. A side thread's turn waits for the one of its own thread. */
  prompts: readonly PromptEvent[];
  /** The browser takeovers that wait on the server. A side thread's turn waits for the one of its own thread. */
  takeovers: readonly BrowserTakeoverRequest[];
  /** What the internal work of each chat waits for (`raisedTaskWaits`). */
  raisedWaits?: (() => ReadonlyMap<string, SidebarWaitReason>) | undefined;
  newThreadTitle: string;
  onRespondApproval: (
    approval: AgentApproval,
    decision: "accept" | "decline",
    options?: PromptAnswerOptions,
  ) => Promise<boolean>;
  /**
   * The context of each side thread that reported it, by thread id. Only this computer reports it.
   * Read only by `contextState`, so a new runtime snapshot does not build the threads again.
   */
  contextStates?: (() => Readonly<Record<string, AgentContextState>>) | undefined;
  /** Missing when the host cannot compact a side thread. */
  onCompactContext?: ((taskId: string) => Promise<void>) | undefined;
  /**
   * Opens the agent's own chat at a message, as a search result does. Resolves false when the chat does
   * not have the message. Without it, a click on "Branched from" opens the agent's own chat at its latest message.
   */
  onOpenMainMessage?: ((messageId: string) => Promise<boolean>) | undefined;
  /** Copies a shareable deep link for a session (main chat or side thread). */
  onCopyLink?: ((id: string) => void) | undefined;
  /**
   * The agents that a new session can move to, from the agent picker of its empty view. Missing in a
   * window that shows one agent.
   */
  draftAgents?: DraftAgentsInput | undefined;
  /**
   * The settle state that the host of the agent keeps for the user (`thread-settlement-v1`), the same
   * state that the sidebar shows. Missing when the host does not keep it, or before the first read:
   * the Chats tab then settles only archived sessions, and Settle archives.
   */
  settlement?: ConversationThreadSettlement | undefined;
}

/** The visits of this device to the chats of each agent, for as long as the conversation of the window. */
export interface ChatVisitsStore {
  /** The visits to the chats of one agent, by the scope from `chatVisitScope`. */
  visits: (scope: string) => ChatVisits;
}

/** The key of one agent on one server in a `ChatVisitsStore`. */
function chatVisitScope(serverId: string | undefined, agentId: string): string {
  return JSON.stringify([serverId ?? null, agentId]);
}

const NO_VISITS: ChatVisits = new Map();

interface OpenChat {
  scope: string;
  open: { key: string; state: ChatState } | undefined;
}

/**
 * Keeps the visits of this device to the chats of each agent, so a chat that the user opens keeps its
 * place in the lists while it is open. `shown` gives the agent on screen and its chats. When the open
 * chat, its state or the agent changes, the chat that was open gets its leave time.
 */
export function createChatVisits(
  shown: () => { serverId: string | undefined; agentId: string; header: ThreadHeaderProps } | undefined,
): ChatVisitsStore {
  const [all, setAll] = createSignal<ReadonlyMap<string, ChatVisits>>(new Map());
  const current = createMemo(
    (): OpenChat | undefined => {
      const value = shown();
      if (!value) return undefined;
      const { header } = value;
      const scope = chatVisitScope(value.serverId, value.agentId);
      const chat = sessionChatList(header).find((entry) => entry.key === header.activeId);
      // The state that the list shows, with the earlier visit. A chat that the list keeps out of Settled
      // after a host settle opens with that state, so it does not move to Settled when it opens again.
      const earlier = chat && untrack(() => all().get(scope)?.get(chat.key));
      return {
        scope,
        open: chat ? { key: chat.key, state: chatPlaceState(chat, earlier, Date.now()) } : undefined,
      };
    },
    {
      equals: (left, right) =>
        left?.scope === right?.scope &&
        left?.open?.key === right?.open?.key &&
        left?.open?.state === right?.open?.state,
    },
  );
  let previous: string | undefined;
  createEffect(
    () => current(),
    (open) => {
      const now = Date.now();
      const left = previous !== undefined && previous !== open?.scope ? previous : undefined;
      previous = open?.scope;
      setAll((visits) => {
        let next: Map<string, ChatVisits> | undefined;
        const put = (scope: string, open: OpenChat["open"]) => {
          const before = (next ?? visits).get(scope) ?? NO_VISITS;
          const after = chatVisitsAfter(before, open, now);
          if (after === before) return;
          next ??= new Map(visits);
          next.set(scope, after);
        };
        if (left !== undefined) put(left, undefined);
        if (open) put(open.scope, open.open);
        return next ?? visits;
      });
    },
  );
  return { visits: (scope) => all().get(scope) ?? NO_VISITS };
}

/** The agent's own chat for its row: the caller reads it from its turns, because it has no task. */
export interface MainChatActivity {
  updatedAt?: string;
  activity?: ThreadItem["activity"];
  status: ThreadStatus;
  phase: ChatPhase;
  unread: number;
}

/** The settle state of the agent's host, as the sidebar reads and changes it. */
interface ConversationThreadSettlement {
  /** The state that the host keeps for one chat of the agent: `main` or a side thread's task id. */
  state: (threadId: string) => ThreadSettlementState | undefined;
  /** Shows the changes at once and sends them to the host. */
  update: (patches: ThreadSettlementPatch[]) => void;
  /** The host reads archived side threads as settled, and an unsettle restores them (`thread-settlement-archived-v1`). */
  archivedSettled: boolean;
}

/**
 * The settle state of one agent from the store that the sidebar uses. Undefined when the host does not
 * keep it or has not answered the first read yet, so Settle archives a session.
 */
export function agentThreadSettlement(
  source: ServerThreadSettlementSource,
  serverId: string | undefined,
  agentId: string,
  archivedSettled = false,
): ConversationThreadSettlement | undefined {
  if (!source.supported(serverId)) return undefined;
  const snapshot = source.snapshot(serverId);
  if (!snapshot) return undefined;
  const states = new Map(
    snapshot.threads.flatMap((state) => (state.agentId === agentId ? [[state.threadId, state] as const] : [])),
  );
  return {
    state: (threadId) => states.get(threadId),
    update: (patches) => source.update(serverId, patches),
    archivedSettled,
  };
}

interface DraftAgentsInput {
  agents: readonly AgentProfile[];
  /** Shows another agent's chat with one of its sessions open. */
  open: (agentId: string, threadId: string) => void;
}

/** How long a send waits for the host to read the machines of a session before it uses the last list. */
const PLACEMENT_READ_WAIT_MS = 2000;

/** Waits for `read`, or for `ms`, whichever is first. A failed read ends the wait too. */
async function waitUpTo(read: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      read.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The threads of one agent, for the conversation. Read it in a memo: it reads the thread state. */
export function conversationThreads(input: ConversationThreadsInput): ConversationThreads {
  const { agent, tasks, tabs, approvals, prompts, takeovers, onCompactContext, draftAgents } = input;
  const agentId = agent.id;
  const snapshot = tasks.snapshot(agentId);
  const list = snapshot?.tasks ?? tabs.startedTasks(agentId);
  const activeId = tabs.activeId(agentId);
  /** Internal work has no row. The one that the person opened from its parent chat shows while it is open. */
  const chats = list.filter((task) => !isInternalTask(task) || task.id === activeId);
  const startingThreads = tabs.starting(agentId);
  /** The open thread, while the host does not have it yet. */
  const starting = startingThreads.find((entry) => entry.id === activeId);
  const listInput: ThreadListsInput = {
    main: { title: input.mainTitle, updatedAt: agent.updatedAt, ...input.mainChat() },
    activeId,
    draft: tabs.hasDraft(agentId),
    tasks: chats,
    draftTitle: input.newThreadTitle,
    starting: startingThreads.map((entry) => ({
      id: entry.id,
      kind: "draft",
      title: entry.title || input.newThreadTitle,
      updatedAt: entry.createdAt,
      status: { kind: entry.failed ? "failed" : "working" },
    })),
    hidden: tabs.hidden(),
    waitsFor: (task) =>
      taskWaitsFor(task, { approvals, prompts, takeovers }) ??
      input.raisedWaits?.().get(shownChatKey({ agentId, taskId: task.id })),
    unread: (task) => tasks.unreadCount(task),
    busy: (task) => tasks.sendingToTask(task.id),
  };
  const lists = threadLists(listInput);
  const draftId = activeId === DRAFT_THREAD_ID ? tabs.draftId(agentId) : undefined;
  const prefix = threadDraftKey({ serverId: input.serverId ?? "local", agentId }, "");
  // Only drafts with unsent work belong in history. A search visit has its own composer.
  const parked = new Set<string>();
  for (const [key, draft] of Object.entries(input.drafts ?? {})) {
    if (!key.startsWith(prefix) || (!draft.text.trim() && !draft.attachments.length)) continue;
    const id = key.slice(prefix.length);
    if (id === draftId || (id !== DRAFT_THREAD_ID && !id.startsWith("search:"))) continue;
    const rowId = id === DRAFT_THREAD_ID ? "search:original" : id;
    parked.add(rowId);
    lists.sessions.push({
      id: rowId,
      kind: "draft",
      title: draft.text.trim().slice(0, 100) || input.newThreadTitle,
      updatedAt: "",
      status: { kind: "idle" },
    });
  }
  // A saved frame can describe the last step. It cannot say that the step is still running.
  if (input.reconnecting) {
    for (const session of lists.sessions) session.reconnecting = true;
  }
  const open =
    activeId === MAIN_THREAD_ID
      ? undefined
      : activeId === DRAFT_THREAD_ID || starting
        ? null
        : list.find((task) => task.id === activeId);
  const approval = open ? taskApproval(open, approvals) : undefined;
  const editable = tasks.editable();
  const olderMessages = (taskId: string): AgentThreadOlderMessages | undefined => {
    const older = tasks.olderMessages(taskId);
    return older ? { loading: older.loading, onLoad: () => void tasks.loadOlderMessages(agentId, taskId) } : undefined;
  };
  const newerMessages = (taskId: string): AgentThreadOlderMessages | undefined => {
    const newer = tasks.newerMessages(taskId);
    return newer ? { loading: newer.loading, onLoad: () => void tasks.loadLatest(agentId, taskId) } : undefined;
  };
  const focus = tabs.messageFocus();
  /**
   * The Run on menu of a session. `taskId` is null for the agent's own chat. The draft, or the thread that
   * starts, keeps its choice until the host has the thread. Auto only picks a machine at the first send.
   */
  const placement = (taskId: string | null, busy: boolean, draft = false): ThreadPlacement | undefined => {
    const { placements } = tasks;
    if (!placements.available()) return undefined;
    const draftRunOn = () => (starting ? starting.runOn : tabs.draftRunOn(agentId));
    const setDraftRunOn = (runOn: string | null) => {
      if (starting) tabs.setStartRunOn(starting.id, runOn);
      else tabs.setDraftRunOn(agentId, runOn);
    };
    const runOn = draft ? draftRunOn() : placements.runOn(agentId, taskId);
    const auto: ThreadPlacement["auto"] =
      draft && tasks.autoPlaceable()
        ? { mode: "draft", selected: runOn === AUTO_MACHINE_ID, onChoose: () => setDraftRunOn(AUTO_MACHINE_ID) }
        : !draft && taskId !== null && placements.autoPicked(agentId, taskId)
          ? { mode: "pinned", waiting: snapshot?.tasks.find((task) => task.id === taskId)?.state === "queued" }
          : undefined;
    let checkedRunOn: string | null | undefined;
    return {
      machines: placements.machines(agentId),
      onOpenIndependent: (url) => input.onOpenIndependent(url, agentId, draft ? undefined : taskId),
      independentServers: placements.independentServers(agentId),
      current: runOn === AUTO_MACHINE_ID ? null : runOn,
      auto,
      busy,
      fresh: draft,
      // Opening the menu reads the machines now; the row's watch reads them once per agent.
      onRefresh: () => void placements.refresh(agentId, true),
      onWatch: () => placements.watch(agentId),
      onChange: (runOn) => {
        if (draft) setDraftRunOn(runOn);
        else void placements.move(agentId, taskId, runOn);
      },
      // A start that left keeps its machine, and the messages behind it follow it.
      sendGuard:
        starting?.attempted && draft
          ? undefined
          : {
              // Reads the machines again, so the question reflects the state at send time. A chat or
              // thread on the home sends without a reload. Auto is a first-send choice, so the host checks it.
              check: async () => {
                const before = draft ? draftRunOn() : placements.runOn(agentId, taskId);
                if (before === null || before === AUTO_MACHINE_ID) return { ok: true as const };
                // A host that does not answer must not hold Send. While the link is down, or when the read
                // is slow, the last known list decides. The host itself refuses a send that it cannot run.
                // The first message of a thread does not wait at all: its thread shows at once.
                const read = input.reconnecting ? undefined : placements.refresh(agentId, true);
                if (read && draft) void read.catch(() => undefined);
                else if (read) await waitUpTo(read, PLACEMENT_READ_WAIT_MS);
                const runOn = draft ? draftRunOn() : placements.runOn(agentId, taskId);
                if (runOn === null || runOn === AUTO_MACHINE_ID) return { ok: true as const };
                checkedRunOn = runOn;
                const known = placements.machines(agentId);
                // The list is empty until its first read, so an empty list says nothing about this machine.
                if (known.length === 0) return { ok: true as const };
                const machine = known.find((candidate) => candidate.id === runOn);
                if (!machine) return { ok: false as const, reason: "removed" as const, machine: runOn };
                if (!machine.online)
                  return {
                    ok: false as const,
                    reason: "offline" as const,
                    machine: placements.machineName(agentId, runOn),
                  };
                return { ok: true as const };
              },
              moveHome: async () => {
                // The dialog stays open while the person decides: a target change since the check
                // owns the choice now, so a stale move home sends nothing.
                const now = draft ? draftRunOn() : placements.runOn(agentId, taskId);
                if (checkedRunOn !== undefined && now !== checkedRunOn) return false;
                if (draft) {
                  setDraftRunOn(null);
                  return true;
                }
                return placements.move(agentId, taskId, null);
              },
            },
    };
  };
  /** The model change that waits for the end of the running turn. The host can undo one that it has. */
  const pendingRuntimeControl = (task: AgentTask | null): Partial<ThreadRuntimeControl> => {
    if (!task) {
      const chosen = starting ? starting.runtime : tabs.draftRuntime(agentId);
      if (!chosen) return {};
      return {
        onInherit: () => {
          if (starting) tabs.setStartRuntime(starting.id, null);
          else tabs.setDraftRuntime(agentId, null);
        },
      };
    }
    const pending = tasks.pendingTaskRuntime(task);
    return {
      ...(pending === undefined ? {} : { pending }),
      ...(task.pendingRuntime === undefined
        ? {}
        : { onUndo: () => void tasks.updateTaskRuntime({ agentId, taskId: task.id, cancelPending: true }) }),
      ...((task.runtime || pending) && pending !== null
        ? { onInherit: () => void tasks.updateTaskRuntime({ agentId, taskId: task.id, inherit: true }) }
        : {}),
    };
  };
  const mainBusy = () => {
    const { status } = input.mainChat();
    return threadBusy(status) || status.kind === "queued";
  };
  /** A thread in the side panel, with the actions of its own message box. */
  const sideThread = (id: string): SideThread | undefined => {
    const task = list.find((entry) => entry.id === id);
    if (!task) return undefined;
    const sideApproval = taskApproval(task, approvals);
    return {
      task,
      placement: placement(task.id, isAgentTaskActive(task)),
      conversation: tasks.conversation(task.id),
      olderMessages: olderMessages(task.id),
      newerMessages: newerMessages(task.id),
      focusMessage: focus?.taskId === task.id ? focus : undefined,
      approval: sideApproval,
      onSend: (text, attachmentDraftIds, replyToMessageId, createArtifact, queueOnly, steer) =>
        tabs.send(agentId, task.id, text, attachmentDraftIds, replyToMessageId, createArtifact, queueOnly, steer),
      onDeliver: (text, attachmentDraftIds, replyToMessageId, createArtifact, queueOnly, steer, clientMessageId) =>
        tabs.deliver(
          agentId,
          task.id,
          text,
          attachmentDraftIds,
          replyToMessageId,
          createArtifact,
          queueOnly,
          steer,
          clientMessageId,
        ),
      onStop: () => tasks.stopTask(agentId, task.id),
      onRead: (messageId) => tasks.markTaskRead(agentId, task.id, messageId),
      onRespondApproval: (decision, options) =>
        sideApproval ? input.onRespondApproval(sideApproval, decision, options) : Promise.resolve(false),
      get contextState() {
        return input.contextStates?.()[task.threadId];
      },
      onCompactContext: onCompactContext ? () => onCompactContext(task.id) : undefined,
    };
  };
  /**
   * The source of a branch. The list has the current title of a listed source. The list can leave out an
   * archived source, so the link's title is the fallback; a link with no title is a deleted source.
   */
  const branchSource = (task: AgentTask): ConversationBranchSource | undefined => {
    const branch = task.branch;
    if (!branch) return undefined;
    const { sourceTaskId, sourceMessageId, throughMessageId } = branch;
    if (sourceTaskId === null)
      return {
        throughMessageId,
        title: null,
        deleted: false,
        onOpen: () => {
          tabs.open(agentId, MAIN_THREAD_ID);
          void input.onOpenMainMessage?.(sourceMessageId);
        },
      };
    const title = list.find((entry) => entry.id === sourceTaskId)?.title ?? branch.sourceTitle;
    return {
      throughMessageId,
      title,
      deleted: title === null,
      onOpen: () => void tabs.openAt(agentId, sourceTaskId, sourceMessageId),
    };
  };
  /** The sessions of this agent: its own chat, its side threads and its new session. */
  const header: ThreadHeaderProps = {
    ...lists,
    // A getter: the lists read the visits, and the threads do not build again when a visit changes.
    get visits() {
      return input.visits?.visits(chatVisitScope(input.serverId, agentId));
    },
    activityKey: (id) => JSON.stringify([input.serverId, agentId, id]),
    activeId,
    canStartNew: true,
    onOpen: (id) => {
      if (parked.has(id)) tabs.startNew(agentId, id === "search:original" ? DRAFT_THREAD_ID : id);
      else tabs.open(agentId, id);
    },
    onNew: () => tabs.startNew(agentId),
    onArchive: (id) => void tabs.archive(agentId, id),
    onStop: (id) => tasks.stopTask(agentId, id),
    onRestore: (id) => void tabs.restore(agentId, id),
    onRename: editable ? (id, title) => void tabs.rename(agentId, id, title) : undefined,
    onDelete: editable ? (id) => void tabs.remove(agentId, id) : undefined,
    onCopyLink: input.onCopyLink,
    // The archived sessions too: a host that keeps two states can hold a settle for one.
    settlement: input.settlement
      ? sessionSettlement(agentId, [...lists.sessions, ...lists.archived], input.settlement)
      : undefined,
  };
  return {
    draftRunOn: open === null ? tabs.draftRunOn(agentId) : undefined,
    background: chats.filter((task) => task.state === "running" || task.state === "queued"),
    header,
    side: {
      tabs: sideThreadTabs({ ...listInput, tasks: list }, tabs.sideIds(agentId)),
      thread: sideThread,
      onToSide: (id) => tabs.toSide(agentId, id),
      onToChat: (id) => tabs.toChat(agentId, id),
      onClose: (id) => tabs.closeSide(agentId, id),
      onMove: (id, index) => tabs.moveSide(agentId, id, index),
    },
    open,
    starting: starting
      ? { id: starting.id, title: starting.title || input.newThreadTitle, failed: starting.failed }
      : undefined,
    starts:
      open === null
        ? {
            begin: (text, clientMessageId) => tabs.beginStart(agentId, text, clientMessageId),
            deliver: (startId, ...message) => tabs.deliverStart(agentId, startId, ...message),
            finish: (startId) => tabs.finishStart(agentId, startId),
            cancel: (startId) => tabs.cancelStart(agentId, startId),
          }
        : undefined,
    viewId: open ? tabs.viewId(agentId, open.id) : (starting?.id ?? draftId),
    tasks: list,
    limit: snapshot?.limit ?? 1,
    running: list.filter(isAgentTaskActive).length,
    conversation: open ? tasks.conversation(open.id) : undefined,
    olderMessages: open ? olderMessages(open.id) : undefined,
    newerMessages: open ? newerMessages(open.id) : undefined,
    approval,
    acceptsFiles: tasks.filesAccepted(),
    acceptsReplies: tasks.repliable(),
    onSend: (text, attachmentDraftIds, replyToMessageId, createArtifact, queueOnly, steer) =>
      open
        ? tabs.send(agentId, open.id, text, attachmentDraftIds, replyToMessageId, createArtifact, queueOnly, steer)
        : tabs.sendDraft(agentId, text, attachmentDraftIds),
    // A new thread starts with `starts`, which shows it at once.
    ...(open
      ? {
          onDeliver: (text, attachmentDraftIds, replyToMessageId, createArtifact, queueOnly, steer, clientMessageId) =>
            tabs.deliver(
              agentId,
              open.id,
              text,
              attachmentDraftIds,
              replyToMessageId,
              createArtifact,
              queueOnly,
              steer,
              clientMessageId,
            ),
        }
      : {}),
    onStop: () => {
      if (open) tasks.stopTask(agentId, open.id);
    },
    onStopTask: (taskId) => tasks.stopTask(agentId, taskId),
    placement:
      open === undefined
        ? placement(null, mainBusy())
        : open === null
          ? placement(null, starting?.attempted === true, true)
          : placement(open.id, isAgentTaskActive(open)),
    runtime:
      open !== undefined && tasks.runtimeSettable()
        ? {
            current: open ? tasks.taskRuntime(open) : starting ? starting.runtime : tabs.draftRuntime(agentId),
            ...pendingRuntimeControl(open),
            // An account is signed in on the server, so a thread on another machine cannot use it.
            accountChoice: tasks.accountSettable() && (!open || tasks.placements.runOn(agentId, open.id) === null),
            onChange: async (choice) => {
              if (open) return tasks.updateTaskRuntime({ agentId, taskId: open.id, ...choice });
              const { provider, model, reasoningEffort } = choice;
              const account = changedThreadAccount(
                {
                  provider,
                  ...(choice.providerAccountId === undefined ? {} : { providerAccountId: choice.providerAccountId }),
                },
                starting ? starting.runtime : tabs.draftRuntime(agentId),
              );
              const runtime = { provider, model, reasoningEffort, ...(account ? { providerAccountId: account } : {}) };
              if (starting) tabs.setStartRuntime(starting.id, runtime);
              else tabs.setDraftRuntime(agentId, runtime);
              return true;
            },
          }
        : undefined,
    onRead: (messageId) => {
      if (open) tasks.markTaskRead(agentId, open.id, messageId);
    },
    unreadCount: (taskId) => {
      const task = list.find((entry) => entry.id === taskId);
      return task ? tasks.unreadCount(task) : 0;
    },
    onRespondApproval: (decision, options) =>
      approval ? input.onRespondApproval(approval, decision, options) : Promise.resolve(false),
    get contextState() {
      return open ? input.contextStates?.()[open.threadId] : undefined;
    },
    onCompactContext: open && onCompactContext ? () => onCompactContext(open.id) : undefined,
    // Custom: the new thread moves to another agent. The draft of this agent closes, and the other agent's opens.
    onChangeDraftAgent:
      draftAgents && open === null && !starting ? (target) => changeDraftAgent(input, draftAgents, target) : undefined,
    // Only this computer moves a queued message to a new thread.
    onRunQueuedMessage: tasks.queuedMessageMovable()
      ? (deliveryId) => void tabs.runQueuedMessage(agentId, deliveryId)
      : undefined,
    queueActions: tasks.queueActions()
      ? {
          cancel: (deliveryId) => tasks.cancelQueuedMessage(agentId, deliveryId),
          steer: (task, deliveryId) => {
            if (task.activeTurnId) tasks.steerQueuedMessage(agentId, task.id, deliveryId, task.activeTurnId);
          },
          reorder: (taskId, deliveryIds) => tasks.reorderQueue(agentId, taskId, deliveryIds),
        }
      : undefined,
    onBranch: tasks.canBranch()
      ? (sourceTaskId, messageId) => tabs.branch(agentId, sourceTaskId, messageId)
      : undefined,
    onDeleteMessage: tasks.canDeleteMessage()
      ? (taskId, messageId) => tasks.deleteTaskMessage(agentId, taskId, messageId)
      : undefined,
    branchSource,
    routineThread: (routineId) => {
      const task = routineTask(list, routineId);
      return task ? () => tabs.open(agentId, task.id) : undefined;
    },
    onOpenRoutineThread: async (routineId) => {
      const listed = () => routineTask(tasks.snapshot(agentId)?.tasks ?? [], routineId);
      if (!listed()) await tasks.loadTasks(agentId);
      const task = listed();
      if (task) tabs.open(agentId, task.id);
      return task !== undefined;
    },
    onOpenRoutineRun: async (routineId, messageId) => {
      // An archived thread of the routine keeps its runs too. `openAt` restores it.
      const listed = () =>
        (tasks.snapshot(agentId)?.tasks ?? [])
          .filter((task) => task.routineId === routineId)
          .sort((left, right) => Number(left.state === "closed") - Number(right.state === "closed"));
      if (listed().length === 0) await tasks.loadTasks(agentId);
      for (const task of listed()) {
        if (!(await tasks.taskHasMessage(agentId, task.id, messageId))) continue;
        await tabs.openAt(agentId, task.id, messageId);
        await tasks.loadMessage(agentId, task.id, messageId).catch(() => false);
        return true;
      }
      return false;
    },
    focusMessage: focus && list.some((task) => task.id === focus.taskId) ? focus : null,
    onOpenMessage: async (taskId, messageId) => {
      if (taskId === null) {
        tabs.open(agentId, MAIN_THREAD_ID);
        return (await input.onOpenMainMessage?.(messageId)) ?? false;
      }
      // A deleted thread that waits for the end of its Undo time does not open.
      if (tabs.hidden().has(taskId)) return false;
      // The part around the message loads first, so a pin of a deleted message or thread opens no tab.
      if (!(await tasks.loadMessage(agentId, taskId, messageId).catch(() => false))) return false;
      // The thread scrolls to the message when its row shows. A restore that fails shows its own error.
      await tabs.openAt(agentId, taskId, messageId);
      return true;
    },
  };
}

/**
 * Who settled each session on the host, and the Settle and Unsettle actions for all devices of the user.
 * `chatState` decides from it, the phase and the unread mark if a session shows as settled.
 */
function sessionSettlement(
  agentId: string,
  sessions: readonly ThreadItem[],
  settlement: ConversationThreadSettlement,
): ThreadSettlementActions {
  const settledBy = new Map(
    sessions.flatMap((session) => {
      // A session that reconnects has a stale state, so it shows open until its host answers.
      if (session.kind === "draft" || session.reconnecting) return [];
      const by = chatSettledBy(settlement.state(session.id));
      return by ? [[session.id, by] as const] : [];
    }),
  );
  const reopenedAt = new Map(
    sessions.flatMap((session) => {
      const at = settlement.state(session.id)?.reopenedAt;
      return at === undefined ? [] : [[session.id, at] as const];
    }),
  );
  return {
    settledBy,
    reopenedAt,
    archivedSettled: settlement.archivedSettled,
    onSettle: (id) => {
      const session = sessions.find((entry) => entry.id === id);
      if (!session) return;
      // Never before the activity of the chat: a host whose clock runs ahead would undo the settle at once.
      const settledAt = Math.max(Date.now(), Date.parse(session.updatedAt) || 0);
      settlement.update([{ agentId, threadId: id, settledAt, reopenedAt: null, snoozed: null }]);
    },
    onUnsettle: (id) => settlement.update([{ agentId, threadId: id, settledAt: null, reopenedAt: Date.now() }]),
  };
}

/** Custom: starts the new session with another agent, and closes the new session of this one. */
function changeDraftAgent(input: ConversationThreadsInput, all: DraftAgentsInput, target: string): void {
  const { agent, tabs } = input;
  if (target === agent.id || !all.agents.some((profile) => profile.id === target)) return;
  tabs.startNew(target);
  tabs.closeDraft(agent.id);
  all.open(target, DRAFT_THREAD_ID);
}

/** The open side thread where the routine runs. */
function routineTask(list: readonly AgentTask[], routineId: string): AgentTask | undefined {
  return list.find((task) => task.routineId === routineId && task.state !== "closed");
}

type TaskThread = { agentId: string; threadId: string };

/** The requests that wait for the user on the server, of every thread. */
export interface ThreadWaits {
  approvals: readonly AgentApproval[];
  prompts: readonly PromptEvent[];
  takeovers: readonly BrowserTakeoverRequest[];
}

/** What the running turn of a side thread waits for the user to do, if anything. */
export function taskWaitsFor(task: AgentTask, waits: ThreadWaits): SidebarWaitReason | undefined {
  if (taskApproval(task, waits.approvals) !== undefined) return "approval";
  if (ofTaskThread(task, waits.prompts) !== undefined) return "question";
  if (ofTaskThread(task, waits.takeovers) !== undefined) return "takeover";
  return undefined;
}

/** What the internal work of each chat waits for, by `shownChatKey`. The chat that asked for it needs the person. */
export function raisedTaskWaits(
  snapshots: readonly ({ tasks: readonly AgentTask[] } | undefined)[],
  waits: ThreadWaits,
): ReadonlyMap<string, SidebarWaitReason> {
  if (waits.approvals.length + waits.prompts.length + waits.takeovers.length === 0) return NO_RAISED_WAITS;
  return raisedWaits(
    snapshots.flatMap((snapshot) => snapshot?.tasks ?? []),
    (task) => taskWaitsFor(task, waits),
  );
}

const NO_RAISED_WAITS: ReadonlyMap<string, SidebarWaitReason> = new Map();

/** The state of an agent's own chat when its internal work waits for the person: the chat needs them. */
export function withRaisedWait(
  state: SidebarAgentState | undefined,
  reason: SidebarWaitReason | undefined,
): SidebarAgentState | undefined {
  return reason && state?.kind !== "waiting" ? { kind: "waiting", reason, detail: null } : state;
}

/** The question or takeover that the turn of this task waits for: the one of the task's own thread. */
function ofTaskThread<Request extends TaskThread>(task: TaskThread, requests: readonly Request[]): Request | undefined {
  return requests.find((request) => request.agentId === task.agentId && request.threadId === task.threadId);
}
