import type { ChatActivity, ChatPhase, ChatSettledBy, ChatVisits } from "@pokebots/team-client/chat-state";
import type { SidebarWaitReason } from "@pokebots/ui/features/sidebar/sidebar-types";

/** What the agent does in a thread, as a sidebar row shows it for the agent. */
export type ThreadStatus =
  | { kind: "idle" }
  | { kind: "working" }
  /** A message waits for a free turn. */
  | { kind: "queued" }
  | { kind: "waiting"; reason: SidebarWaitReason }
  /** No turn runs, and the thread waits for the answers to its requests to other agents. */
  | { kind: "awaiting" }
  | { kind: "failed" };

/**
 * One session of an agent: a side thread, the agent's own chat (`main`), or a new session that the host
 * does not have yet (`draft`): its first message starts it. No action of the host can name a draft.
 */
export interface ThreadItem {
  id: string;
  kind: "main" | "side" | "draft";
  title: string;
  updatedAt: string;
  status: ThreadStatus;
  activity?: ChatActivity | undefined;
  /** What the chat does now, for the shared `chatState` rule. Missing where the client does not know: `idle`. */
  phase?: ChatPhase | undefined;
  /** A running worker or branch of another session in this bot's tree. */
  parentId?: string;
  /** Current step reported by the running task. */
  progress?: string;
  /** The last state received from a server while it reconnects. */
  reconnecting?: boolean | undefined;
  /** The agent messages in the thread that the user has not read. Absent when the host keeps no read mark. */
  unread?: number | undefined;
  /**
   * The tree lines before the title in a session list, for a branch under its source thread. Absent
   * at the top level and in the side panel tabs.
   */
  stem?: ThreadStem | undefined;
}

/**
 * The tree lines of a branch. `through` has one entry for each outer level, true where the line of
 * that level continues to a later thread. `last` ends the line of this level at this branch.
 */
export interface ThreadStem {
  through: readonly boolean[];
  last: boolean;
}

/**
 * The header actions that the phone "More" menu keeps. Each one is
 * missing when that action does not apply, such as pins on a host that has none, or the side panel
 * of a read-only channel.
 */
export interface ThreadPhoneActions {
  onOpenPins?: (() => void) | undefined;
  onToggleSidePanel?: (() => void) | undefined;
  /** The side panel is open, so the menu item closes it. */
  sidePanelOpen?: boolean | undefined;
}

/** A turn runs in the thread. The user stops it before an archive or a delete. */
export function threadBusy(status: ThreadStatus): boolean {
  return status.kind === "working" || status.kind === "waiting";
}

/**
 * The sessions of one agent and what the user can do with them. The agent shows one session at a
 * time: the main session, which is the session that the user created or opened last. The others keep
 * running. `onRename` and `onDelete` are missing when the host cannot rename or delete threads; the
 * actions then do not show.
 */
export interface ThreadHeaderProps {
  activityKey?: ((id: string) => string) | undefined;
  /**
   * Every session that is not archived: the main session first, then the agent's own chat and the side
   * threads that changed last. A new session that has no message shows while it is the main session.
   */
  sessions: readonly ThreadItem[];
  archived: readonly ThreadItem[];
  /** The main session: the one on screen. */
  activeId: string;
  /** False at the limit of threads. */
  canStartNew: boolean;
  /** Opens a session and makes it the main session. */
  onOpen: (id: string) => void;
  /** Starts a new session and makes it the main session. */
  onNew: () => void;
  onArchive: (id: string) => void;
  /**
   * Stops the running turn of a side thread and cancels its queued messages. The thread stays open.
   * Missing when the host cannot stop a thread.
   */
  onStop?: ((id: string) => void) | undefined;
  /** Restores an archived thread and opens it. */
  onRestore: (id: string) => void;
  onRename?: ((id: string, title: string) => void) | undefined;
  onDelete?: ((id: string) => void) | undefined;
  /** Opens a side thread in the side panel. Missing when the chat has no side panel. */
  onMoveToSide?: ((id: string) => void) | undefined;
  /** Copies a shareable deep link for a session (main chat or side thread). */
  onCopyLink?: ((id: string) => void) | undefined;
  /**
   * The settle state that the host keeps for the user (`thread-settlement-v1`), as the sidebar shows it.
   * Missing on a host that does not keep it: Settle then archives the thread.
   */
  settlement?: ThreadSettlementActions | undefined;
  /**
   * The visits of this device to the chats of this agent, by session id. A chat that the user has open
   * keeps its place in the lists. Missing: each chat shows in the section of its state.
   */
  visits?: ChatVisits | undefined;
  /** The header actions of the phone "More" menu, listed after the sessions. */
  phoneActions?: ThreadPhoneActions | undefined;
}

/**
 * Who settled each session on the host, and the actions that settle and unsettle a session for all devices
 * of the user. `chatState` decides from it if the session shows as settled.
 */
export interface ThreadSettlementActions {
  /** Who settled each session, open or archived, by session id. A session that nobody settled is not in it. */
  settledBy: ReadonlyMap<string, ChatSettledBy>;
  /** When the user brought a session back from Settled, in milliseconds, by session id. */
  reopenedAt?: ReadonlyMap<string, number> | undefined;
  /**
   * The host reads each archived session as settled (`thread-settlement-archived-v1`), so Unsettle
   * restores one and leaves the open session as it is. On another host, an archived session opens.
   */
  archivedSettled?: boolean | undefined;
  onSettle: (id: string) => void;
  onUnsettle: (id: string) => void;
}

/** The id of the agent's own chat in the thread lists. A side thread has the id of its task. */
export const MAIN_THREAD_ID = "main";
/** The id of a new session, before its first message starts the thread. */
export const DRAFT_THREAD_ID = "draft";

/**
 * The key of one thread of one agent, as the sidebar thread lanes name a row. Agent ids have no slash:
 * they name folders.
 */
export function threadTabKey(agentId: string, threadId: string): string {
  return `${agentId}/${threadId}`;
}
