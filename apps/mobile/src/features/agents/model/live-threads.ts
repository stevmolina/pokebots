import type { AgentTask } from "@pokebots/contracts/ipc";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import type { ThreadStatus } from "@/features/workspace/model/thread-status";

/** The live threads that show under an agent row before the "Show N more" pill, as on desktop. */
const LIVE_THREAD_LIMIT = 3;

/** What a live thread shows at its start: what it waits on from the user, its work, or its unread replies. */
export type LiveThreadState =
  | { kind: "waiting"; reason: MobileAgentWaitReason }
  | { kind: "working" }
  | { kind: "queued" }
  | { kind: "awaiting" }
  | { kind: "reopened" }
  | { kind: "unread" };

export interface LiveThread {
  task: AgentTask;
  state: LiveThreadState;
}

export interface LiveThreadList {
  shown: LiveThread[];
  /** The threads behind the "Show N more" pill. 0 when every live thread shows. */
  hidden: number;
  /** More live threads than the limit: a pill shows, "Show N more" or "Show less". */
  expandable: boolean;
}

/**
 * The state of a thread that shows by itself under its agent, as the desktop Active list decides it:
 * it waits for the user, works, waits for a turn or for other agents, or has unread replies. Null for
 * a closed, idle or failed thread, which stays in the agent's thread list.
 */
export function liveThreadState(
  task: AgentTask,
  wait: MobileAgentWaitReason | undefined,
  unread: number,
  status?: ThreadStatus,
): LiveThreadState | null {
  if (task.state === "closed") return null;
  if (wait) return { kind: "waiting", reason: wait };
  if (task.state === "running") return { kind: "working" };
  if (task.state === "queued") return { kind: "queued" };
  if ((task.awaitedReplies?.length ?? 0) > 0) return { kind: "awaiting" };
  if (status === "settled") return null;
  if (status === "reopened" && !unread) return { kind: "reopened" };
  return unread > 0 ? { kind: "unread" } : null;
}

/**
 * The live threads of one agent, the ones that wait for the user first, then the host's order (the
 * latest first). `showAll` is the pill pressed: every live thread shows.
 */
export function liveThreadList(threads: readonly LiveThread[], showAll: boolean): LiveThreadList {
  const ordered = [
    ...threads.filter((thread) => thread.state.kind === "waiting"),
    ...threads.filter((thread) => thread.state.kind !== "waiting"),
  ];
  const expandable = ordered.length > LIVE_THREAD_LIMIT;
  if (showAll || !expandable) return { shown: ordered, hidden: 0, expandable };
  return { shown: ordered.slice(0, LIVE_THREAD_LIMIT), hidden: ordered.length - LIVE_THREAD_LIMIT, expandable };
}
