import type { AgentTask } from "@pokebots/contracts/ipc";
import { type ChatPhase, chatActivity, taskChatPhase } from "@pokebots/team-client/chat-state";
import type { SidebarWaitReason } from "@pokebots/ui/features/sidebar/sidebar-types";
import { DRAFT_THREAD_ID, MAIN_THREAD_ID, type ThreadItem, type ThreadStatus } from "./thread-types";

/** Use the time of the chat, independently of selection, status or branch. */
export function compareThreadItems(left: ThreadItem, right: ThreadItem): number {
  return (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0) || left.id.localeCompare(right.id);
}

/** What a side thread does now. A turn that waits for an approval or an answer waits for the user. */
export function agentTaskThreadStatus(task: AgentTask, waitsFor: SidebarWaitReason | undefined): ThreadStatus {
  if (task.state === "running") return waitsFor ? { kind: "waiting", reason: waitsFor } : { kind: "working" };
  if (task.state === "queued") return { kind: "queued" };
  if (task.outcome === "failed") return { kind: "failed" };
  return task.awaitedReplies?.length ? { kind: "awaiting" } : { kind: "idle" };
}

/** The thread item of a side thread, as the header and the sidebar show it. `busy`: a message is on its way to it. */
export function sideThreadItem(
  task: AgentTask,
  waitsFor: SidebarWaitReason | undefined,
  unread: number | undefined,
  busy?: boolean | undefined,
): ThreadItem {
  const item: ThreadItem = {
    id: task.id,
    kind: "side",
    title: task.title,
    updatedAt: task.updatedAt,
    activity: task.state === "running" && task.activeTurnId ? chatActivity(task.activity) : undefined,
    status: agentTaskThreadStatus(task, waitsFor),
    phase: taskChatPhase(task, { waiting: waitsFor !== undefined, busy }),
  };
  if (unread !== undefined) item.unread = unread;
  return item;
}

export interface ThreadListsInput {
  /** The agent's own chat, as its session row shows it. */
  main: {
    title: string;
    updatedAt: string;
    activity?: ThreadItem["activity"];
    status?: ThreadStatus | undefined;
    phase?: ChatPhase | undefined;
    unread?: number | undefined;
  };
  /** The side threads of the agent: open ones and archived (`closed`) ones. */
  tasks: readonly AgentTask[];
  /** The main session: the session on screen. */
  activeId: string;
  /** Whether a new session shows. */
  draft: boolean;
  draftTitle: string;
  /** The threads whose first message is on its way. The host does not have them yet. */
  starting?: readonly ThreadItem[] | undefined;
  /** Side threads that wait to be deleted: they show nowhere. */
  hidden: ReadonlySet<string>;
  /** What the running turn of a side thread waits for the user to do, if anything. */
  waitsFor: (task: AgentTask) => SidebarWaitReason | undefined;
  /** The agent messages of an open side thread that the user has not read. */
  unread?: ((task: AgentTask) => number) | undefined;
  /** A message is on its way to the side thread, and the task does not show it yet. */
  busy?: ((task: AgentTask) => boolean) | undefined;
}

export interface ThreadLists {
  /** Open sessions in order of last activity. */
  sessions: ThreadItem[];
  archived: ThreadItem[];
}

export function threadLists(input: ThreadListsInput): ThreadLists {
  const archived: ThreadItem[] = [];
  const open: ThreadItem[] = [
    {
      id: MAIN_THREAD_ID,
      kind: "main",
      title: input.main.title,
      updatedAt: input.main.updatedAt,
      status: input.main.status ?? { kind: "idle" },
      phase: input.main.phase,
      activity: input.main.activity,
      unread: input.main.unread,
    },
  ];
  for (const task of input.tasks) {
    if (input.hidden.has(task.id)) continue;
    const item = sideThreadItem(task, input.waitsFor(task), input.unread?.(task), input.busy?.(task));
    if (task.state === "closed") archived.push(item);
    else open.push(item);
  }
  if (input.starting) open.push(...input.starting);
  if (input.activeId === DRAFT_THREAD_ID && input.draft) {
    open.push({ id: DRAFT_THREAD_ID, kind: "draft", title: input.draftTitle, updatedAt: "", status: { kind: "idle" } });
  }
  return { sessions: open.sort(compareThreadItems), archived: archived.sort(compareThreadItems) };
}

/** The side threads with a tab in the side panel, in tab order. A thread that does not show has no tab. */
export function sideThreadTabs(
  input: Pick<ThreadListsInput, "tasks" | "hidden" | "waitsFor" | "unread">,
  ids: readonly string[],
): ThreadItem[] {
  return ids.flatMap((id) => {
    const task = input.tasks.find((entry) => entry.id === id);
    return task && task.state !== "closed" && !input.hidden.has(id)
      ? [sideThreadItem(task, input.waitsFor(task), input.unread?.(task))]
      : [];
  });
}
