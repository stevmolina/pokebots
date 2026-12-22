import type { AgentEvent, AgentRuntimeSnapshot, ThreadSettlementState } from "@pokebots/contracts/ipc";

/**
 * The thread that an event tells about, or null. The server owner is the only person who gets the
 * events of an execution thread of a shared room.
 */
export function agentEventThread(event: AgentEvent): string | null {
  switch (event.type) {
    case "conversation":
      return event.snapshot.threadId;
    case "agent-task-conversation":
    case "agent-task-conversation-delta":
      return event.taskId;
    case "conversation-page":
      return event.page.threadId;
    case "conversation-delta":
    case "turn-progress":
    case "turn-started":
    case "turn-completed":
    case "subagent-failed":
    case "prompt":
      return event.threadId;
    case "thread-turn-completed":
      return event.turn.threadId;
    case "approval":
      return event.approval.threadId;
    case "browser-takeover-requested":
      return event.request.threadId;
    default:
      return null;
  }
}

/** The sidebar places of a member, without the chats that they must not see. */
export function withoutSettledThreads<Snapshot extends { threads: ThreadSettlementState[] }>(
  snapshot: Snapshot,
  hidden: (threadId: string) => boolean,
): Snapshot {
  return { ...snapshot, threads: snapshot.threads.filter((state) => !hidden(state.threadId)) };
}

/** The runtime snapshot without the work and the requests of the threads that the reader must not see. */
export function withoutThreads(
  snapshot: AgentRuntimeSnapshot,
  hidden: (threadId: string) => boolean,
): AgentRuntimeSnapshot {
  const visible = <Item extends { threadId: string | null }>(items: Item[]): Item[] =>
    items.filter((item) => item.threadId === null || !hidden(item.threadId));
  return {
    ...snapshot,
    ...(snapshot.threadContextStates ? { threadContextStates: visible(snapshot.threadContextStates) } : {}),
    ...(snapshot.backgroundWork
      ? { backgroundWork: snapshot.backgroundWork.filter(({ taskId }) => taskId === null || !hidden(taskId)) }
      : {}),
    activeTurns: visible(snapshot.activeTurns),
    pendingPrompts: visible(snapshot.pendingPrompts),
    pendingApprovals: visible(snapshot.pendingApprovals),
    pendingBrowserTakeovers: visible(snapshot.pendingBrowserTakeovers),
  };
}
